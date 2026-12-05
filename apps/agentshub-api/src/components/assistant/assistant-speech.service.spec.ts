import { HttpException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ttsDailyCharCap } from '../../libs/config';
import { AssistantAnswer } from '../../libs/dto/assistant/assistant';
import { AssistantLocale, AssistantStatus } from '../../libs/enums/assistant.enum';
import { signSpeechToken } from '../../libs/speech-link';
import {
	AssistantSpeechService,
	notHeardLine,
	speechLanguage,
	speechPath,
	spokenAnswer,
} from './assistant-speech.service';
import type { AssistantUsageService } from './assistant-usage.service';
import { SpeechUnavailableError, TextToSpeechProvider, TextToSpeechRequest } from './speech.provider';

const SECRET = 'speech-spec-secret';

class FakeTts extends TextToSpeechProvider {
	readonly requests: TextToSpeechRequest[] = [];
	constructor(
		readonly model: string | null,
		private readonly chunks: Uint8Array[] | Error = [Buffer.from('ID3'), Buffer.from('mp3')],
	) {
		super();
	}
	async *stream(request: TextToSpeechRequest): AsyncIterable<Uint8Array> {
		this.requests.push(request);
		if (this.chunks instanceof Error) throw this.chunks;
		for (const chunk of this.chunks) yield await Promise.resolve(chunk);
	}
}

const collect = async (audio: AsyncIterable<Uint8Array>) => {
	const parts: Uint8Array[] = [];
	for await (const part of audio) parts.push(part);
	return Buffer.concat(parts).toString();
};

const setup = (tts: FakeTts = new FakeTts('eleven_v4'), usedToday = 0) => {
	const usage = {
		used: jest.fn(() => Promise.resolve(usedToday)),
		consumeAmount: jest.fn((_key: string, amount: number, limit: number) =>
			Promise.resolve(
				usedToday + amount <= limit ? { allowed: true, used: usedToday + amount } : { allowed: false, used: limit },
			),
		),
	};
	const service = new AssistantSpeechService(tts, usage as unknown as AssistantUsageService);
	return { service, usage, tts };
};

const tokenOf = (link: string | null) => decodeURIComponent(new URL(link!, 'http://api').searchParams.get('t')!);

describe('AssistantSpeechService (D-56)', () => {
	const previousSecret = process.env.SECRET_TOKEN;
	beforeAll(() => (process.env.SECRET_TOKEN = SECRET));
	afterAll(() => (process.env.SECRET_TOKEN = previousSecret));
	beforeEach(() => {
		jest.spyOn(console, 'log').mockImplementation(() => undefined);
		jest.spyOn(console, 'error').mockImplementation(() => undefined);
	});
	afterEach(() => jest.restoreAllMocks());

	it('issues a link to the speech endpoint for the text, and plays it as a stream', async () => {
		const { service, usage, tts } = setup();
		const link = await service.linkFor({ text: 'Try these two.', language: 'en' });
		expect(link!.startsWith(`${speechPath}?t=`)).toBe(true);

		expect(await collect(await service.speak(tokenOf(link)))).toBe('ID3mp3');
		expect(tts.requests).toEqual([{ text: 'Try these two.', language: 'en' }]);
		expect(usage.consumeAmount).toHaveBeenCalledWith('tts:site', 'Try these two.'.length, ttsDailyCharCap);
	});

	it('plays the same text again from memory, without paying for it', async () => {
		const { service, usage, tts } = setup();
		const link = await service.linkFor({ text: 'Hello again.', language: undefined });
		await collect(await service.speak(tokenOf(link)));
		expect(await collect(await service.speak(tokenOf(link)))).toBe('ID3mp3');
		expect(tts.requests).toHaveLength(1);
		expect(usage.consumeAmount).toHaveBeenCalledTimes(1);
	});

	it('does not keep a stream the visitor left half-way', async () => {
		const { service, tts } = setup();
		const token = tokenOf(await service.linkFor({ text: 'Long answer.', language: 'en' }));
		for await (const chunk of await service.speak(token)) {
			expect(chunk).toBeDefined();
			break;
		}
		await collect(await service.speak(token));
		expect(tts.requests).toHaveLength(2);
	});

	it('gives no link when voice is off, there is nothing to say, or the day has no characters left', async () => {
		expect(await setup(new FakeTts(null)).service.linkFor({ text: 'Hi', language: 'en' })).toBeNull();
		expect(await setup().service.linkFor({ text: '', language: 'en' })).toBeNull();
		const spent = setup(new FakeTts('eleven_v4'), ttsDailyCharCap - 5);
		expect(await spent.service.linkFor({ text: 'Six ch', language: 'en' })).toBeNull();
		expect(await spent.service.linkFor({ text: 'Five.', language: 'en' })).not.toBeNull();
	});

	it('refuses a forged or expired link (404) and a link when voice is off (503)', async () => {
		const { service } = setup();
		await expect(service.speak('nonsense')).rejects.toBeInstanceOf(NotFoundException);
		const expired = signSpeechToken({ text: 'Old.', language: null, expiresAt: Date.now() - 1 }, SECRET);
		await expect(service.speak(expired)).rejects.toBeInstanceOf(NotFoundException);
		await expect(setup(new FakeTts(null)).service.speak('nonsense')).rejects.toBeInstanceOf(
			ServiceUnavailableException,
		);
	});

	it("answers 429 once the day's characters are gone, before calling the API", async () => {
		const { service, tts } = setup(new FakeTts('eleven_v4'), ttsDailyCharCap);
		const token = signSpeechToken({ text: 'Too late.', language: null, expiresAt: Date.now() + 60_000 }, SECRET);
		const error = await service.speak(token).catch((err: unknown) => err);
		expect(error).toBeInstanceOf(HttpException);
		expect((error as HttpException).getStatus()).toBe(429);
		expect(tts.requests).toHaveLength(0);
	});

	it('turns an API refusal before the first byte into 503', async () => {
		const { service } = setup(new FakeTts('eleven_v4', new SpeechUnavailableError('error', 'ElevenLabs 401')));
		const token = tokenOf(await service.linkFor({ text: 'Hi.', language: 'en' }));
		await expect(service.speak(token)).rejects.toBeInstanceOf(ServiceUnavailableException);
	});
});

describe('what is said (D-56)', () => {
	const answer = (patch: Partial<AssistantAnswer>): AssistantAnswer => ({
		status: AssistantStatus.ANSWERED,
		answer: 'Ikkita agent mos keladi.',
		outOfScope: false,
		needsDetails: false,
		contactSupport: false,
		picks: [],
		brief: null,
		loginRequired: false,
		remainingToday: 3,
		...patch,
	});

	it("reads the model's answer in the language heard", () => {
		expect(spokenAnswer(answer({}), AssistantLocale.EN, 'uzb')).toEqual({
			text: 'Ikkita agent mos keladi.',
			language: 'uz',
		});
	});

	it('says a fixed line in the site language when there is no model text', () => {
		expect(spokenAnswer(answer({ status: AssistantStatus.SEARCH_ONLY, answer: '' }), AssistantLocale.KO, null)).toEqual(
			{ text: '가장 잘 맞는 에이전트를 찾아봤어요.', language: 'ko' },
		);
		expect(
			spokenAnswer(
				answer({ status: AssistantStatus.LIMIT_REACHED, answer: '', loginRequired: true }),
				AssistantLocale.EN,
				'eng',
			).text,
		).toContain('Log in');
		expect(
			spokenAnswer(answer({ status: AssistantStatus.LIMIT_REACHED, answer: '' }), AssistantLocale.EN, 'eng').text,
		).toContain('tomorrow');
		expect(notHeardLine(AssistantLocale.EN).text).toContain("didn't catch");
	});

	it('maps the heard language to the two-letter code the voice wants', () => {
		expect(speechLanguage('uzb')).toBe('uz');
		expect(speechLanguage('KOR')).toBe('ko');
		expect(speechLanguage('en')).toBe('en');
		expect(speechLanguage('fra')).toBeUndefined();
		expect(speechLanguage(null)).toBeUndefined();
	});
});
