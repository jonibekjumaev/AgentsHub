import { DisabledSpeechProvider, DisabledTextToSpeechProvider, SpeechUnavailableError } from './speech.provider';
import {
	ElevenLabsSpeechProvider,
	elevenLabsSpeechUrl,
	ElevenLabsTextToSpeechProvider,
	elevenLabsTtsUrl,
	FetchFn,
	speechProviderFromEnv,
	ttsProviderFromEnv,
} from './elevenlabs.provider';

const audio = Buffer.from('fake-opus-bytes');

/** A fetch that records the request and answers with `response` (or throws `error`). */
const fakeFetch = (response?: Response, error?: Error) => {
	const calls: { url: string; init: RequestInit }[] = [];
	const fn: FetchFn = (url, init) => {
		calls.push({ url, init });
		return error ? Promise.reject(error) : Promise.resolve(response!);
	};
	return { fn, calls };
};

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('ElevenLabsSpeechProvider (D-56)', () => {
	it('posts the recording as multipart with the key, the model and the language hint', async () => {
		const { fn, calls } = fakeFetch(json({ text: '  telegram bot kerak  ', language_code: 'uzb' }));
		const provider = new ElevenLabsSpeechProvider('key-1', 'scribe_v3', fn);

		const result = await provider.transcribe({ audio, mimeType: 'audio/webm', language: 'uz' });

		expect(result).toEqual({ text: 'telegram bot kerak', language: 'uzb' });
		expect(calls).toHaveLength(1);
		expect(calls[0].url).toBe(elevenLabsSpeechUrl);
		expect(calls[0].init.method).toBe('POST');
		expect(calls[0].init.headers).toEqual({ 'xi-api-key': 'key-1' });
		const form = calls[0].init.body as FormData;
		expect(form.get('model_id')).toBe('scribe_v3');
		expect(form.get('language_code')).toBe('uz');
		expect(form.get('tag_audio_events')).toBe('false');
		const file = form.get('file') as Blob;
		expect(file.type).toBe('audio/webm');
		expect(Buffer.from(await file.arrayBuffer()).equals(audio)).toBe(true);
	});

	it('sends no language hint when none is given (the model detects it)', async () => {
		const { fn, calls } = fakeFetch(json({ text: 'hello' }));
		await new ElevenLabsSpeechProvider('k', 'scribe_v3', fn).transcribe({ audio, mimeType: 'audio/mp4' });
		expect((calls[0].init.body as FormData).has('language_code')).toBe(false);
	});

	it('reads a missing or non-string text as nothing heard', async () => {
		const { fn } = fakeFetch(json({ words: [] }));
		const result = await new ElevenLabsSpeechProvider('k', 'm', fn).transcribe({ audio, mimeType: 'audio/ogg' });
		expect(result).toEqual({ text: '', language: null });
	});

	it('turns an error status into "error" with the status and a short body', async () => {
		const { fn } = fakeFetch(json({ detail: 'invalid_api_key' }, 401));
		const error = await new ElevenLabsSpeechProvider('bad', 'm', fn)
			.transcribe({ audio, mimeType: 'audio/webm' })
			.catch((err: unknown) => err);
		expect(error).toBeInstanceOf(SpeechUnavailableError);
		expect(error).toMatchObject({ reason: 'error' });
		expect((error as Error).message).toContain('ElevenLabs 401');
	});

	it('turns the abort of the timeout signal into "timeout"', async () => {
		const timeout = Object.assign(new Error('The operation timed out'), { name: 'TimeoutError' });
		const { fn } = fakeFetch(undefined, timeout);
		await expect(
			new ElevenLabsSpeechProvider('k', 'm', fn).transcribe({ audio, mimeType: 'audio/webm' }),
		).rejects.toMatchObject({ reason: 'timeout' });
	});

	it('turns a network failure or a body that is not JSON into "error"', async () => {
		const down = fakeFetch(undefined, new TypeError('fetch failed'));
		await expect(
			new ElevenLabsSpeechProvider('k', 'm', down.fn).transcribe({ audio, mimeType: 'audio/webm' }),
		).rejects.toMatchObject({ reason: 'error' });

		const garbled = fakeFetch(new Response('<html>', { status: 200 }));
		await expect(
			new ElevenLabsSpeechProvider('k', 'm', garbled.fn).transcribe({ audio, mimeType: 'audio/webm' }),
		).rejects.toMatchObject({ reason: 'error' });
	});
});

describe('speechProviderFromEnv (D-56)', () => {
	beforeEach(() => jest.spyOn(console, 'log').mockImplementation(() => undefined));
	afterEach(() => jest.restoreAllMocks());

	it('is disabled without ELEVENLABS_API_KEY, and the disabled provider refuses with "disabled"', async () => {
		const provider = speechProviderFromEnv({ ELEVENLABS_API_KEY: '  ' });
		expect(provider).toBeInstanceOf(DisabledSpeechProvider);
		expect(provider.model).toBeNull();
		await expect(provider.transcribe({ audio, mimeType: 'audio/webm' })).rejects.toMatchObject({ reason: 'disabled' });
	});

	it('uses Scribe v3 by default and SPEECH_MODEL when set', () => {
		expect(speechProviderFromEnv({ ELEVENLABS_API_KEY: 'k' }).model).toBe('scribe_v3');
		expect(speechProviderFromEnv({ ELEVENLABS_API_KEY: 'k', SPEECH_MODEL: 'scribe_v2' }).model).toBe('scribe_v2');
	});
});

const collect = async (audio: AsyncIterable<Uint8Array>) => {
	const parts: Uint8Array[] = [];
	for await (const part of audio) parts.push(part);
	return parts.map((part) => Buffer.from(part).toString());
};

describe('ElevenLabsTextToSpeechProvider (D-56)', () => {
	it('posts the text with the model and language to the voice, and passes the MP3 on chunk by chunk', async () => {
		const body = new ReadableStream<Uint8Array>({
			start(controller) {
				controller.enqueue(new TextEncoder().encode('ID3'));
				controller.enqueue(new TextEncoder().encode('frame'));
				controller.close();
			},
		});
		const { fn, calls } = fakeFetch(new Response(body, { status: 200, headers: { 'Content-Type': 'audio/mpeg' } }));
		const provider = new ElevenLabsTextToSpeechProvider('key-1', 'eleven_v4', 'voice-9', fn);

		expect(await collect(provider.stream({ text: 'Salom!', language: 'uz' }))).toEqual(['ID3', 'frame']);
		expect(calls[0].url).toBe(elevenLabsTtsUrl('voice-9'));
		expect(calls[0].url).toBe('https://api.elevenlabs.io/v1/text-to-speech/voice-9/stream?output_format=mp3_44100_128');
		expect(calls[0].init.headers).toMatchObject({ 'xi-api-key': 'key-1', 'Content-Type': 'application/json' });
		expect(JSON.parse(calls[0].init.body as string)).toEqual({
			text: 'Salom!',
			model_id: 'eleven_v4',
			language_code: 'uz',
		});
	});

	it('sends no language code when none is known', async () => {
		const { fn, calls } = fakeFetch(new Response(new Uint8Array([1]), { status: 200 }));
		await collect(new ElevenLabsTextToSpeechProvider('k', 'eleven_v4', 'v', fn).stream({ text: 'Hi' }));
		expect(JSON.parse(calls[0].init.body as string)).not.toHaveProperty('language_code');
	});

	it('refuses before the first chunk on an error status or a network failure', async () => {
		const refused = fakeFetch(json({ detail: 'voice_not_found' }, 404));
		await expect(
			collect(new ElevenLabsTextToSpeechProvider('k', 'm', 'v', refused.fn).stream({ text: 'Hi' })),
		).rejects.toMatchObject({ reason: 'error' });

		const down = fakeFetch(undefined, new TypeError('fetch failed'));
		await expect(
			collect(new ElevenLabsTextToSpeechProvider('k', 'm', 'v', down.fn).stream({ text: 'Hi' })),
		).rejects.toBeInstanceOf(SpeechUnavailableError);
	});

	it('times out a generation that does not start', async () => {
		const hanging: FetchFn = (_url, init) =>
			new Promise((_resolve, reject) => init.signal?.addEventListener('abort', () => reject(new Error('aborted'))));
		await expect(
			collect(new ElevenLabsTextToSpeechProvider('k', 'm', 'v', hanging, 10).stream({ text: 'Hi' })),
		).rejects.toMatchObject({ reason: 'timeout' });
	});

	it('is disabled without a key; the model and voice can be changed', async () => {
		const off = ttsProviderFromEnv({});
		expect(off).toBeInstanceOf(DisabledTextToSpeechProvider);
		await expect(collect(off.stream({ text: 'Hi' }))).rejects.toMatchObject({ reason: 'disabled' });
		expect(ttsProviderFromEnv({ ELEVENLABS_API_KEY: 'k' }).model).toBe('eleven_v4');
		expect(ttsProviderFromEnv({ ELEVENLABS_API_KEY: 'k', TTS_MODEL: 'eleven_v4_turbo' }).model).toBe('eleven_v4_turbo');
	});
});
