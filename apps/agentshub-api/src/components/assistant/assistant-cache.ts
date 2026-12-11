import { assistantCacheSize, assistantCacheTtlMs } from '../../libs/config';
import { AssistantLocale } from '../../libs/enums/assistant.enum';
import { normalizeQuery } from '../embedding/embedding-text';
import { ASSISTANT_PROMPT_VERSION } from './assistant-prompt';
import { historyKey, type AssistantHistoryEntry } from './assistant-history';
import type { AssistantViewerKind } from './assistant-knowledge';
import type { AssistantReply } from './assistant-output';

/**
 * D-54: recent model answers by question, so a repeated question (visitors often try the same examples) costs no LLM
 * call and no allowance. The key holds the prompt version (a new prompt never serves an old answer) and the site
 * language. In memory per instance: losing it on a restart only costs a few calls. Only model answers are kept, never
 * search-only fallbacks, so a passing outage is not remembered.
 */
export class AssistantCache {
	private readonly entries = new Map<string, { reply: AssistantReply; expiresAt: number }>();

	constructor(
		private readonly ttlMs = assistantCacheTtlMs,
		private readonly maxSize = assistantCacheSize,
	) {}

	/**
	 * A follow-up is a different question: the conversation before it is part of the key (D-71: every earlier turn,
	 * questions and answers); so is who asks (D-60). A first question has no history, so the common examples still hit.
	 */
	public static key(
		question: string,
		locale: AssistantLocale,
		history: AssistantHistoryEntry[] = [],
		viewer: AssistantViewerKind = 'guest',
	): string {
		return `${ASSISTANT_PROMPT_VERSION}|${locale}|${viewer}|${normalizeQuery(question)}|${historyKey(history)}`;
	}

	public get(key: string, now = Date.now()): AssistantReply | null {
		const entry = this.entries.get(key);
		if (!entry) return null;
		if (entry.expiresAt <= now) {
			this.entries.delete(key);
			return null;
		}
		// least recently used goes first
		this.entries.delete(key);
		this.entries.set(key, entry);
		return entry.reply;
	}

	public set(key: string, reply: AssistantReply, now = Date.now()): void {
		this.entries.delete(key);
		this.entries.set(key, { reply, expiresAt: now + this.ttlMs });
		while (this.entries.size > this.maxSize) this.entries.delete(this.entries.keys().next().value as string);
	}
}
