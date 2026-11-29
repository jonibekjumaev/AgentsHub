import {
	defaultSpeechModel,
	defaultTtsModel,
	defaultTtsVoiceId,
	speechTimeoutMs,
	ttsOutputFormat,
	ttsTimeoutMs,
} from '../../libs/config';
import {
	DisabledSpeechProvider,
	DisabledTextToSpeechProvider,
	SpeechRequest,
	SpeechResult,
	SpeechToTextProvider,
	SpeechUnavailableError,
	TextToSpeechProvider,
	TextToSpeechRequest,
} from './speech.provider';

export const elevenLabsSpeechUrl = 'https://api.elevenlabs.io/v1/speech-to-text';

/** The fetch this provider calls; the global one in the app, a fake in specs. */
export type FetchFn = (url: string, init: RequestInit) => Promise<Response>;

/** The part of the API's answer we read (it also has words with timings, which we do not need). */
type ElevenLabsTranscript = { text?: unknown; language_code?: unknown };

/**
 * D-56: ElevenLabs Scribe over plain HTTP (no SDK: one multipart POST). The recording goes in memory as it came,
 * nothing is written to disk. The API keeps request logs unless zero retention is on, which only enterprise accounts
 * have, so the recording is held by ElevenLabs under its own retention terms.
 */
export class ElevenLabsSpeechProvider extends SpeechToTextProvider {
	constructor(
		private readonly apiKey: string,
		readonly model: string,
		private readonly fetchFn: FetchFn = (url, init) => fetch(url, init),
		private readonly timeoutMs = speechTimeoutMs,
	) {
		super();
	}

	async transcribe(request: SpeechRequest): Promise<SpeechResult> {
		const form = new FormData();
		form.append('model_id', this.model);
		form.append('file', new Blob([new Uint8Array(request.audio)], { type: request.mimeType }), 'question');
		if (request.language) form.append('language_code', request.language);
		// laughter, music and the like as "(laughter)" in the text: noise in a question
		form.append('tag_audio_events', 'false');

		let response: Response;
		try {
			response = await this.fetchFn(elevenLabsSpeechUrl, {
				method: 'POST',
				headers: { 'xi-api-key': this.apiKey },
				body: form,
				signal: AbortSignal.timeout(this.timeoutMs),
			});
		} catch (err) {
			if (err instanceof Error && err.name === 'TimeoutError') {
				throw new SpeechUnavailableError('timeout', 'The transcription timed out');
			}
			throw new SpeechUnavailableError('error', err instanceof Error ? err.message.slice(0, 200) : 'Network error');
		}

		if (!response.ok) {
			// the body says why (bad key, quota, unreadable audio); kept short for the log, never the audio
			const detail = await response.text().catch(() => '');
			throw new SpeechUnavailableError('error', `ElevenLabs ${response.status}: ${detail.slice(0, 200)}`);
		}

		let body: ElevenLabsTranscript;
		try {
			body = (await response.json()) as ElevenLabsTranscript;
		} catch {
			throw new SpeechUnavailableError('error', 'The transcription is not JSON');
		}
		return {
			text: typeof body.text === 'string' ? body.text.trim() : '',
			language: typeof body.language_code === 'string' ? body.language_code : null,
		};
	}
}

/**
 * D-56: the provider from the environment. ELEVENLABS_API_KEY turns voice questions on; SPEECH_MODEL changes the
 * model. Without a key the microphone button is not shown and typing works as before.
 */
export const speechProviderFromEnv = (env: NodeJS.ProcessEnv = process.env): SpeechToTextProvider => {
	const apiKey = env.ELEVENLABS_API_KEY?.trim();
	if (!apiKey) {
		console.log('ELEVENLABS_API_KEY is not set: voice questions are off');
		return new DisabledSpeechProvider();
	}
	return new ElevenLabsSpeechProvider(apiKey, env.SPEECH_MODEL?.trim() || defaultSpeechModel);
};

export const elevenLabsTtsUrl = (voiceId: string): string =>
	`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}/stream?output_format=${ttsOutputFormat}`;

/**
 * D-56: ElevenLabs text to speech, streamed. The MP3 chunks are passed on as they arrive, so the visitor hears the
 * start of the answer while the rest is generated. A refusal (bad key, quota, unknown voice) or a timeout before the
 * first chunk throws SpeechUnavailableError; the whole generation is cut at `timeoutMs`.
 */
export class ElevenLabsTextToSpeechProvider extends TextToSpeechProvider {
	constructor(
		private readonly apiKey: string,
		readonly model: string,
		private readonly voiceId: string,
		private readonly fetchFn: FetchFn = (url, init) => fetch(url, init),
		private readonly timeoutMs = ttsTimeoutMs,
	) {
		super();
	}

	async *stream(request: TextToSpeechRequest): AsyncIterable<Uint8Array> {
		const abort = new AbortController();
		const timer = setTimeout(() => abort.abort(), this.timeoutMs);
		try {
			let response: Response;
			try {
				response = await this.fetchFn(elevenLabsTtsUrl(this.voiceId), {
					method: 'POST',
					headers: { 'xi-api-key': this.apiKey, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
					body: JSON.stringify({
						text: request.text,
						model_id: this.model,
						...(request.language && { language_code: request.language }),
					}),
					signal: abort.signal,
				});
			} catch (err) {
				if (abort.signal.aborted) throw new SpeechUnavailableError('timeout', 'The speech generation timed out');
				throw new SpeechUnavailableError('error', err instanceof Error ? err.message.slice(0, 200) : 'Network error');
			}
			if (!response.ok || !response.body) {
				const detail = await response.text().catch(() => '');
				throw new SpeechUnavailableError('error', `ElevenLabs TTS ${response.status}: ${detail.slice(0, 200)}`);
			}
			const reader = response.body.getReader();
			for (;;) {
				const { done, value } = await reader.read();
				if (done) return;
				if (value?.length) yield value;
			}
		} finally {
			clearTimeout(timer);
			// stops the download when the visitor leaves mid-answer (the generator is returned early)
			abort.abort();
		}
	}
}

/**
 * D-56: the voice from the environment: the same ELEVENLABS_API_KEY as speech to text; TTS_MODEL and
 * ELEVENLABS_VOICE_ID are optional. Without a key answers are text only.
 */
export const ttsProviderFromEnv = (env: NodeJS.ProcessEnv = process.env): TextToSpeechProvider => {
	const apiKey = env.ELEVENLABS_API_KEY?.trim();
	if (!apiKey) return new DisabledTextToSpeechProvider();
	return new ElevenLabsTextToSpeechProvider(
		apiKey,
		env.TTS_MODEL?.trim() || defaultTtsModel,
		env.ELEVENLABS_VOICE_ID?.trim() || defaultTtsVoiceId,
	);
};
