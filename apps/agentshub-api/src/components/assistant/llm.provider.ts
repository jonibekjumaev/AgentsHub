/**
 * Why a call gave no usable JSON (D-54). The assistant answers with plain search results in every case; the reason is
 * logged and counted, and only `disabled` is expected in normal operation (no API key).
 * - disabled: no provider configured;
 * - timeout: no answer in time;
 * - refusal: the model declined (stop_reason "refusal"; the text may not match the schema);
 * - truncated: max_tokens reached, the JSON is incomplete;
 * - invalid_json: no text block, or text that does not parse;
 * - error: any other API or network failure (auth, rate limit, overload, 5xx…).
 */
export type LlmFailure = 'disabled' | 'timeout' | 'refusal' | 'truncated' | 'invalid_json' | 'error';

export class LlmUnavailableError extends Error {
	constructor(
		public readonly reason: LlmFailure,
		message: string = reason,
	) {
		super(message);
		this.name = 'LlmUnavailableError';
	}
}

export type LlmJsonRequest = {
	/** Instructions: who the model is, the rules, the output contract. */
	system: string;
	/** The turn's content: the candidates (data) and the visitor's question. */
	user: string;
	/** JSON Schema of the answer (structured outputs: objects need additionalProperties: false). */
	schema: Record<string, unknown>;
	/** Output budget, thinking included. */
	maxTokens: number;
	/** How much the model may think; the provider's default when missing. */
	effort?: 'low' | 'medium' | 'high';
};

export type LlmJsonResult = {
	/** Parsed, schema-shaped by the API; still unchecked against our own rules (R4). */
	json: unknown;
	inputTokens: number;
	outputTokens: number;
};

/**
 * D-54: the LLM behind the assistant, as EmbeddingProvider is the embedding model (D-52): one implementation per
 * vendor, a disabled one, fakes in specs. `model` is null when disabled.
 */
export abstract class LlmProvider {
	abstract readonly model: string | null;
	abstract completeJson(request: LlmJsonRequest): Promise<LlmJsonResult>;
}

export class DisabledLlmProvider extends LlmProvider {
	readonly model = null;

	completeJson(): Promise<LlmJsonResult> {
		return Promise.reject(
			new LlmUnavailableError('disabled', 'No LLM provider configured (ANTHROPIC_API_KEY or GEMINI_API_KEY)'),
		);
	}
}
