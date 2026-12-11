import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
	assistantDailyCallCap,
	assistantEffort,
	assistantGuestDailyLimit,
	assistantMaxPicks,
	assistantMaxTokens,
	assistantMemberDailyLimit,
	lookupAuthMemberLiked,
	lookupMember,
	shapeInToMongoObjectId,
	unwindKeepingItem,
	withoutEmbedding,
} from '../../libs/config';
import { AssistantAnswer } from '../../libs/dto/assistant/assistant';
import { AssistantInput } from '../../libs/dto/assistant/assistant.input';
import { Product } from '../../libs/dto/product/product';
import { AssistantLocale, AssistantStatus } from '../../libs/enums/assistant.enum';
import { Message } from '../../libs/enums/common.enum';
import { MemberType } from '../../libs/enums/member.enum';
import { ProductStatus } from '../../libs/enums/product.enum';
import type { ObjectId } from '../../libs/types/common';
import { AssistantCache } from './assistant-cache';
import { assistantSearchText, conversationOf } from './assistant-history';
import type { AssistantViewerKind } from './assistant-knowledge';
import { AssistantOutputError, AssistantReply, checkAssistantAnswer } from './assistant-output';
import { ASSISTANT_PROMPT_VERSION, assistantAnswerSchema, buildAssistantPrompt } from './assistant-prompt';
import { AssistantCandidate, AssistantRetriever } from './assistant-retriever';
import { AssistantUsageService } from './assistant-usage.service';
import { LlmProvider, LlmUnavailableError } from './llm.provider';

/**
 * Who is asking: a member by id and account type (from the token), a guest by the client address (D-51: TRUST_PROXY
 * behind a proxy).
 */
export type AssistantViewer = { memberId: ObjectId | null; memberType: MemberType | null; address: string };

/** D-60: who the prompt says is asking. An admin answers like a buyer. */
export const assistantViewerKind = (viewer: AssistantViewer): AssistantViewerKind => {
	if (!viewer.memberId) return 'guest';
	return viewer.memberType === MemberType.CREATOR ? 'creator' : 'buyer';
};

/** The site-wide counter of LLM calls. */
const SITE_KEY = 'site';

/** The visitor's allowance key: a member by account, a guest by address. */
export const assistantVisitorKey = (viewer: AssistantViewer): string =>
	viewer.memberId ? `member:${String(viewer.memberId)}` : `guest:${viewer.address}`;

/** Questions a day for this visitor. */
export const assistantQuestionLimit = (viewer: AssistantViewer): number =>
	viewer.memberId ? assistantMemberDailyLimit : assistantGuestDailyLimit;

/**
 * D-54, R5: one question, start to end.
 *
 * 1. A blank question → BAD_REQUEST.
 * 2. The same question answered recently (cache) → that answer, free: no allowance, no search, no LLM call.
 * 3. The visitor's daily allowance (guest per address, member per account); used up → LIMIT_REACHED.
 * 4. Retrieval (R1). Then the model — only with a provider and while the site's daily cap lasts: prompt (R3) → JSON
 *    (R2) → checked answer (R4). Any failure on the way → SEARCH_ONLY: the best matches without reasons. The visitor
 *    always gets an answer; the site never breaks because of the model.
 * 5. Picks become catalog cards (ACTIVE products only, in the answer's order).
 *
 * One log line per question: status, prompt version, model, tokens, time and why the model was skipped. The question
 * itself is never logged.
 */
@Injectable()
export class AssistantService {
	private readonly cache = new AssistantCache();

	constructor(
		@InjectModel('Product') private readonly productModel: Model<unknown>,
		private readonly retriever: AssistantRetriever,
		private readonly llm: LlmProvider,
		private readonly usage: AssistantUsageService,
	) {}

	/** Questions `visitorKey` asked today (D-56 checks it before paying for a transcription). */
	public async questionsUsed(visitorKey: string): Promise<number> {
		return await this.usage.used(visitorKey);
	}

	public async ask(input: AssistantInput, viewer: AssistantViewer): Promise<AssistantAnswer> {
		const question = input.question.trim();
		if (!question) throw new BadRequestException(Message.BAD_REQUEST);
		const locale = input.locale ?? AssistantLocale.EN;
		const history = conversationOf(input);
		const started = Date.now();

		const visitorKey = assistantVisitorKey(viewer);
		const limit = assistantQuestionLimit(viewer);

		const viewerKind = assistantViewerKind(viewer);
		// D-60: the answer depends on who asks ("can I post a brief?"), so the viewer is part of the key
		const cacheKey = AssistantCache.key(question, locale, history, viewerKind);
		const cached = this.cache.get(cacheKey);
		if (cached) {
			const used = await this.usage.used(visitorKey);
			this.log({ status: AssistantStatus.ANSWERED, cached: true, ms: Date.now() - started });
			return this.toAnswer(AssistantStatus.ANSWERED, cached, viewer, Math.max(0, limit - used));
		}

		const quota = await this.usage.consume(visitorKey, limit);
		if (!quota.allowed) {
			this.log({ status: AssistantStatus.LIMIT_REACHED, guest: !viewer.memberId });
			return {
				status: AssistantStatus.LIMIT_REACHED,
				answer: '',
				outOfScope: false,
				needsDetails: false,
				contactSupport: false,
				picks: [],
				brief: null,
				loginRequired: !viewer.memberId,
				remainingToday: 0,
			};
		}
		const remainingToday = Math.max(0, limit - quota.used);

		// review issue 3, D-71: a follow-up ("a cheaper one?", "I said it above") finds nothing alone; with the last questions it does
		const candidates = await this.retriever.retrieve(assistantSearchText(question, history));
		const fallback = (skipped: string, httpStatus?: number) => {
			this.log({
				status: AssistantStatus.SEARCH_ONLY,
				skipped,
				// D-60: tells a rate limit (429) from a bad key or a 5xx; only the code, never the provider's text
				...(httpStatus === undefined ? {} : { httpStatus }),
				candidates: candidates.length,
				ms: Date.now() - started,
			});
			return this.toAnswer(AssistantStatus.SEARCH_ONLY, searchOnly(candidates), viewer, remainingToday);
		};

		if (this.llm.model === null) return fallback('disabled');
		const site = await this.usage.consume(SITE_KEY, assistantDailyCallCap);
		if (!site.allowed) return fallback('site_cap');

		const prompt = buildAssistantPrompt(question, candidates, locale, history, viewerKind);
		try {
			const result = await this.llm.completeJson({
				system: prompt.system,
				user: prompt.user,
				schema: assistantAnswerSchema,
				maxTokens: assistantMaxTokens,
				effort: assistantEffort,
			});
			const reply = checkAssistantAnswer(result.json, prompt.refs);
			this.cache.set(cacheKey, reply);
			this.log({
				status: AssistantStatus.ANSWERED,
				model: this.llm.model,
				inputTokens: result.inputTokens,
				outputTokens: result.outputTokens,
				candidates: candidates.length,
				picks: reply.picks.length,
				outOfScope: reply.outOfScope,
				needsDetails: reply.needsDetails,
				contactSupport: reply.contactSupport,
				brief: reply.brief !== null,
				ms: Date.now() - started,
			});
			return this.toAnswer(AssistantStatus.ANSWERED, reply, viewer, remainingToday);
		} catch (err) {
			if (err instanceof LlmUnavailableError) return fallback(err.reason, httpStatusOf(err.message));
			if (err instanceof AssistantOutputError) return fallback('invalid_answer');
			throw err;
		}
	}

	/** The checked reply with its picks turned into catalog cards. */
	private async toAnswer(
		status: AssistantStatus,
		reply: AssistantReply,
		viewer: AssistantViewer,
		remainingToday: number,
	): Promise<AssistantAnswer> {
		const products = await this.loadProducts(
			reply.picks.map((pick) => pick.productId),
			viewer.memberId,
		);
		const picks = reply.picks.flatMap((pick) => {
			const product = products.get(pick.productId);
			return product ? [{ product, reason: pick.reason }] : [];
		});
		return {
			status,
			answer: reply.answer,
			outOfScope: reply.outOfScope,
			needsDetails: reply.needsDetails,
			contactSupport: reply.contactSupport,
			picks,
			brief: reply.brief,
			loginRequired: false,
			remainingToday,
		};
	}

	/** The picked products as getProducts shows them (owner, "liked by me"); a product no longer ACTIVE is missing. */
	private async loadProducts(ids: string[], memberId: ObjectId | null): Promise<Map<string, Product>> {
		if (!ids.length) return new Map();
		const rows = await this.productModel
			.aggregate<Product>([
				{ $match: { _id: { $in: ids.map((id) => shapeInToMongoObjectId(id)) }, productStatus: ProductStatus.ACTIVE } },
				withoutEmbedding,
				lookupAuthMemberLiked(memberId as ObjectId),
				lookupMember,
				unwindKeepingItem('$memberData'),
			])
			.exec();
		return new Map(rows.map((row) => [String(row._id), row]));
	}

	private log(fields: Record<string, unknown>): void {
		console.log(`Assistant: ${JSON.stringify({ promptVersion: ASSISTANT_PROMPT_VERSION, ...fields })}`);
	}
}

/** The HTTP status in a provider's error message ("Gemini 429: …", "Anthropic 529: …"), if there is one. */
export const httpStatusOf = (message: string): number | undefined => {
	const match = /^\w+ (\d{3}):/.exec(message);
	return match ? Number(match[1]) : undefined;
};

/** A search-only answer: the best matches, no reasons, no text (the client writes its own line). */
const searchOnly = (candidates: AssistantCandidate[]): AssistantReply => ({
	outOfScope: false,
	needsDetails: false,
	contactSupport: false,
	answer: '',
	picks: candidates.slice(0, assistantMaxPicks).map((candidate) => ({ productId: candidate.id, reason: '' })),
	brief: null,
});
