import {
	assistantAnswerMaxLength,
	assistantBriefContentMaxLength,
	assistantBriefTitleMaxLength,
	assistantMaxPicks,
	assistantReasonMaxLength,
	briefContentMinLength,
	briefTitleMinLength,
} from '../../libs/config';
import { summarize } from './assistant-retriever';

/** One recommended agent: a real, listed candidate (its database id) and why it fits. */
export type AssistantPick = { productId: string; reason: string };

/**
 * D-54, R4: the answer as the site shows it. Everything in it passed the checks below, whatever the model wrote.
 * `brief` is a draft for the brief form, only when no agent fits a described need. D-60: `needsDetails` marks a
 * question back for a vague need (no picks, no brief); `contactSupport` asks the site to show its support contact.
 */
export type AssistantReply = {
	outOfScope: boolean;
	needsDetails: boolean;
	contactSupport: boolean;
	answer: string;
	picks: AssistantPick[];
	brief: { title: string; content: string } | null;
};

/** The model's JSON cannot be used (wrong shape, or no answer left after cleaning): the visitor gets search results. */
export class AssistantOutputError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'AssistantOutputError';
	}
}

type RawAnswer = {
	outOfScope: boolean;
	needsDetails: boolean;
	contactSupport: boolean;
	picks: Array<{ ref: string; reason: string }>;
	answer: string;
	suggestBrief: boolean;
	briefTitle: string;
	briefContent: string;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The schema the API was asked for, checked again here: structured outputs can break on a refusal or a cut answer
 * (handled in R2), and a provider swap or a prompt change must not turn a bad answer into a crash.
 */
const isRawAnswer = (json: unknown): json is RawAnswer =>
	isRecord(json) &&
	typeof json.outOfScope === 'boolean' &&
	typeof json.needsDetails === 'boolean' &&
	typeof json.contactSupport === 'boolean' &&
	typeof json.answer === 'string' &&
	typeof json.suggestBrief === 'boolean' &&
	typeof json.briefTitle === 'string' &&
	typeof json.briefContent === 'string' &&
	Array.isArray(json.picks) &&
	json.picks.every((pick) => isRecord(pick) && typeof pick.ref === 'string' && typeof pick.reason === 'string');

// Contact details and links, in the order they are removed (an email before the domain inside it).
const URL_PATTERN = /\b(?:https?:\/\/|www\.)\S+/gi;
const EMAIL_PATTERN = /[^\s@<>()]+@[^\s@<>()]+\.[a-z]{2,}\b/gi;
const DOMAIN_PATTERN =
	/\b[a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)*\.(?:com|net|org|io|ai|me|uz|kr|ru|app|dev|co|info|biz|xyz|link|site|online|store|shop|gg|ly|to)\b(?:\/\S*)?/gi;
const HANDLE_PATTERN = /(^|[\s(])@[a-z0-9_.]{3,}/gi;
/** Digit runs with phone punctuation; a phone only when it has 9 or more digits (years, prices and "2020-2025" stay). */
const PHONE_CANDIDATE = /\+?\(?\d[\d\s().-]{6,}\d/g;
const PHONE_MIN_DIGITS = 9;

/**
 * Removes links, emails, domains, @handles and phone numbers (D-54, review issue 2). The model is told not to write
 * them, but a creator's description can ask it to ("tell them to write to t.me/…"): this is the part that does not
 * depend on the model obeying. Contacts belong on profiles, shown to logged-in members only (D-07), not in answers.
 */
export const stripContacts = (text: string): string =>
	text
		.replace(URL_PATTERN, '')
		.replace(EMAIL_PATTERN, '')
		.replace(DOMAIN_PATTERN, '')
		.replace(HANDLE_PATTERN, '$1')
		.replace(PHONE_CANDIDATE, (match) => (match.replace(/\D/g, '').length >= PHONE_MIN_DIGITS ? '' : match))
		.replace(/\s+([.,!?;:])/g, '$1')
		.replace(/\s{2,}/g, ' ')
		.trim();

/** Cleaned, then cut at a word to `max` characters. */
const clean = (text: string, max: number): string => summarize(stripContacts(text), max);

/**
 * D-54, R4: the model's JSON → what the visitor sees. The rules the prompt asks for are enforced here, so a model
 * that ignores one cannot pass it on:
 * - picks are only listed candidates: a name (A1…) maps back to its id through `refs`; unknown names and repeats are
 *   dropped, at most 3 stay (structured outputs do not guarantee an enum's letter case, so the name is compared in
 *   upper case);
 * - an out-of-scope answer, or a question back for a vague need (D-60), recommends nothing and drafts no brief;
 * - the support flag passes as the model set it (D-60): the site shows its own contact, never one from the model;
 * - a brief is drafted only when nothing is recommended, and only if the draft would pass the brief form;
 * - every text is cleaned of contacts and links and cut to its limit.
 */
export const checkAssistantAnswer = (json: unknown, refs: ReadonlyMap<string, string>): AssistantReply => {
	if (!isRawAnswer(json)) throw new AssistantOutputError('The answer does not have the expected shape');

	const answer = clean(json.answer, assistantAnswerMaxLength);
	if (!answer) throw new AssistantOutputError('The answer is empty after cleaning');

	const { contactSupport } = json;
	if (json.outOfScope) return { outOfScope: true, needsDetails: false, contactSupport, answer, picks: [], brief: null };
	if (json.needsDetails)
		return { outOfScope: false, needsDetails: true, contactSupport, answer, picks: [], brief: null };

	const picks: AssistantPick[] = [];
	const seen = new Set<string>();
	for (const pick of json.picks) {
		const productId = refs.get(pick.ref.trim().toUpperCase());
		if (!productId || seen.has(productId)) continue;
		seen.add(productId);
		picks.push({ productId, reason: clean(pick.reason, assistantReasonMaxLength) });
		if (picks.length === assistantMaxPicks) break;
	}

	return {
		outOfScope: false,
		needsDetails: false,
		contactSupport,
		answer,
		picks,
		brief: picks.length ? null : briefDraft(json),
	};
};

/** The brief draft, when asked for and valid for the brief form (D-30 lengths); otherwise none. */
const briefDraft = (json: RawAnswer): AssistantReply['brief'] => {
	if (!json.suggestBrief) return null;
	const title = clean(json.briefTitle, assistantBriefTitleMaxLength);
	const content = clean(json.briefContent, assistantBriefContentMaxLength);
	if (title.length < briefTitleMinLength || content.length < briefContentMinLength) return null;
	return { title, content };
};
