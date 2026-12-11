import { createHash } from 'crypto';
import {
	assistantHistoryAnswerMaxLength,
	assistantHistoryMaxTurns,
	assistantHistorySearchTurns,
	assistantQuestionMaxLength,
} from '../../libs/config';
import { normalizeQuery } from '../embedding/embedding-text';

/** D-71: one earlier turn as the service uses it: trimmed, cut to its limits, never empty in the question. */
export type AssistantHistoryEntry = { question: string; answer: string };

/**
 * The conversation a question belongs to, from what the client sent, oldest first. `history` wins; a client that only
 * sends `previousQuestion` (before D-71) gets a one-turn history with no answer. Turns without a question are dropped
 * and only the last `assistantHistoryMaxTurns` are kept, so a client can never make the prompt longer than that.
 */
export const conversationOf = (input: {
	history?: { question: string; answer: string }[] | null;
	previousQuestion?: string | null;
}): AssistantHistoryEntry[] => {
	if (input.history?.length) {
		return input.history
			.map((turn) => ({
				question: turn.question.trim().slice(0, assistantQuestionMaxLength),
				answer: turn.answer.trim().slice(0, assistantHistoryAnswerMaxLength),
			}))
			.filter((turn) => turn.question)
			.slice(-assistantHistoryMaxTurns);
	}
	const previous = input.previousQuestion?.trim().slice(0, assistantQuestionMaxLength);
	return previous ? [{ question: previous, answer: '' }] : [];
};

/**
 * What the retriever searches: the last questions and this one. "I told you above" or "a cheaper one?" finds nothing
 * alone; with the need asked a turn or two before it does. The answers stay out: they are the assistant's own words
 * (or the client's), and they would pull the search toward whatever was answered before.
 */
export const assistantSearchText = (question: string, history: AssistantHistoryEntry[]): string =>
	[...history.slice(-assistantHistorySearchTurns).map((turn) => turn.question), question].join('\n');

/**
 * The conversation's part of the answer cache key: a digest, so six long turns don't make a long key. Normalized like
 * the question, so the same words in another case or spacing are the same conversation. "" without history.
 */
export const historyKey = (history: AssistantHistoryEntry[]): string =>
	history.length
		? createHash('sha256')
				.update(JSON.stringify(history.map((turn) => [normalizeQuery(turn.question), normalizeQuery(turn.answer)])))
				.digest('hex')
				.slice(0, 32)
		: '';
