import { Logger } from '@nestjs/common';
import { AssistantStatus } from '../../libs/enums/assistant.enum';
import type { AssistantAnswer } from '../../libs/dto/assistant/assistant';
import { AssistantLogService } from './assistant-log.service';

const answer = {
	status: AssistantStatus.ANSWERED,
	answer: 'Mana agentlar',
	picks: [{ product: { productTitle: 'Lead Qualifier' }, reason: 'r' }],
	brief: { title: 'Support bot', content: 'c' },
} as unknown as AssistantAnswer;

describe('AssistantLogService (D-73)', () => {
	const viewer = { address: '84.54.1.2', memberId: null, memberNick: null };

	it('keeps the question, the answer, the picks, the address and the Tashkent day, for 30 days', async () => {
		const create = jest.fn(() => Promise.resolve({}));
		const now = new Date('2026-12-17T20:00:00Z'); // already the 18th in Tashkent
		new AssistantLogService({ create } as never).record(
			{ channel: 'TEXT', viewer, question: '  Telegram bot kerak  ', locale: 'uz', answer, status: answer.status },
			now,
		);
		await Promise.resolve();
		expect(create).toHaveBeenCalledWith({
			day: '2026-12-18',
			channel: 'TEXT',
			address: '84.54.1.2',
			memberId: null,
			memberNick: null,
			locale: 'uz',
			question: 'Telegram bot kerak',
			status: 'ANSWERED',
			answer: 'Mana agentlar',
			picks: ['Lead Qualifier'],
			briefTitle: 'Support bot',
			expiresAt: new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000),
		});
	});

	it('keeps nothing for a blank question, and a failed write never reaches the caller', async () => {
		const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
		const create = jest.fn(() => Promise.reject(new Error('db down')));
		const service = new AssistantLogService({ create } as never);
		service.record({ channel: 'TEXT', viewer, question: '   ', answer: null, status: 'X' });
		expect(create).not.toHaveBeenCalled();

		expect(() =>
			service.record({ channel: 'VOICE', viewer, question: 'q', answer: null, status: 'HEARD' }),
		).not.toThrow();
		await new Promise((resolve) => setImmediate(resolve));
		expect(error).toHaveBeenCalledWith('not saved: db down');
		error.mockRestore();
	});
});
