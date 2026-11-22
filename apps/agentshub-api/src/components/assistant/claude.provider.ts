import Anthropic from '@anthropic-ai/sdk';
import type { Message, MessageCreateParamsNonStreaming } from '@anthropic-ai/sdk/resources/messages';
import { defaultAssistantModel, llmMaxRetries, llmTimeoutMs } from '../../libs/config';
import { DisabledLlmProvider, LlmJsonRequest, LlmJsonResult, LlmProvider, LlmUnavailableError } from './llm.provider';

/** The part of the SDK client this provider uses; the real client fits it, a spec passes a fake. */
export type MessagesClient = {
	messages: {
		create(
			body: MessageCreateParamsNonStreaming,
			options?: { timeout?: number; maxRetries?: number },
		): Promise<Message>;
	};
};

/**
 * D-54: Claude through the official SDK, with structured outputs (`output_config.format`, json_schema): the API
 * constrains the text to the schema, and the SDK brings typed errors, retries and the timeout. One user turn, no
 * prefill (prefilling does not work with JSON outputs).
 */
export class ClaudeLlmProvider extends LlmProvider {
	constructor(
		private readonly client: MessagesClient,
		readonly model: string,
		private readonly timeoutMs = llmTimeoutMs,
		private readonly maxRetries = llmMaxRetries,
	) {
		super();
	}

	async completeJson(request: LlmJsonRequest): Promise<LlmJsonResult> {
		let message: Message;
		try {
			message = await this.client.messages.create(
				{
					model: this.model,
					max_tokens: request.maxTokens,
					system: request.system,
					messages: [{ role: 'user', content: request.user }],
					output_config: {
						format: { type: 'json_schema', schema: request.schema },
						...(request.effort ? { effort: request.effort } : {}),
					},
				},
				{ timeout: this.timeoutMs, maxRetries: this.maxRetries },
			);
		} catch (err) {
			throw toUnavailable(err);
		}

		// both still bill the tokens; neither text can be trusted to match the schema
		if (message.stop_reason === 'refusal') throw new LlmUnavailableError('refusal', 'The model declined the request');
		if (message.stop_reason === 'max_tokens') throw new LlmUnavailableError('truncated', 'The answer hit max_tokens');

		const text = message.content.find((block) => block.type === 'text');
		if (!text || text.type !== 'text') throw new LlmUnavailableError('invalid_json', 'No text block in the answer');
		let json: unknown;
		try {
			json = JSON.parse(text.text);
		} catch {
			throw new LlmUnavailableError('invalid_json', 'The answer is not JSON');
		}
		return { json, inputTokens: message.usage.input_tokens, outputTokens: message.usage.output_tokens };
	}
}

/** SDK errors → our reasons; the message keeps the status for the log, never the request content. */
const toUnavailable = (err: unknown): LlmUnavailableError => {
	if (err instanceof LlmUnavailableError) return err;
	if (err instanceof Anthropic.APIConnectionTimeoutError)
		return new LlmUnavailableError('timeout', 'The LLM call timed out');
	if (err instanceof Anthropic.APIError) {
		return new LlmUnavailableError('error', `Anthropic ${err.status ?? 'connection'}: ${err.message.slice(0, 200)}`);
	}
	return new LlmUnavailableError('error', err instanceof Error ? err.message.slice(0, 200) : 'Unknown LLM error');
};

/**
 * D-54: the provider from the environment. ANTHROPIC_API_KEY turns the assistant's LLM on; ASSISTANT_MODEL changes the
 * model (default Claude Haiku 5.5). Without a key the assistant still answers, with plain search results.
 */
export const llmProviderFromEnv = (env: NodeJS.ProcessEnv = process.env): LlmProvider => {
	const apiKey = env.ANTHROPIC_API_KEY?.trim();
	if (!apiKey) {
		console.log('ANTHROPIC_API_KEY is not set: the assistant answers with search results only');
		return new DisabledLlmProvider();
	}
	const model = env.ASSISTANT_MODEL?.trim() || defaultAssistantModel;
	// the SDK's own retries and timeout are passed per call, so the client keeps its defaults
	return new ClaudeLlmProvider(new Anthropic({ apiKey }), model);
};
