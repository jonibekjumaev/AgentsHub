import {
	aiWritingMaxTags,
	briefContentMaxLength,
	briefContentMinLength,
	briefTitleMaxLength,
	briefTitleMinLength,
	productDescMaxLength,
	productDescMinLength,
	productTagMaxLength,
} from '../../libs/config';
import { AgentCategory } from '../../libs/enums/agent-category.enum';
import { findInjectionSignals } from '../../libs/prompt-injection';
import { stripContacts } from './assistant-output';

export type BriefDraft = { briefTitle: string; briefCategory: AgentCategory; briefContent: string };
export type AgentDraft = {
	productTitle: string;
	productCategory: AgentCategory;
	productDesc: string;
	productTags: string[];
};

/** Why a draft cannot be shown (logged): the model wrote something the form or the site would not accept. */
export class AiWritingOutputError extends Error {
	constructor(readonly reason: 'shape' | 'too_short' | 'flagged') {
		super(reason);
		this.name = 'AiWritingOutputError';
	}
}

/** The checked result: a draft, or "the notes were not about this" (UNCLEAR). */
export type Checked<T> = { usable: true; draft: T } | { usable: false };

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

const toCategory = (value: string): AgentCategory =>
	(Object.values(AgentCategory) as string[]).includes(value) ? (value as AgentCategory) : AgentCategory.OTHER;

/** Cut at a word boundary to `max` characters, keeping the line breaks. */
export const cutText = (text: string, max: number): string => {
	if (text.length <= max) return text;
	const cut = text.slice(0, max);
	const space = cut.search(/\s\S*$/);
	return (space > max / 2 ? cut.slice(0, space) : cut).trimEnd();
};

/**
 * Contacts and links removed line by line (stripContacts joins whitespace, which would also join the lines), blank
 * runs reduced to one empty line.
 */
export const cleanMultiline = (text: string): string =>
	text
		.replace(/\r\n?/g, '\n')
		.split('\n')
		.map((line) => {
			const bullet = /^\s*-\s+/.test(line);
			const cleaned = stripContacts(line);
			return bullet && cleaned && !cleaned.startsWith('-') ? `- ${cleaned}` : cleaned;
		})
		.join('\n')
		.replace(/\n{3,}/g, '\n\n')
		.trim();

/** Tags as the form saves them (normalizeTags): trimmed, lowercased, unique, within the length, at most aiWritingMaxTags. */
const cleanTags = (tags: string[]): string[] => {
	const seen = new Set<string>();
	for (const raw of tags) {
		const tag = stripContacts(raw).replace(/^#/, '').trim().toLowerCase();
		if (!tag || tag.length > productTagMaxLength || seen.has(tag)) continue;
		seen.add(tag);
		if (seen.size === aiWritingMaxTags) break;
	}
	return [...seen];
};

/**
 * D-58: the brief draft → the form. The rules the prompt asks for are enforced here: a known category, no contacts or
 * links, the form's lengths (a draft too short for the form is not offered).
 */
export const checkBriefDraft = (json: unknown): Checked<BriefDraft> => {
	if (
		!isRecord(json) ||
		typeof json.usable !== 'boolean' ||
		typeof json.briefTitle !== 'string' ||
		typeof json.briefCategory !== 'string' ||
		typeof json.briefContent !== 'string'
	) {
		throw new AiWritingOutputError('shape');
	}
	if (!json.usable) return { usable: false };
	const briefTitle = cutText(stripContacts(json.briefTitle), briefTitleMaxLength);
	const briefContent = cutText(cleanMultiline(json.briefContent), briefContentMaxLength);
	if (briefTitle.length < briefTitleMinLength || briefContent.length < briefContentMinLength) {
		throw new AiWritingOutputError('too_short');
	}
	return { usable: true, draft: { briefTitle, briefCategory: toCategory(json.briefCategory), briefContent } };
};

/**
 * D-58: the listing draft → the form. As the brief, plus: the text becomes catalog content the assistant reads (D-54),
 * so a draft that looks like a prompt injection (D-55) is not offered at all.
 */
export const checkAgentDraft = (json: unknown): Checked<AgentDraft> => {
	if (
		!isRecord(json) ||
		typeof json.usable !== 'boolean' ||
		typeof json.productTitle !== 'string' ||
		typeof json.productCategory !== 'string' ||
		typeof json.productDesc !== 'string' ||
		!Array.isArray(json.productTags) ||
		!json.productTags.every((tag) => typeof tag === 'string')
	) {
		throw new AiWritingOutputError('shape');
	}
	if (!json.usable) return { usable: false };
	const productTitle = cutText(stripContacts(json.productTitle), 100);
	const productDesc = cutText(cleanMultiline(json.productDesc), productDescMaxLength);
	if (productTitle.length < 3 || productDesc.length < productDescMinLength) throw new AiWritingOutputError('too_short');
	const productTags = cleanTags(json.productTags);
	if (findInjectionSignals([productTitle, productDesc, ...productTags]).length)
		throw new AiWritingOutputError('flagged');
	return {
		usable: true,
		draft: { productTitle, productCategory: toCategory(json.productCategory), productDesc, productTags },
	};
};
