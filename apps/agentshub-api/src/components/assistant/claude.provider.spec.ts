import Anthropic from '@anthropic-ai/sdk';
import type { Message } from '@anthropic-ai/sdk/resources/messages';
import { defaultAssistantModel, llmMaxRetries, llmTimeoutMs } from '../../libs/config';
import { ClaudeLlmProvider, MessagesClient } from './claude.provider';
import { llmProviderFromEnv } from './llm-provider.from-env';
import { DisabledLlmProvider, LlmJsonRequest, LlmUnavailableError } from './llm.provider';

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
};

const message = (overrides: Partial<Message> = {}): Message =>
	({
		id: 'msg_1',
		type: 'message',
		role: 'assistant',
		model: 'claude-haiku-5-5',
		content: [{ type: 'text', text: '{"answer":"Try the Telegram bot."}', citations: null }],
		stop_reason: 'end_turn',
		stop_sequence: null,
		usage: { input_tokens: 1200, output_tokens: 80 },
		...overrides,
	}) as Message;

const reasonOf = async (promise: Promise<unknown>) => {
	const err = await promise.then(
		() => null,
		(e: unknown) => e,
	);
	expect(err).toBeInstanceOf(LlmUnavailableError);
	return (err as LlmUnavailableError).reason;
};

describe('ClaudeLlmProvider (D-54, R2)', () => {
	let create: jest.Mock;
	let provider: ClaudeLlmProvider;

	beforeEach(() => {
		create = jest.fn().mockResolvedValue(message());
		const client: MessagesClient = { messages: { create } };
		provider = new ClaudeLlmProvider(client, 'claude-haiku-5-5');
	});

	it('sends one user turn with the schema as structured output, the timeout and the retries', async () => {
		const result = await provider.completeJson(request);

		expect(result).toEqual({ json: { answer: 'Try the Telegram bot.' }, inputTokens: 1200, outputTokens: 80 });
		expect(create).toHaveBeenCalledWith(
			{
				model: 'claude-haiku-5-5',
				max_tokens: 400,
				system: 'rules',
				messages: [{ role: 'user', content: 'question' }],
				output_config: { format: { type: 'json_schema', schema: request.schema } },
			},
			{ timeout: llmTimeoutMs, maxRetries: llmMaxRetries },
		);
	});

	it('passes the effort when the request sets one', async () => {
		await provider.completeJson({ ...request, effort: 'low' });
		const [body] = create.mock.calls[0] as [{ output_config: unknown }];
		expect(body.output_config).toEqual({ format: { type: 'json_schema', schema: request.schema }, effort: 'low' });
	});

	it('reads the text block wherever it is in the content', async () => {
		create.mockResolvedValue(
			message({
				content: [
					{ type: 'thinking', thinking: '…', signature: 's' },
					{ type: 'text', text: '{"answer":"ok"}', citations: null },
				] as Message['content'],
			}),
		);
		expect((await provider.completeJson(request)).json).toEqual({ answer: 'ok' });
	});

	it('does not trust a refusal or a truncated answer', async () => {
		create.mockResolvedValueOnce(message({ stop_reason: 'refusal' }));
		expect(await reasonOf(provider.completeJson(request))).toBe('refusal');

		create.mockResolvedValueOnce(
			message({ stop_reason: 'max_tokens', content: [{ type: 'text', text: '{"ans', citations: null }] }),
		);
		expect(await reasonOf(provider.completeJson(request))).toBe('truncated');
	});

	it('reports a missing text block or text that is not JSON', async () => {
		create.mockResolvedValueOnce(message({ content: [] }));
		expect(await reasonOf(provider.completeJson(request))).toBe('invalid_json');

		create.mockResolvedValueOnce(message({ content: [{ type: 'text', text: 'Sure! Here it is', citations: null }] }));
		expect(await reasonOf(provider.completeJson(request))).toBe('invalid_json');
	});

	it('maps a timeout and other SDK errors, without the request content', async () => {
		create.mockRejectedValueOnce(new Anthropic.APIConnectionTimeoutError());
		expect(await reasonOf(provider.completeJson(request))).toBe('timeout');

		create.mockRejectedValueOnce(new Anthropic.RateLimitError(429, { type: 'error' }, 'Rate limited', new Headers()));
		const err = await provider.completeJson(request).catch((e: unknown) => e);
		expect(err).toMatchObject({ reason: 'error' });
		expect((err as Error).message).toContain('429');

		create.mockRejectedValueOnce(new TypeError('fetch failed'));
		expect(await reasonOf(provider.completeJson(request))).toBe('error');
	});
});

describe('llmProviderFromEnv (D-54)', () => {
	beforeEach(() => jest.spyOn(console, 'log').mockImplementation(() => undefined));
	afterEach(() => jest.restoreAllMocks());

	it('is disabled without a key, and a disabled provider always refuses with "disabled"', async () => {
		const provider = llmProviderFromEnv({ ANTHROPIC_API_KEY: '  ' });
		expect(provider).toBeInstanceOf(DisabledLlmProvider);
		expect(provider.model).toBeNull();
		expect(await reasonOf(provider.completeJson(request))).toBe('disabled');
	});

	it('uses Claude Haiku 5.5 unless ASSISTANT_MODEL says otherwise', () => {
		expect(llmProviderFromEnv({ ANTHROPIC_API_KEY: 'sk-test' }).model).toBe(defaultAssistantModel);
		expect(llmProviderFromEnv({ ANTHROPIC_API_KEY: 'sk-test', ASSISTANT_MODEL: 'claude-sonnet-5-5' }).model).toBe(
			'claude-sonnet-5-5',
		);
	});
});
