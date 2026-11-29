/**
 * Why a recording gave no text (D-56). The visitor is asked to type instead; the reason is logged. Only `disabled`
 * is expected in normal operation (no API key).
 * - disabled: no provider configured;
 * - timeout: no answer in time;
 * - error: any other API or network failure (auth, rate limit, unsupported audio, 5xx…).
 */
export type SpeechFailure = 'disabled' | 'timeout' | 'error';

export class SpeechUnavailableError extends Error {
	constructor(
		public readonly reason: SpeechFailure,
		message: string = reason,
	) {
		super(message);
		this.name = 'SpeechUnavailableError';
	}
}

export type SpeechRequest = {
	audio: Buffer;
	/** The recording's type without parameters, e.g. audio/webm. */
	mimeType: string;
	/** ISO-639-1 hint (uz, ko); undefined lets the model detect the language itself. */
	language?: string;
};

export type SpeechResult = {
	/** What was said, trimmed; '' when nothing was. */
	text: string;
	/** The language the model heard, if it says (for the log). */
	language: string | null;
};

/**
 * D-56: the speech-to-text model behind voice questions, as LlmProvider is the LLM (D-54): one implementation per
 * vendor, a disabled one, fakes in specs. `model` is null when disabled.
 */
export abstract class SpeechToTextProvider {
	abstract readonly model: string | null;
	abstract transcribe(request: SpeechRequest): Promise<SpeechResult>;
}

export class DisabledSpeechProvider extends SpeechToTextProvider {
	readonly model = null;

	transcribe(): Promise<SpeechResult> {
		return Promise.reject(new SpeechUnavailableError('disabled', 'No speech provider configured (ELEVENLABS_API_KEY)'));
	}
}

export type TextToSpeechRequest = {
	text: string;
	/** ISO-639-1 (uz, ko, en); undefined lets the model read the language from the text. */
	language?: string;
};

/**
 * D-56: the voice that reads answers aloud. `stream` yields MP3 bytes as they are generated, so playback starts
 * before the whole answer is synthesized; it throws SpeechUnavailableError before the first chunk when the API
 * refuses. `model` is null when disabled.
 */
export abstract class TextToSpeechProvider {
	abstract readonly model: string | null;
	abstract stream(request: TextToSpeechRequest): AsyncIterable<Uint8Array>;
}

export class DisabledTextToSpeechProvider extends TextToSpeechProvider {
	readonly model = null;

	// eslint-disable-next-line require-yield, @typescript-eslint/require-await -- it only refuses
	async *stream(): AsyncIterable<Uint8Array> {
		throw new SpeechUnavailableError('disabled', 'No text-to-speech provider configured (ELEVENLABS_API_KEY)');
	}
}
