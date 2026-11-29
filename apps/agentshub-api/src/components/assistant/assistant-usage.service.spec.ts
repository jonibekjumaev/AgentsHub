import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { createMockModel, MockModel } from '../../../test/utils/mock-model';
import { AssistantUsageService, usageDay } from './assistant-usage.service';

const duplicate = () => Object.assign(new Error('E11000 duplicate key error'), { code: 11000 });
const now = new Date('2026-11-24T21:30:00Z');

describe('AssistantUsageService (D-54, R5)', () => {
	let service: AssistantUsageService;
	let usageModel: MockModel;

	beforeEach(async () => {
		usageModel = createMockModel();
		const moduleRef = await Test.createTestingModule({
			providers: [AssistantUsageService, { provide: getModelToken('AssistantUsage'), useValue: usageModel }],
		}).compile();
		service = moduleRef.get(AssistantUsageService);
	});

	it('counts per UTC day and key, only below the limit, in one atomic upsert', async () => {
		usageModel.resolve('findOneAndUpdate', { count: 4 });

		expect(await service.consume('guest:1.2.3.4', 15, now)).toEqual({ allowed: true, used: 4 });
		expect(usageModel.findOneAndUpdate).toHaveBeenCalledWith(
			{ _id: '2026-11-24|guest:1.2.3.4', count: { $lt: 15 } },
			{ $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date('2026-11-26T00:00:00Z') } },
			{ upsert: true, new: true },
		);
	});

	it('reads a refused duplicate insert as "used up" after one retry', async () => {
		usageModel.reject('findOneAndUpdate', duplicate());
		usageModel.reject('findOneAndUpdate', duplicate());

		expect(await service.consume('site', 2000, now)).toEqual({ allowed: false, used: 2000 });
		expect(usageModel.findOneAndUpdate).toHaveBeenCalledTimes(2);
	});

	it('wins a first-request race on the retry', async () => {
		usageModel.reject('findOneAndUpdate', duplicate());
		usageModel.resolve('findOneAndUpdate', { count: 2 });

		expect(await service.consume('member:abc', 100, now)).toEqual({ allowed: true, used: 2 });
	});

	it('passes other database errors on', async () => {
		usageModel.reject('findOneAndUpdate', new Error('connection lost'));
		await expect(service.consume('site', 2000, now)).rejects.toThrow('connection lost');
	});

	it('reads today’s count without taking one', async () => {
		usageModel.resolve('findById', { count: 7 });
		expect(await service.used('guest:1.2.3.4', now)).toBe(7);
		expect(usageModel.findById).toHaveBeenCalledWith('2026-11-24|guest:1.2.3.4', { count: 1 });
		expect(await service.used('guest:1.2.3.4', now)).toBe(0);
		expect(usageModel.findOneAndUpdate).not.toHaveBeenCalled();
	});

	it('names the day in UTC', () => {
		// 06:00 in Seoul is still the previous UTC day
		expect(usageDay(new Date('2026-11-24T21:00:00Z'))).toBe('2026-11-24');
		expect(usageDay(new Date('2026-11-25T00:00:00Z'))).toBe('2026-11-25');
	});

	it('takes an amount at once only when it fits (D-56: spoken characters)', async () => {
		usageModel.resolve('findOneAndUpdate', { count: 140 });

		expect(await service.consumeAmount('tts:site', 40, 20_000, now)).toEqual({ allowed: true, used: 140 });
		expect(usageModel.findOneAndUpdate).toHaveBeenCalledWith(
			{ _id: '2026-11-24|tts:site', count: { $lte: 19_960 } },
			{ $inc: { count: 40 }, $setOnInsert: { expiresAt: new Date('2026-11-26T00:00:00Z') } },
			{ upsert: true, new: true },
		);
	});

	it('refuses an amount that does not fit, and one over the whole limit without asking the database', async () => {
		usageModel.reject('findOneAndUpdate', duplicate());
		usageModel.reject('findOneAndUpdate', duplicate());
		expect(await service.consumeAmount('tts:site', 40, 20_000, now)).toEqual({ allowed: false, used: 20_000 });

		usageModel.findOneAndUpdate.mockClear();
		expect(await service.consumeAmount('tts:site', 20_001, 20_000, now)).toEqual({ allowed: false, used: 20_000 });
		expect(usageModel.findOneAndUpdate).not.toHaveBeenCalled();
	});
});
