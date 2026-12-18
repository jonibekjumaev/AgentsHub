import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { assistantLogTtlDays, tashkentDay } from '../../libs/config';
import type { AssistantAnswer } from '../../libs/dto/assistant/assistant';

/** Who asked, as the resolver knows them. */
export type AssistantLogViewer = { address: string; memberId: string | null; memberNick: string | null };

export type AssistantLogEntry = {
	channel: 'TEXT' | 'VOICE';
	viewer: AssistantLogViewer;
	question: string;
	locale?: string | null;
	/** A voice question nobody could hear, or a refusal before the model: no answer. */
	answer: AssistantAnswer | null;
	status: string;
};

const QUESTION_MAX = 2000;
const ANSWER_MAX = 4000;

/**
 * D-73: keeps each question and answer for the owner's daily file. Fire and forget: a failed write is logged and
 * never reaches the visitor, whose answer is already on its way.
 */
@Injectable()
export class AssistantLogService {
	private readonly logger = new Logger('ASSISTANT_LOG');

	constructor(@InjectModel('AssistantLog') private readonly logModel: Model<unknown>) {}

	public record(entry: AssistantLogEntry, now: Date = new Date()): void {
		const question = entry.question.trim().slice(0, QUESTION_MAX);
		if (!question) return;
		const answer = entry.answer;
		void this.logModel
			.create({
				day: tashkentDay(now),
				channel: entry.channel,
				address: entry.viewer.address,
				memberId: entry.viewer.memberId,
				memberNick: entry.viewer.memberNick,
				locale: entry.locale ?? null,
				question,
				status: entry.status,
				answer: (answer?.answer ?? '').slice(0, ANSWER_MAX),
				picks: (answer?.picks ?? []).map((pick) => pick.product.productTitle),
				briefTitle: answer?.brief?.title ?? null,
				expiresAt: new Date(now.getTime() + assistantLogTtlDays * 24 * 60 * 60 * 1000),
			})
			.catch((err: unknown) => this.logger.error(`not saved: ${err instanceof Error ? err.message : 'unknown'}`));
	}
}
