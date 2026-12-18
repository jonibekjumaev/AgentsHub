import { defaultGeminiModel } from '../../libs/config';
import { geminiApiBase, GeminiFetch, GeminiLlmProvider } from './gemini.provider';
import { DisabledLlmProvider, LlmJsonRequest, LlmUnavailableError } from './llm.provider';
import { llmProviderFromEnv } from './llm-provider.from-env';
import { ClaudeLlmProvider } from './claude.provider';

const request: LlmJsonRequest = {
	system: 'rules',
	user: 'question',
	schema: {
		type: 'object',
		properties: { answer: { type: 'string' } },
		required: ['answer'],
		additionalProperties: false,
	},
	maxTokens: 400,
	effort: 'low',
};

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const answered = (text: string, extra: Record<string, unknown> = {}) =>
	json({
		candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }],
		usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 30, thoughtsTokenCount: 12 },
		...extra,
	});

/** A fetch answering with `responses` in order; it records every call. */
const fakeFetch = (...responses: (Response | Error)[]) => {
	const calls: { url: string; init: RequestInit }[] = [];
	const fn = jest.fn<ReturnType<GeminiFetch>, Parameters<GeminiFetch>>((url, init) => {
		calls.push({ url, init });
		const next = responses.shift();
		return next instanceof Error ? Promise.reject(next) : Promise.resolve(next!);
	});
	return { fn, calls };
};

const reasonOf = async (promise: Promise<unknown>) => {
	const error = await promise.catch((err: unknown) => err);
	expect(error).toBeInstanceOf(LlmUnavailableError);
	return (error as LlmUnavailableError).reason;
};

describe('GeminiLlmProvider (D-57)', () => {
	it('sends the rules, the turn, the schema and the effort, and returns the parsed JSON with the token counts', async () => {
		const { fn, calls } = fakeFetch(answered('{"answer":"Try A1."}'));
		const provider = new GeminiLlmProvider('key-1', 'gemini-3.5-flash-lite', fn);

		expect(await provider.completeJson(request)).toEqual({
			json: { answer: 'Try A1.' },
			inputTokens: 120,
			outputTokens: 42,
		});
		expect(calls[0].url).toBe(`${geminiApiBase}/models/gemini-3.5-flash-lite:generateContent`);
		expect(calls[0].init.headers).toEqual({ 'x-goog-api-key': 'key-1', 'Content-Type': 'application/json' });
		expect(JSON.parse(calls[0].init.body as string)).toEqual({
			systemInstruction: { parts: [{ text: 'rules' }] },
			contents: [{ role: 'user', parts: [{ text: 'question' }] }],
			generationConfig: {
				maxOutputTokens: 400,
				responseFormat: { text: { mimeType: 'APPLICATION_JSON', schema: request.schema } },
				thinkingConfig: { thinkingLevel: 'low' },
			},
		});
	});

	it('leaves the thinking level to the model when no effort is given, and skips thought parts', async () => {
		const { fn, calls } = fakeFetch(
			json({
				candidates: [
					{
						content: { parts: [{ text: 'thinking…', thought: true }, { text: '{"answer":"ok"}' }] },
						finishReason: 'STOP',
					},
				],
			}),
		);
		const result = await new GeminiLlmProvider('k', 'm', fn).completeJson({ ...request, effort: undefined });
		expect(result.json).toEqual({ answer: 'ok' });
		expect(result.inputTokens).toBe(0);
		const body = JSON.parse(calls[0].init.body as string) as { generationConfig: Record<string, unknown> };
		expect(body.generationConfig).not.toHaveProperty('thinkingConfig');
	});

	it('maps a blocked prompt and a safety stop to "refusal", the token limit to "truncated"', async () => {
		const blocked = fakeFetch(json({ promptFeedback: { blockReason: 'SAFETY' } }));
		expect(await reasonOf(new GeminiLlmProvider('k', 'm', blocked.fn).completeJson(request))).toBe('refusal');

		const safety = fakeFetch(json({ candidates: [{ finishReason: 'SAFETY' }] }));
		expect(await reasonOf(new GeminiLlmProvider('k', 'm', safety.fn).completeJson(request))).toBe('refusal');

		const long = fakeFetch(
			json({ candidates: [{ content: { parts: [{ text: '{"answer":"cut' }] }, finishReason: 'MAX_TOKENS' }] }),
		);
		expect(await reasonOf(new GeminiLlmProvider('k', 'm', long.fn).completeJson(request))).toBe('truncated');
	});

	it('maps no text, text that is not JSON and a body that is not JSON to "invalid_json"', async () => {
		const empty = fakeFetch(json({ candidates: [{ content: { parts: [] }, finishReason: 'STOP' }] }));
		expect(await reasonOf(new GeminiLlmProvider('k', 'm', empty.fn).completeJson(request))).toBe('invalid_json');

		const prose = fakeFetch(answered('Sure! Here are some agents.'));
		expect(await reasonOf(new GeminiLlmProvider('k', 'm', prose.fn).completeJson(request))).toBe('invalid_json');

		const html = fakeFetch(new Response('<html>', { status: 200 }));
		expect(await reasonOf(new GeminiLlmProvider('k', 'm', html.fn).completeJson(request))).toBe('invalid_json');
	});

	it('retries a rate limit or a server error once, then gives up with the status', async () => {
		const recovered = fakeFetch(json({ error: 'busy' }, 503), answered('{"answer":"ok"}'));
		expect((await new GeminiLlmProvider('k', 'm', recovered.fn, 1000, 1).completeJson(request)).json).toEqual({
			answer: 'ok',
		});
		expect(recovered.fn).toHaveBeenCalledTimes(2);

		const limited = fakeFetch(json({}, 429), json({ error: { message: 'quota' } }, 429));
		const error = await new GeminiLlmProvider('k', 'm', limited.fn, 1000, 1)
			.completeJson(request)
			.catch((err: unknown) => err);
		expect(error).toMatchObject({ reason: 'error' });
		expect((error as Error).message).toContain('Gemini 429');
	});

	it('does not retry a bad key or a bad request', async () => {
		const { fn } = fakeFetch(json({ error: { message: 'API key not valid' } }, 400));
		expect(await reasonOf(new GeminiLlmProvider('bad', 'm', fn, 1000, 1).completeJson(request))).toBe('error');
		expect(fn).toHaveBeenCalledTimes(1);
	});

	it('maps a timeout on the last attempt to "timeout" and a network failure to "error"', async () => {
		const timeout = Object.assign(new Error('timed out'), { name: 'TimeoutError' });
		const slow = fakeFetch(timeout, timeout);
		expect(await reasonOf(new GeminiLlmProvider('k', 'm', slow.fn, 1000, 1).completeJson(request))).toBe('timeout');

		const down = fakeFetch(new TypeError('fetch failed'));
		expect(await reasonOf(new GeminiLlmProvider('k', 'm', down.fn, 1000, 0).completeJson(request))).toBe('error');
	});
});

describe('llmProviderFromEnv (D-57)', () => {
	beforeEach(() => jest.spyOn(console, 'log').mockImplementation(() => undefined));
	afterEach(() => jest.restoreAllMocks());

	it('takes the first key found: Claude, then Gemini; none is disabled', () => {
		expect(llmProviderFromEnv({ ANTHROPIC_API_KEY: 'a', GEMINI_API_KEY: 'g' })).toBeInstanceOf(ClaudeLlmProvider);
		const gemini = llmProviderFromEnv({ GEMINI_API_KEY: 'g' });
		expect(gemini).toBeInstanceOf(GeminiLlmProvider);
		expect(gemini.model).toBe(defaultGeminiModel);
		expect(llmProviderFromEnv({})).toBeInstanceOf(DisabledLlmProvider);
	});

	it('follows LLM_PROVIDER when both keys are set, and ASSISTANT_MODEL for the chosen one', () => {
		const chosen = llmProviderFromEnv({
			ANTHROPIC_API_KEY: 'a',
			GEMINI_API_KEY: 'g',
			LLM_PROVIDER: ' Gemini ',
			ASSISTANT_MODEL: 'gemini-3.6-flash',
		});
		expect(chosen).toBeInstanceOf(GeminiLlmProvider);
		expect(chosen.model).toBe('gemini-3.6-flash');
	});

	it('treats an empty or blank LLM_PROVIDER as not set and takes the key found (B25)', () => {
		expect(llmProviderFromEnv({ GEMINI_API_KEY: 'g', LLM_PROVIDER: '' })).toBeInstanceOf(GeminiLlmProvider);
		expect(llmProviderFromEnv({ GEMINI_API_KEY: 'g', LLM_PROVIDER: '   ' })).toBeInstanceOf(GeminiLlmProvider);
		expect(llmProviderFromEnv({ ANTHROPIC_API_KEY: 'a', LLM_PROVIDER: '' })).toBeInstanceOf(ClaudeLlmProvider);
		expect(llmProviderFromEnv({ LLM_PROVIDER: '' })).toBeInstanceOf(DisabledLlmProvider);
	});

	it('is disabled when LLM_PROVIDER names a provider without its key, or an unknown one', () => {
		expect(llmProviderFromEnv({ ANTHROPIC_API_KEY: 'a', LLM_PROVIDER: 'gemini' })).toBeInstanceOf(DisabledLlmProvider);
		expect(llmProviderFromEnv({ GEMINI_API_KEY: 'g', LLM_PROVIDER: 'openai' })).toBeInstanceOf(DisabledLlmProvider);
	});
});
