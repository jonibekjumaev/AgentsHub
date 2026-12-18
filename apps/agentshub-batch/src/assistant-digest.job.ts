import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { tashkentDay } from '../../agentshub-api/src/libs/config';
import { TelegramAlert } from '../../agentshub-api/src/libs/telegram-alert';

/** A stored question (AssistantLog, D-73) as the digest reads it. */
export type DigestLog = {
	channel: string;
	address: string;
	memberNick: string | null;
	question: string;
	status: string;
	answer: string;
	picks: string[];
	briefTitle: string | null;
	createdAt: Date;
};

export type DigestReport = { day: string; questions: number; people: number; sent: boolean };

const time = (at: Date): string => new Date(at.getTime() + 5 * 60 * 60 * 1000).toISOString().slice(11, 16);

/** Who asked: the member's nick, else the address. */
const askerOf = (log: DigestLog): string => (log.memberNick ? `@${log.memberNick} (${log.address})` : log.address);

/**
 * The day's file: a summary, then each asker's questions in order with the answer, the agents picked and a drafted
 * brief. Plain text, so it opens on a phone.
 */
export const formatDigest = (day: string, logs: DigestLog[]): string => {
	const byAsker = new Map<string, DigestLog[]>();
	for (const log of logs) byAsker.set(askerOf(log), [...(byAsker.get(askerOf(log)) ?? []), log]);
	const lines = [`AiHubs AI yordamchi: ${day} (Toshkent vaqti)`, `${logs.length} savol, ${byAsker.size} kishi`, ''];
	for (const [asker, list] of byAsker) {
		lines.push('='.repeat(60), `${asker}: ${list.length} savol`, '='.repeat(60));
		for (const log of list) {
			lines.push(`[${time(log.createdAt)}]${log.channel === 'VOICE' ? ' (ovozli)' : ''} SAVOL: ${log.question}`);
			lines.push(`JAVOB (${log.status}): ${log.answer || '-'}`);
			if (log.picks.length) lines.push(`Agentlar: ${log.picks.join(', ')}`);
			if (log.briefTitle) lines.push(`Buyurtma loyihasi: ${log.briefTitle}`);
			lines.push('');
		}
	}
	return lines.join('\n');
};

/**
 * D-73: every morning, yesterday's (Tashkent) assistant questions and answers go to the owner's Telegram as one
 * file. A day without questions gets one short line, so a missing file means the job did not run.
 */
@Injectable()
export class AssistantDigestJob {
	constructor(
		@InjectModel('AssistantLog') private readonly logModel: Model<DigestLog>,
		private readonly telegram: TelegramAlert,
	) {}

	public async run(now: Date = new Date()): Promise<DigestReport> {
		const day = tashkentDay(new Date(now.getTime() - 24 * 60 * 60 * 1000));
		if (!this.telegram.enabled) return { day, questions: 0, people: 0, sent: false };
		const logs = await this.logModel.find({ day }).sort({ createdAt: 1 }).lean<DigestLog[]>().exec();
		const people = new Set(logs.map(askerOf)).size;
		if (!logs.length) {
			const sent = await this.telegram.sendText(`🤖 AiHubs AI yordamchi, ${day}: savol berilmadi`);
			return { day, questions: 0, people: 0, sent };
		}
		const sent = await this.telegram.sendDocument(
			`assistant-${day}.txt`,
			formatDigest(day, logs),
			`🤖 AiHubs AI yordamchi, ${day}: ${logs.length} savol, ${people} kishi`,
		);
		return { day, questions: logs.length, people, sent };
	}
}
