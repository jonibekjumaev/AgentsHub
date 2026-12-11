import { BadRequestException } from '@nestjs/common';
import { Currency } from '../../libs/enums/currency.enum';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { Types } from 'mongoose';
import { createMockModel, MockModel } from '../../../test/utils/mock-model';
import {
	assistantDailyCallCap,
	assistantEffort,
	assistantGuestDailyLimit,
	assistantMaxTokens,
	assistantMemberDailyLimit,
} from '../../libs/config';
import { AssistantLocale, AssistantStatus } from '../../libs/enums/assistant.enum';
import { ProductPricing } from '../../libs/enums/product.enum';
import { MemberType } from '../../libs/enums/member.enum';
import { assistantAnswerSchema } from './assistant-prompt';
import { AssistantCandidate, AssistantRetriever } from './assistant-retriever';
import { AssistantUsageService } from './assistant-usage.service';
import { AssistantService, assistantViewerKind, httpStatusOf } from './assistant.service';
import { LlmProvider, LlmUnavailableError } from './llm.provider';

const ids = Array.from({ length: 5 }, () => new Types.ObjectId());
const candidate = (index: number): AssistantCandidate => ({
	id: String(ids[index]),
	title: `Agent ${index}`,
	category: 'customer support',
	pricing: ProductPricing.FREE,
	price: null,
	currency: Currency.USD,
	tags: [],
	summary: 'Answers messages.',
	likes: 0,
	views: 0,
	rank: 0,
});
const product = (index: number) => ({ _id: ids[index], productTitle: `Agent ${index}` });

const modelAnswer = (overrides: Record<string, unknown> = {}) => ({
	outOfScope: false,
	needsDetails: false,
	contactSupport: false,
	picks: [
		{ ref: 'A2', reason: 'Fits the cafe.' },
		{ ref: 'A1', reason: 'Also fits.' },
	],
	answer: 'Two agents fit your cafe.',
	suggestBrief: false,
	briefTitle: '',
	briefContent: '',
	...overrides,
});

const guest = { memberId: null, memberType: null, address: '1.2.3.4' };
const member = { memberId: ids[4], memberType: MemberType.USER, address: '1.2.3.4' };

describe('AssistantService (D-54, R5)', () => {
	let service: AssistantService;
	let productModel: MockModel;
	let retriever: { retrieve: jest.Mock };
	let llm: { model: string | null; completeJson: jest.Mock };
	let usage: { consume: jest.Mock; used: jest.Mock };
	let logSpy: jest.SpyInstance;

	beforeEach(async () => {
		productModel = createMockModel();
		retriever = { retrieve: jest.fn().mockResolvedValue([candidate(0), candidate(1), candidate(2), candidate(3)]) };
		llm = { model: 'claude-haiku-5-5', completeJson: jest.fn() };
		usage = {
			consume: jest.fn().mockResolvedValue({ allowed: true, used: 3 }),
			used: jest.fn().mockResolvedValue(3),
		};
		logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
		const moduleRef = await Test.createTestingModule({
			providers: [
				AssistantService,
				{ provide: getModelToken('Product'), useValue: productModel },
				{ provide: AssistantRetriever, useValue: retriever },
				{ provide: LlmProvider, useValue: llm },
				{ provide: AssistantUsageService, useValue: usage },
			],
		}).compile();
		service = moduleRef.get(AssistantService);
	});

	afterEach(() => jest.restoreAllMocks());

	it('refuses a blank question before using any allowance', async () => {
		await expect(service.ask({ question: '   ' }, guest)).rejects.toThrow(BadRequestException);
		expect(usage.consume).not.toHaveBeenCalled();
	});

	it('answers with the model: prompt with the site language, checked picks as catalog cards', async () => {
		llm.completeJson.mockResolvedValue({ json: modelAnswer(), inputTokens: 1500, outputTokens: 90 });
		productModel.resolve('aggregate', [product(0), product(1)]);

		const answer = await service.ask({ question: ' bot for my cafe ', locale: AssistantLocale.UZ }, guest);

		expect(answer).toEqual({
			status: AssistantStatus.ANSWERED,
			answer: 'Two agents fit your cafe.',
			outOfScope: false,
			needsDetails: false,
			contactSupport: false,
			picks: [
				{ product: product(1), reason: 'Fits the cafe.' },
				{ product: product(0), reason: 'Also fits.' },
			],
			brief: null,
			loginRequired: false,
			remainingToday: assistantGuestDailyLimit - 3,
		});
		expect(retriever.retrieve).toHaveBeenCalledWith('bot for my cafe');
		expect(usage.consume).toHaveBeenNthCalledWith(1, 'guest:1.2.3.4', assistantGuestDailyLimit);
		expect(usage.consume).toHaveBeenNthCalledWith(2, 'site', assistantDailyCallCap);
		const [request] = llm.completeJson.mock.calls[0] as [
			{ user: string; schema: unknown; maxTokens: number; effort: string },
		];
		expect(request.user).toContain('<site_language>\nUzbek');
		expect(request).toMatchObject({
			schema: assistantAnswerSchema,
			maxTokens: assistantMaxTokens,
			effort: assistantEffort,
		});
	});

	it('leaves out a pick that is no longer ACTIVE when the cards load', async () => {
		llm.completeJson.mockResolvedValue({ json: modelAnswer(), inputTokens: 1, outputTokens: 1 });
		productModel.resolve('aggregate', [product(0)]); // A2's product was paused meanwhile

		const answer = await service.ask({ question: 'bot' }, guest);
		expect(answer.picks.map((pick) => pick.reason)).toEqual(['Also fits.']);
	});

	it('answers a repeated question from the cache: no allowance, no search, no model call', async () => {
		llm.completeJson.mockResolvedValue({ json: modelAnswer(), inputTokens: 1, outputTokens: 1 });
		productModel.resolve('aggregate', []).resolve('aggregate', []);
		await service.ask({ question: 'Bot for my cafe' }, guest);
		jest.clearAllMocks();
		usage.used.mockResolvedValue(5);

		const answer = await service.ask({ question: '  bot   for my CAFE' }, guest);

		expect(answer.status).toBe(AssistantStatus.ANSWERED);
		expect(answer.remainingToday).toBe(assistantGuestDailyLimit - 5);
		expect(usage.consume).not.toHaveBeenCalled();
		expect(retriever.retrieve).not.toHaveBeenCalled();
		expect(llm.completeJson).not.toHaveBeenCalled();
	});

	it('stops a guest at the daily limit with "log in to continue", and a member without it', async () => {
		usage.consume.mockResolvedValue({ allowed: false, used: assistantGuestDailyLimit });
		const asGuest = await service.ask({ question: 'bot' }, guest);
		expect(asGuest).toMatchObject({
			status: AssistantStatus.LIMIT_REACHED,
			loginRequired: true,
			remainingToday: 0,
			picks: [],
		});

		const asMember = await service.ask({ question: 'bot' }, member);
		expect(asMember).toMatchObject({ status: AssistantStatus.LIMIT_REACHED, loginRequired: false });
		expect(usage.consume).toHaveBeenLastCalledWith(`member:${String(ids[4])}`, assistantMemberDailyLimit);
		expect(retriever.retrieve).not.toHaveBeenCalled();
	});

	it('gives search results without a provider, and does not count a site call', async () => {
		llm.model = null;
		productModel.resolve('aggregate', [product(2), product(0), product(1)]);

		const answer = await service.ask({ question: 'bot' }, guest);

		expect(answer.status).toBe(AssistantStatus.SEARCH_ONLY);
		expect(answer.answer).toBe('');
		// the three best matches, in the retrieval order, without reasons
		expect(answer.picks).toEqual([
			{ product: product(0), reason: '' },
			{ product: product(1), reason: '' },
			{ product: product(2), reason: '' },
		]);
		expect(usage.consume).toHaveBeenCalledTimes(1);
		expect(llm.completeJson).not.toHaveBeenCalled();
	});

	it('gives search results once the site’s daily cap is reached', async () => {
		usage.consume
			.mockResolvedValueOnce({ allowed: true, used: 1 })
			.mockResolvedValueOnce({ allowed: false, used: 2000 });
		productModel.resolve('aggregate', []);

		const answer = await service.ask({ question: 'bot' }, guest);

		expect(answer.status).toBe(AssistantStatus.SEARCH_ONLY);
		expect(llm.completeJson).not.toHaveBeenCalled();
	});

	it.each([
		['the model fails', () => Promise.reject(new LlmUnavailableError('timeout'))],
		[
			'the answer has the wrong shape',
			() => Promise.resolve({ json: { nope: true }, inputTokens: 1, outputTokens: 1 }),
		],
	])('gives search results when %s, and does not cache them', async (_label, outcome) => {
		llm.completeJson.mockImplementation(outcome);
		productModel.resolve('aggregate', []).resolve('aggregate', []);

		expect((await service.ask({ question: 'bot' }, guest)).status).toBe(AssistantStatus.SEARCH_ONLY);
		await service.ask({ question: 'bot' }, guest);
		expect(llm.completeJson).toHaveBeenCalledTimes(2);
	});

	it('logs the HTTP status of a provider failure, never its text (D-60)', async () => {
		llm.completeJson.mockRejectedValue(new LlmUnavailableError('error', 'Gemini 429: quota exceeded for my secret'));
		productModel.resolve('aggregate', []);
		await service.ask({ question: 'bot' }, guest);

		const line = (logSpy.mock.calls as unknown[][])
			.map((call) => String(call[0]))
			.find((l) => l.startsWith('Assistant:'));
		expect(line).toContain('"skipped":"error"');
		expect(line).toContain('"httpStatus":429');
		expect(line).not.toContain('secret');
		expect(httpStatusOf('Anthropic 529: overloaded')).toBe(529);
		expect(httpStatusOf('Network error')).toBeUndefined();
	});

	it('tells the model who is asking, and keeps a separate cache per kind of viewer (D-60)', async () => {
		llm.completeJson.mockResolvedValue({ json: modelAnswer(), inputTokens: 1, outputTokens: 1 });
		productModel.resolve('aggregate', []).resolve('aggregate', []);
		const creator = { memberId: new Types.ObjectId(), memberType: MemberType.CREATOR, address: '1.2.3.4' };

		await service.ask({ question: 'can I post a brief?' }, member);
		await service.ask({ question: 'can I post a brief?' }, creator);

		expect(llm.completeJson).toHaveBeenCalledTimes(2);
		const users = (llm.completeJson.mock.calls as [{ user: string }][]).map(([request]) => request.user);
		expect(users[0]).toContain('<viewer>\nbuyer\n</viewer>');
		expect(users[1]).toContain('<viewer>\ncreator\n</viewer>');
		expect(assistantViewerKind(guest)).toBe('guest');
	});

	it("reads an old client's previous question as a one-turn history and keeps it out of the plain cache", async () => {
		llm.completeJson.mockResolvedValue({ json: modelAnswer(), inputTokens: 1, outputTokens: 1 });
		productModel.resolve('aggregate', []).resolve('aggregate', []);

		await service.ask({ question: 'a cheaper one?', previousQuestion: ' Instagram bot ' }, guest);
		expect(retriever.retrieve).toHaveBeenCalledWith('Instagram bot\na cheaper one?');
		const [request] = llm.completeJson.mock.calls[0] as [{ user: string }];
		expect(request.user).toContain('<history>\n{"visitor":"Instagram bot","assistant":""}\n</history>');

		// the same words without the previous question are a new question: no cache hit
		await service.ask({ question: 'a cheaper one?' }, guest);
		expect(llm.completeJson).toHaveBeenCalledTimes(2);
		expect(retriever.retrieve).toHaveBeenLastCalledWith('a cheaper one?');
	});

	it('D-71: the history wins over the previous question; the search takes the last two questions, never the answers', async () => {
		llm.completeJson.mockResolvedValue({ json: modelAnswer(), inputTokens: 1, outputTokens: 1 });
		productModel.resolve('aggregate', []);
		const history = [
			{ question: 'old topic', answer: 'old answer' },
			{ question: 'I need a bot', answer: 'For which channel?' },
			{ question: ' instagramda sotishi kerak ', answer: 'Hech narsa topilmadi.' },
		];

		await service.ask({ question: 'aytdimku', previousQuestion: 'ignored', history }, guest);
		expect(retriever.retrieve).toHaveBeenCalledWith('I need a bot\ninstagramda sotishi kerak\naytdimku');
		const [request] = llm.completeJson.mock.calls[0] as [{ user: string }];
		expect(request.user).toContain('{"visitor":"old topic","assistant":"old answer"}');
		expect(request.user).not.toContain('ignored');
	});

	it('passes an unexpected error on', async () => {
		llm.completeJson.mockRejectedValue(new TypeError('bug'));
		await expect(service.ask({ question: 'bot' }, guest)).rejects.toThrow('bug');
	});

	it('logs one line per question with the prompt version, never the question', async () => {
		llm.completeJson.mockResolvedValue({ json: modelAnswer(), inputTokens: 1500, outputTokens: 90 });
		productModel.resolve('aggregate', []);
		await service.ask({ question: 'my secret clinic plan' }, guest);

		const lines = (logSpy.mock.calls as unknown[][])
			.map((call) => String(call[0]))
			.filter((line) => line.startsWith('Assistant:'));
		expect(lines).toHaveLength(1);
		expect(lines[0]).toContain('"promptVersion"');
		expect(lines[0]).toContain('"inputTokens":1500');
		expect(lines[0]).not.toContain('secret clinic');
	});
});
