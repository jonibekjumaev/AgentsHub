import { claudeProvider } from './claude.provider';
import { geminiProvider } from './gemini.provider';
import { DisabledLlmProvider, LlmProvider } from './llm.provider';

export type LlmVendor = 'claude' | 'gemini';

/**
 * D-57: which LLM the assistant uses, from the environment, read once at start:
 * - LLM_PROVIDER=claude | gemini picks one (its key must be set);
 * - without LLM_PROVIDER (or with it empty), the first key found: ANTHROPIC_API_KEY, then GEMINI_API_KEY;
 * - no key: the assistant answers with plain search results (D-54).
 * ASSISTANT_MODEL overrides the chosen provider's default model.
 */
export const llmProviderFromEnv = (env: NodeJS.ProcessEnv = process.env): LlmProvider => {
	const keys: Record<LlmVendor, string | undefined> = {
		claude: env.ANTHROPIC_API_KEY?.trim() || undefined,
		gemini: env.GEMINI_API_KEY?.trim() || undefined,
	};
	const model = env.ASSISTANT_MODEL?.trim() || undefined;
	// B25: an empty LLM_PROVIDER= (a line left blank in api.env) means "not set", like a missing line. `??` alone
	// would keep '' and switch the assistant off although a key is there.
	const wanted = env.LLM_PROVIDER?.trim().toLowerCase() || undefined;

	if (wanted && wanted !== 'claude' && wanted !== 'gemini') {
		console.log(`LLM_PROVIDER="${wanted}" is not claude or gemini: the assistant answers with search results only`);
		return new DisabledLlmProvider();
	}
	const vendor: LlmVendor | undefined =
		(wanted as LlmVendor | undefined) ?? (keys.claude ? 'claude' : keys.gemini ? 'gemini' : undefined);
	const apiKey = vendor ? keys[vendor] : undefined;
	if (!vendor || !apiKey) {
		const missing = vendor === 'gemini' ? 'GEMINI_API_KEY' : vendor === 'claude' ? 'ANTHROPIC_API_KEY' : 'an LLM key';
		console.log(`No ${missing}: the assistant answers with search results only`);
		return new DisabledLlmProvider();
	}
	const provider = vendor === 'claude' ? claudeProvider(apiKey, model) : geminiProvider(apiKey, model);
	console.log(`Assistant LLM: ${vendor} (${provider.model})`);
	return provider;
};
