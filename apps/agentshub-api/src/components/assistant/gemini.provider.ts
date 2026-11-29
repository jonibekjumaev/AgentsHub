import { defaultGeminiModel, llmMaxRetries, llmTimeoutMs } from '../../libs/config';
import { LlmJsonRequest, LlmJsonResult, LlmProvider, LlmUnavailableError } from './llm.provider';

export const geminiApiBase = 'https://generativelanguage.googleapis.com/v1beta';

/** The fetch this provider calls; the global one in the app, a fake in specs. */
export type GeminiFetch = (url: string, init: RequestInit) => Promise<Response>;

/** The parts of a generateContent response we read. */
type GeminiResponse = {
	candidates?: {
		content?: { parts?: { text?: string; thought?: boolean }[] };
		finishReason?: string;
	}[];
	promptFeedback?: { blockReason?: string };
	usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
};

/** Finish reasons that mean the model (or its safety filters) would not answer: like Claude's "refusal". */
const REFUSED = new Set(['SAFETY', 'RECITATION', 'LANGUAGE', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII']);

/** Worth one more try: rate limit and server trouble. A 4xx other than 429 (bad key, bad request) is not. */
const retryable = (status: number) => status === 429 || status >= 500;

/**
 * D-57: Gemini behind the same contract as Claude (D-54), over plain HTTP (one POST to generateContent, no SDK).
 * Structured output constrains the answer to the JSON Schema (`generationConfig.responseFormat`); the effort maps to
 * Gemini 3's `thinkingLevel`. On the free tier Google may use prompts and answers to improve its products: fine for
 * development and the eval, a reason to prefer a paid key for the public site (see D-57).
 */
export class GeminiLlmProvider extends LlmProvider {
	constructor(
		private readonly apiKey: string,
		readonly model: string,
		private readonly fetchFn: GeminiFetch = (url, init) => fetch(url, init),
		private readonly timeoutMs = llmTimeoutMs,
		private readonly maxRetries = llmMaxRetries,
	) {
		super();
	}

	async completeJson(request: LlmJsonRequest): Promise<LlmJsonResult> {
		const body = JSON.stringify({
			systemInstruction: { parts: [{ text: request.system }] },
			contents: [{ role: 'user', parts: [{ text: request.user }] }],
			generationConfig: {
				maxOutputTokens: request.maxTokens,
				responseFormat: { text: { mimeType: 'APPLICATION_JSON', schema: request.schema } },
				...(request.effort ? { thinkingConfig: { thinkingLevel: request.effort } } : {}),
			},
		});

		const response = await this.post(body);
		const data = (await response.json().catch(() => null)) as GeminiResponse | null;
		if (!data) throw new LlmUnavailableError('invalid_json', 'The Gemini response is not JSON');

		if (data.promptFeedback?.blockReason) {
			throw new LlmUnavailableError('refusal', `Gemini blocked the prompt: ${data.promptFeedback.blockReason}`);
		}
		const candidate = data.candidates?.[0];
		const finish = candidate?.finishReason ?? '';
		if (REFUSED.has(finish)) throw new LlmUnavailableError('refusal', `Gemini stopped: ${finish}`);
		if (finish === 'MAX_TOKENS') throw new LlmUnavailableError('truncated', 'The answer hit maxOutputTokens');

		// thought summaries (if any) are not the answer
		const text = (candidate?.content?.parts ?? [])
			.filter((part) => !part.thought && typeof part.text === 'string')
			.map((part) => part.text)
			.join('');
		if (!text) throw new LlmUnavailableError('invalid_json', `No text in the answer (finish: ${finish || 'none'})`);
		let json: unknown;
		try {
			json = JSON.parse(text);
		} catch {
			throw new LlmUnavailableError('invalid_json', 'The answer is not JSON');
		}
		const usage = data.usageMetadata ?? {};
		return {
			json,
			inputTokens: usage.promptTokenCount ?? 0,
			// thinking is billed as output, as with Claude
			outputTokens: (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0),
		};
	}

	/** One POST with the timeout per attempt, retried on 429/5xx/network up to maxRetries times. */
	private async post(body: string): Promise<Response> {
		const url = `${geminiApiBase}/models/${encodeURIComponent(this.model)}:generateContent`;
		for (let attempt = 0; ; attempt++) {
			const last = attempt >= this.maxRetries;
			let response: Response;
			try {
				response = await this.fetchFn(url, {
					method: 'POST',
					headers: { 'x-goog-api-key': this.apiKey, 'Content-Type': 'application/json' },
					body,
					signal: AbortSignal.timeout(this.timeoutMs),
				});
			} catch (err) {
				if (err instanceof Error && err.name === 'TimeoutError') {
					if (last) throw new LlmUnavailableError('timeout', 'The LLM call timed out');
					continue;
				}
				if (last) {
					throw new LlmUnavailableError('error', err instanceof Error ? err.message.slice(0, 200) : 'Network error');
				}
				continue;
			}
			if (response.ok) return response;
			if (!last && retryable(response.status)) continue;
			// the body says why (bad key, quota, unsupported schema); short, never the request
			const detail = await response.text().catch(() => '');
			throw new LlmUnavailableError('error', `Gemini ${response.status}: ${detail.slice(0, 200)}`);
		}
	}
}

/** D-57: Gemini from its key and model (the model defaults to the free-tier Flash-Lite). */
export const geminiProvider = (apiKey: string, model?: string): GeminiLlmProvider =>
	new GeminiLlmProvider(apiKey, model || defaultGeminiModel);
