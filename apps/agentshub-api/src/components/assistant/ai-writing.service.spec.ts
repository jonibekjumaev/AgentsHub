import { Types } from 'mongoose';
import { aiWritingDailyLimit, assistantDailyCallCap } from '../../libs/config';
import { AgentCategory } from '../../libs/enums/agent-category.enum';
import { AiWritingStatus, AssistantLocale } from '../../libs/enums/assistant.enum';
import { AiWritingService } from './ai-writing.service';
import { AGENT_WRITING_PROMPT, BRIEF_WRITING_PROMPT, agentDraftSchema, briefDraftSchema } from './ai-writing.prompt';
import type { AssistantUsageService } from './assistant-usage.service';
import { LlmJsonRequest, LlmJsonResult, LlmProvider, LlmUnavailableError } from './llm.provider';

const memberId = new Types.ObjectId();

class FakeLlm extends LlmProvider {
	readonly requests: LlmJsonRequest[] = [];
	constructor(
		readonly model: string | null,
		private readonly reply: unknown,
	) {
		super();
	}
	completeJson(request: LlmJsonRequest): Promise<LlmJsonResult> {
		this.requests.push(request);
		if (this.reply instanceof Error) return Promise.reject(this.reply);
		return Promise.resolve({ json: this.reply, inputTokens: 10, outputTokens: 20 });
	}
}

const briefJson = {
	usable: true,
	briefTitle: 'A booking assistant for a dental clinic',
	briefCategory: 'CUSTOMER_SUPPORT',
	briefContent: 'Our clinic takes bookings by phone. We need an agent that books and reminds patients on Telegram.',
};

const setup = (
	reply: unknown = briefJson,
	model: string | null = 'gemini-3.5-flash-lite',
	used: Record<string, number> = {},
) => {
	const llm = new FakeLlm(model, reply);
	const counts = { ...used };
	const usage = {
		consume: jest.fn((key: string, limit: number) => {
			const now = counts[key] ?? 0;
			if (now >= limit) return Promise.resolve({ allowed: false, used: limit });
			counts[key] = now + 1;
			return Promise.resolve({ allowed: true, used: now + 1 });
		}),
	};
	return { service: new AiWritingService(llm, usage as unknown as AssistantUsageService), llm, usage, counts };
};

describe('AiWritingService (D-58)', () => {
	beforeEach(() => {
		jest.spyOn(console, 'log').mockImplementation(() => undefined);
		jest.spyOn(console, 'error').mockImplementation(() => undefined);
	});
	afterEach(() => jest.restoreAllMocks());

	it('drafts a brief: the brief prompt and schema, the notes and current text as data, low effort', async () => {
		const { service, llm, counts } = setup();
		const result = await service.draftBrief(
			{ notes: 'dental clinic, bookings by phone', currentTitle: 'Booking bot', locale: AssistantLocale.UZ },
			memberId,
		);

		expect(result).toEqual({
			status: AiWritingStatus.DRAFTED,
			draft: {
				briefTitle: briefJson.briefTitle,
				briefCategory: AgentCategory.CUSTOMER_SUPPORT,
				briefContent: briefJson.briefContent,
			},
			remainingToday: aiWritingDailyLimit - 1,
		});
		expect(llm.requests[0]).toMatchObject({ system: BRIEF_WRITING_PROMPT, schema: briefDraftSchema, effort: 'low' });
		expect(llm.requests[0].user).toContain('<site_language>Uzbek</site_language>');
		expect(llm.requests[0].user).toContain('<notes>"dental clinic, bookings by phone"</notes>');
		expect(llm.requests[0].user).toContain('<current>{"title":"Booking bot"}</current>');
		expect(counts).toEqual({ [`writing:member:${String(memberId)}`]: 1, site: 1 });
	});

	it('drafts an agent listing with the listing prompt and schema', async () => {
		const { service, llm } = setup({
			usable: true,
			productTitle: 'ClinicBot: bookings on Telegram',
			productCategory: 'AUTOMATION',
			productDesc: 'ClinicBot books appointments and sends reminders on Telegram for small clinics.',
			productTags: ['telegram', 'booking'],
		});
		const result = await service.draftAgent({ notes: 'my telegram booking bot for clinics' }, memberId);
		expect(result).toMatchObject({ status: AiWritingStatus.DRAFTED, draft: { productTags: ['telegram', 'booking'] } });
		expect(llm.requests[0]).toMatchObject({ system: AGENT_WRITING_PROMPT, schema: agentDraftSchema });
		expect(llm.requests[0].user).not.toContain('<current>');
	});

	it('is UNCLEAR when the notes were not a need, and UNAVAILABLE when the draft cannot be used', async () => {
		expect(
			(await setup({ ...briefJson, usable: false }).service.draftBrief({ notes: 'hello there!!' }, memberId)).status,
		).toBe(AiWritingStatus.UNCLEAR);
		const short = await setup({ ...briefJson, briefContent: 'Too short.' }).service.draftBrief(
			{ notes: 'clinic bookings' },
			memberId,
		);
		expect(short).toMatchObject({ status: AiWritingStatus.UNAVAILABLE, draft: null });
	});

	it('is UNAVAILABLE without a key (nothing counted) and when the model fails', async () => {
		const off = setup(briefJson, null);
		expect(off.service.enabled).toBe(false);
		expect(await off.service.draftBrief({ notes: 'clinic bookings' }, memberId)).toEqual({
			status: AiWritingStatus.UNAVAILABLE,
			draft: null,
			remainingToday: 0,
		});
		expect(off.usage.consume).not.toHaveBeenCalled();

		const failing = setup(new LlmUnavailableError('timeout'));
		expect((await failing.service.draftBrief({ notes: 'clinic bookings' }, memberId)).status).toBe(
			AiWritingStatus.UNAVAILABLE,
		);
	});

	it("stops at the member's daily drafts, and at the site's LLM calls, before calling the model", async () => {
		const full = setup(briefJson, 'm', { [`writing:member:${String(memberId)}`]: aiWritingDailyLimit });
		expect(await full.service.draftBrief({ notes: 'clinic bookings' }, memberId)).toMatchObject({
			status: AiWritingStatus.LIMIT_REACHED,
			remainingToday: 0,
		});
		expect(full.llm.requests).toHaveLength(0);

		const siteFull = setup(briefJson, 'm', { site: assistantDailyCallCap });
		expect((await siteFull.service.draftBrief({ notes: 'clinic bookings' }, memberId)).status).toBe(
			AiWritingStatus.UNAVAILABLE,
		);
		expect(siteFull.llm.requests).toHaveLength(0);
	});

	it('lets an unexpected error through (a bug, not an unavailable model)', async () => {
		await expect(
			setup(new TypeError('bug')).service.draftBrief({ notes: 'clinic bookings' }, memberId),
		).rejects.toThrow('bug');
	});
});
