import { registerEnumType } from '@nestjs/graphql';

/** D-54: what kind of answer the assistant gave. */
export enum AssistantStatus {
	/** The model answered; picks carry its reasons. */
	ANSWERED = 'ANSWERED',
	/** No model answer (no key, an error, the site's daily cap): picks are the best search matches, without reasons. */
	SEARCH_ONLY = 'SEARCH_ONLY',
	/** The visitor's questions for today are used up (a guest: log in to continue). */
	LIMIT_REACHED = 'LIMIT_REACHED',
}

registerEnumType(AssistantStatus, { name: 'AssistantStatus' });

/** The site's language, a hint for short questions whose own language is unclear (review issue 4). */
export enum AssistantLocale {
	EN = 'en',
	UZ = 'uz',
	KO = 'ko',
}

registerEnumType(AssistantLocale, { name: 'AssistantLocale' });

/** D-56: what became of a spoken question. Only HEARD carries an answer. */
export enum VoiceStatus {
	/** The words were understood and asked; `answer` is the assistant's answer to them. */
	HEARD = 'HEARD',
	/** No words in the recording (silence, noise): the client asks to try again. */
	EMPTY = 'EMPTY',
	/** The visitor's recordings for today are used up (a guest: log in for more); typing still works. */
	LIMIT_REACHED = 'LIMIT_REACHED',
	/** Voice is off (no key), the site's daily cap is reached or the transcription failed: the client asks to type. */
	UNAVAILABLE = 'UNAVAILABLE',
}

registerEnumType(VoiceStatus, { name: 'VoiceStatus' });

/** D-58: what came of a request for a draft. Only DRAFTED carries one. */
export enum AiWritingStatus {
	/** A draft for the form, already checked (lengths, category, no contacts). */
	DRAFTED = 'DRAFTED',
	/** The text does not describe a need for an agent (or an agent): the client asks for more detail. */
	UNCLEAR = 'UNCLEAR',
	/** The member's drafts for today are used up. */
	LIMIT_REACHED = 'LIMIT_REACHED',
	/** No LLM key, the site's daily cap, or the model failed: the member writes the form themselves. */
	UNAVAILABLE = 'UNAVAILABLE',
}

registerEnumType(AiWritingStatus, { name: 'AiWritingStatus' });
