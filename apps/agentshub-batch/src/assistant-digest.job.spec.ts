import type { TelegramAlert } from '../../agentshub-api/src/libs/telegram-alert';
import { AssistantDigestJob, formatDigest, type DigestLog } from './assistant-digest.job';

const log = (over: Partial<DigestLog>): DigestLog => ({
	channel: 'TEXT',
	address: '84.54.1.2',
	memberNick: null,
	question: 'Telegram bot kerak',
	status: 'ANSWERED',
	answer: 'Mana bir nechta agent',
	picks: [],
	briefTitle: null,
	createdAt: new Date('2026-12-17T04:30:00Z'), // 09:30 in Tashkent
	...over,
});

describe('formatDigest (D-73)', () => {
	it('groups the day by asker, in order, with answers, picked agents and a drafted brief', () => {
		const text = formatDigest('2026-12-17', [
			log({}),
			log({
				memberNick: 'jonibek',
				address: '1.1.1.1',
				question: 'Narxi qancha?',
				picks: ['Lead Qualifier', 'Invoice Router'],
			}),
			log({
				channel: 'VOICE',
				question: 'Yana bitta',
				briefTitle: 'Support bot',
				createdAt: new Date('2026-12-17T05:00:00Z'),
			}),
		]);
		expect(text).toContain('3 savol, 2 kishi');
		expect(text).toContain('84.54.1.2: 2 savol');
		expect(text).toContain('@jonibek (1.1.1.1): 1 savol');
		expect(text).toContain('[09:30] SAVOL: Telegram bot kerak');
		expect(text).toContain('[10:00] (ovozli) SAVOL: Yana bitta');
		expect(text).toContain('Agentlar: Lead Qualifier, Invoice Router');
		expect(text).toContain('Buyurtma loyihasi: Support bot');
		expect(text.indexOf('Telegram bot kerak')).toBeLessThan(text.indexOf('Yana bitta'));
	});
});

describe('AssistantDigestJob (D-73)', () => {
	const model = (logs: DigestLog[]) => {
		const find = jest.fn(() => ({ sort: () => ({ lean: () => ({ exec: () => Promise.resolve(logs) }) }) }));
		return { find } as never;
	};
	const telegram = (enabled = true) => {
		const sendText = jest.fn(() => Promise.resolve(true));
		const sendDocument = jest.fn(() => Promise.resolve(true));
		return { alert: { enabled, sendText, sendDocument } as unknown as TelegramAlert, sendText, sendDocument };
	};

	it("sends yesterday's (Tashkent) questions as one file", async () => {
		const bot = telegram();
		const logs = [log({}), log({ address: '2.2.2.2' })];
		const m = model(logs);
		const report = await new AssistantDigestJob(m, bot.alert).run(new Date('2026-12-18T03:00:00Z'));
		expect((m as { find: jest.Mock }).find).toHaveBeenCalledWith({ day: '2026-12-17' });
		expect(report).toEqual({ day: '2026-12-17', questions: 2, people: 2, sent: true });
		const [fileName, , caption] = bot.sendDocument.mock.calls[0] as unknown as [string, string, string];
		expect(fileName).toBe('assistant-2026-12-17.txt');
		expect(caption).toContain('2 savol, 2 kishi');
	});

	it('sends one short line on a day without questions, and nothing when the bot is off', async () => {
		const bot = telegram();
		await new AssistantDigestJob(model([]), bot.alert).run(new Date('2026-12-18T03:00:00Z'));
		expect(bot.sendText).toHaveBeenCalledWith('🤖 AiHubs AI yordamchi, 2026-12-17: savol berilmadi');
		expect(bot.sendDocument).not.toHaveBeenCalled();

		const off = telegram(false);
		const report = await new AssistantDigestJob(model([log({})]), off.alert).run(new Date('2026-12-18T03:00:00Z'));
		expect(report.sent).toBe(false);
		expect(off.sendDocument).not.toHaveBeenCalled();
	});
});
