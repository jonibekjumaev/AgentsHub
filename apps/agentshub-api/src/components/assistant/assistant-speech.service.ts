import { HttpException, HttpStatus, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { speechLinkTtlMs, ttsCacheEntries, ttsDailyCharCap } from '../../libs/config';
import { AssistantAnswer } from '../../libs/dto/assistant/assistant';
import { AssistantLocale, AssistantStatus } from '../../libs/enums/assistant.enum';
import { readSpeechToken, signSpeechToken } from '../../libs/speech-link';
import { AssistantUsageService } from './assistant-usage.service';
import { SpeechUnavailableError, TextToSpeechProvider } from './speech.provider';

/** The site-wide counter of spoken characters. */
const TTS_SITE_KEY = 'tts:site';
/** Where the client plays a spoken answer from (relative to the API's origin). */
export const speechPath = '/assistant/speech';

type Line = 'searchOnly' | 'limitGuest' | 'limitMember' | 'notHeard';

/**
 * Fixed lines for answers that carry no model text, in the site's language. Few and short, so after the first time
 * each comes from the cache and costs nothing.
 */
const LINES: Record<AssistantLocale, Record<Line, string>> = {
	[AssistantLocale.EN]: {
		searchOnly: 'Here are the closest matches I found.',
		limitGuest: "You've used today's free questions. Log in to keep talking.",
		limitMember: "You've used today's questions. Come back tomorrow.",
		notHeard: "Sorry, I didn't catch that. Could you say it again?",
	},
	[AssistantLocale.UZ]: {
		searchOnly: 'Mana, sizga eng mos kelgan agentlar.',
		limitGuest: 'Bugungi bepul savollar tugadi. Davom etish uchun tizimga kiring.',
		limitMember: 'Bugungi savollar tugadi. Ertaga yana keling.',
		notHeard: 'Kechirasiz, eshitmay qoldim. Yana bir bor ayta olasizmi?',
	},
	[AssistantLocale.KO]: {
		searchOnly: '가장 잘 맞는 에이전트를 찾아봤어요.',
		limitGuest: '오늘 무료 질문을 모두 사용했어요. 계속하려면 로그인해 주세요.',
		limitMember: '오늘 질문을 모두 사용했어요. 내일 다시 와 주세요.',
		notHeard: '죄송해요, 잘 못 들었어요. 다시 말씀해 주시겠어요?',
	},
};

const LINE_LANGUAGE: Record<AssistantLocale, string> = {
	[AssistantLocale.EN]: 'en',
	[AssistantLocale.UZ]: 'uz',
	[AssistantLocale.KO]: 'ko',
};

/** Speech to text names languages in ISO-639-3 (uzb); text to speech wants ISO-639-1 (uz). */
const ISO_639_1: Record<string, string> = { eng: 'en', uzb: 'uz', kor: 'ko', rus: 'ru' };
export const speechLanguage = (heard: string | null | undefined): string | undefined => {
	if (!heard) return undefined;
	const code = heard.toLowerCase();
	return code.length === 2 ? code : ISO_639_1[code];
};

export type SpokenText = { text: string; language: string | undefined };

/** What is said for an answer: the model's text in the question's language, else the fitting fixed line. */
export const spokenAnswer = (
	answer: AssistantAnswer,
	locale: AssistantLocale,
	heardLanguage: string | null,
): SpokenText => {
	if (answer.status === AssistantStatus.ANSWERED && answer.answer.trim()) {
		return { text: answer.answer.trim(), language: speechLanguage(heardLanguage) };
	}
	const line: Line =
		answer.status === AssistantStatus.LIMIT_REACHED
			? answer.loginRequired
				? 'limitGuest'
				: 'limitMember'
			: 'searchOnly';
	return { text: LINES[locale][line], language: LINE_LANGUAGE[locale] };
};

/** What is said when a recording had no words. */
export const notHeardLine = (locale: AssistantLocale): SpokenText => ({
	text: LINES[locale].notHeard,
	language: LINE_LANGUAGE[locale],
});

/** A kept answer as the same kind of stream as a fresh one. */
// eslint-disable-next-line @typescript-eslint/require-await -- nothing to wait for: the bytes are in memory
async function* replay(audio: Buffer): AsyncIterable<Uint8Array> {
	yield audio;
}

const cacheKey = (model: string, text: string, language: string | undefined) => `${model}|${language ?? ''}|${text}`;

/**
 * D-56: answers read aloud. A voice answer carries a signed link (`speechUrl`); the browser's <audio> opens it and
 * hears the MP3 while it is generated. The link holds the text itself, signed with the API secret, so the endpoint
 * only ever voices the server's own answers.
 *
 * Cost control: the site speaks at most `ttsDailyCharCap` characters a day, counted when a link is played (a link is
 * not issued once the day's characters are gone: the answer stays text). Spoken texts are kept in memory (LRU), so a
 * fixed line or a replay is not paid for twice.
 */
@Injectable()
export class AssistantSpeechService {
	private readonly cache = new Map<string, Buffer>();
	private readonly secret = process.env.SECRET_TOKEN ?? '';

	constructor(
		private readonly tts: TextToSpeechProvider,
		private readonly usage: AssistantUsageService,
	) {}

	public get enabled(): boolean {
		return this.tts.model !== null && this.secret !== '';
	}

	/** A link that plays `spoken`, or null: voice off, nothing to say, or today's characters are used up. */
	public async linkFor(spoken: SpokenText, now: number = Date.now()): Promise<string | null> {
		if (!this.enabled || !spoken.text) return null;
		const cached = this.cache.has(cacheKey(this.tts.model!, spoken.text, spoken.language));
		if (!cached && (await this.usage.used(TTS_SITE_KEY)) + spoken.text.length > ttsDailyCharCap) return null;
		const token = signSpeechToken(
			{ text: spoken.text, language: spoken.language ?? null, expiresAt: now + speechLinkTtlMs },
			this.secret,
		);
		return `${speechPath}?t=${token}`;
	}

	/**
	 * The MP3 of a link, as a stream. Errors come before the first byte, so the controller can still answer with a
	 * status: a bad or expired link → 404, voice off or the API failing → 503, the day's characters gone → 429.
	 */
	public async speak(token: string): Promise<AsyncIterable<Uint8Array>> {
		const payload = this.enabled ? readSpeechToken(token, this.secret) : null;
		if (!this.enabled) throw new ServiceUnavailableException('Spoken answers are off');
		if (!payload) throw new NotFoundException('This answer can no longer be played');

		const model = this.tts.model!;
		const language = payload.language ?? undefined;
		const key = cacheKey(model, payload.text, language);
		const cached = this.cache.get(key);
		if (cached) {
			// most recently used last: the oldest entry is the first one dropped
			this.cache.delete(key);
			this.cache.set(key, cached);
			this.log({ chars: payload.text.length, cached: true });
			return replay(cached);
		}

		const budget = await this.usage.consumeAmount(TTS_SITE_KEY, payload.text.length, ttsDailyCharCap);
		if (!budget.allowed) {
			throw new HttpException("Today's spoken answers are used up", HttpStatus.TOO_MANY_REQUESTS);
		}

		const iterator = this.tts.stream({ text: payload.text, language })[Symbol.asyncIterator]();
		let first: IteratorResult<Uint8Array>;
		try {
			first = await iterator.next();
		} catch (err) {
			if (err instanceof SpeechUnavailableError) {
				console.error(`Spoken answer failed: ${err.message}`);
				throw new ServiceUnavailableException('The answer cannot be spoken right now');
			}
			throw err;
		}
		this.log({ chars: payload.text.length, cached: false, model, language: language ?? null });
		return this.keep(key, first, iterator);
	}

	/** Passes the audio on and keeps a copy once it is complete (a stream cut short is not kept). */
	private async *keep(
		key: string,
		first: IteratorResult<Uint8Array>,
		iterator: AsyncIterator<Uint8Array>,
	): AsyncIterable<Uint8Array> {
		const chunks: Uint8Array[] = [];
		try {
			for (let step = first; !step.done; step = await iterator.next()) {
				chunks.push(step.value);
				yield step.value;
			}
		} finally {
			// the visitor left: stop the generation upstream
			await iterator.return?.();
		}
		this.cache.set(key, Buffer.concat(chunks));
		for (const oldest of this.cache.keys()) {
			if (this.cache.size <= ttsCacheEntries) break;
			this.cache.delete(oldest);
		}
	}

	private log(fields: Record<string, unknown>): void {
		console.log(`Speech: ${JSON.stringify(fields)}`);
	}
}
