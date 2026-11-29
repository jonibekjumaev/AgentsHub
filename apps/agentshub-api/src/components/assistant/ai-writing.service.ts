import { Injectable } from '@nestjs/common';
import { aiWritingDailyLimit, aiWritingMaxTokens, assistantDailyCallCap } from '../../libs/config';
import { AiAgentDraftResult, AiBriefDraftResult } from '../../libs/dto/assistant/ai-writing';
import { AiAgentDraftInput, AiBriefDraftInput } from '../../libs/dto/assistant/ai-writing.input';
import { AiWritingStatus, AssistantLocale } from '../../libs/enums/assistant.enum';
import type { ObjectId } from '../../libs/types/common';
import {
	AiWritingOutputError,
	AgentDraft,
	BriefDraft,
	Checked,
	checkAgentDraft,
	checkBriefDraft,
} from './ai-writing.output';
import {
	AGENT_WRITING_PROMPT,
	AI_WRITING_PROMPT_VERSION,
	BRIEF_WRITING_PROMPT,
	DraftCurrent,
	agentDraftSchema,
	briefDraftSchema,
	buildWritingPrompt,
} from './ai-writing.prompt';
import { AssistantUsageService } from './assistant-usage.service';
import { LlmProvider, LlmUnavailableError } from './llm.provider';

/** The LLM calls of the whole site, shared with the assistant (D-54), so drafts cannot run its bill up. */
const SITE_KEY = 'site';

type Spec<T> = {
	kind: 'brief' | 'agent';
	system: string;
	schema: Record<string, unknown>;
	check: (json: unknown) => Checked<T>;
};

const BRIEF: Spec<BriefDraft> = {
	kind: 'brief',
	system: BRIEF_WRITING_PROMPT,
	schema: briefDraftSchema,
	check: checkBriefDraft,
};
const AGENT: Spec<AgentDraft> = {
	kind: 'agent',
	system: AGENT_WRITING_PROMPT,
	schema: agentDraftSchema,
	check: checkAgentDraft,
};

type Drafted<T> = { status: AiWritingStatus; draft: T | null; remainingToday: number };

/**
 * D-58: "Write with AI" on the brief and agent forms. The member writes a few words (and may have filled the form
 * already); the model returns a draft in the form's shape; the draft is checked like the assistant's answers (R4) and
 * the member decides what to keep. Nothing is saved here: the form is still submitted by the member, through the
 * usual validation.
 *
 * Order: the member's daily drafts (aiWritingDailyLimit), then the site's LLM calls, then the model. Any failure is
 * UNAVAILABLE (the form works without AI); notes that are not about this are UNCLEAR. One log line per draft, never
 * the member's text.
 */
@Injectable()
export class AiWritingService {
	constructor(
		private readonly llm: LlmProvider,
		private readonly usage: AssistantUsageService,
	) {}

	/** Whether the forms show the button (an LLM key is set). */
	public get enabled(): boolean {
		return this.llm.model !== null;
	}

	public async draftBrief(input: AiBriefDraftInput, memberId: ObjectId): Promise<AiBriefDraftResult> {
		const current = { title: input.currentTitle, content: input.currentContent };
		return await this.draft(BRIEF, input.notes, current, input.locale, memberId);
	}

	public async draftAgent(input: AiAgentDraftInput, memberId: ObjectId): Promise<AiAgentDraftResult> {
		const current = { title: input.currentTitle, description: input.currentDesc, tags: input.currentTags };
		return await this.draft(AGENT, input.notes, current, input.locale, memberId);
	}

	private async draft<T>(
		spec: Spec<T>,
		notes: string,
		current: DraftCurrent,
		locale: AssistantLocale | undefined,
		memberId: ObjectId,
	): Promise<Drafted<T>> {
		const started = Date.now();
		const done = (
			status: AiWritingStatus,
			remainingToday: number,
			reason: string,
			draft: T | null = null,
		): Drafted<T> => {
			const ms = Date.now() - started;
			this.log({ kind: spec.kind, status, reason, model: this.llm.model, version: AI_WRITING_PROMPT_VERSION, ms });
			return { status, draft, remainingToday };
		};

		if (!this.enabled) return done(AiWritingStatus.UNAVAILABLE, 0, 'disabled');
		const quota = await this.usage.consume(`writing:member:${String(memberId)}`, aiWritingDailyLimit);
		if (!quota.allowed) return done(AiWritingStatus.LIMIT_REACHED, 0, 'member_limit');
		const remaining = Math.max(0, aiWritingDailyLimit - quota.used);
		const site = await this.usage.consume(SITE_KEY, assistantDailyCallCap);
		if (!site.allowed) return done(AiWritingStatus.UNAVAILABLE, remaining, 'site_cap');

		let json: unknown;
		try {
			({ json } = await this.llm.completeJson({
				system: spec.system,
				user: buildWritingPrompt(notes.trim(), current, locale ?? AssistantLocale.EN),
				schema: spec.schema,
				maxTokens: aiWritingMaxTokens,
				effort: 'low',
			}));
		} catch (err) {
			if (err instanceof LlmUnavailableError) {
				console.error(`AI writing failed: ${err.message}`);
				return done(AiWritingStatus.UNAVAILABLE, remaining, err.reason);
			}
			throw err;
		}

		try {
			const checked = spec.check(json);
			if (!checked.usable) return done(AiWritingStatus.UNCLEAR, remaining, 'unclear');
			return done(AiWritingStatus.DRAFTED, remaining, 'ok', checked.draft);
		} catch (err) {
			if (err instanceof AiWritingOutputError) return done(AiWritingStatus.UNAVAILABLE, remaining, err.reason);
			throw err;
		}
	}

	private log(fields: Record<string, unknown>): void {
		console.log(`AI writing: ${JSON.stringify(fields)}`);
	}
}
