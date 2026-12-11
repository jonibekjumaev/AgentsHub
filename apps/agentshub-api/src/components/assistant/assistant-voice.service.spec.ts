import { Readable } from 'stream';
import { Types } from 'mongoose';
import {
	assistantQuestionMaxLength,
	voiceDailyCallCap,
	voiceGuestDailyLimit,
	voiceMemberDailyLimit,
} from '../../libs/config';
import { AssistantAnswer } from '../../libs/dto/assistant/assistant';
import { AssistantLocale, AssistantStatus, VoiceStatus } from '../../libs/enums/assistant.enum';
import { MemberType } from '../../libs/enums/member.enum';
import { AssistantVoiceService, cutQuestion } from './assistant-voice.service';
import type { AssistantSpeechService, SpokenText } from './assistant-speech.service';
import type { AssistantUsageService } from './assistant-usage.service';
import type { AssistantService, AssistantViewer } from './assistant.service';
import { SpeechRequest, SpeechResult, SpeechToTextProvider, SpeechUnavailableError } from './speech.provider';

const guest: AssistantViewer = { memberId: null, memberType: null, address: '10.0.0.1' };
const member: AssistantViewer = { memberId: new Types.ObjectId(), memberType: MemberType.USER, address: '10.0.0.2' };

const recording = () => ({
	mimetype: 'audio/webm;codecs=opus',
	createReadStream: () => Readable.from([Buffer.from('voice')]),
});

const answer: AssistantAnswer = {
	status: AssistantStatus.ANSWERED,
	answer: 'Try these.',
	outOfScope: false,
	needsDetails: false,
	contactSupport: false,
	picks: [],
	brief: null,
	loginRequired: false,
	remainingToday: 14,
};

class FakeSpeech extends SpeechToTextProvider {
	readonly requests: SpeechRequest[] = [];
	constructor(
		readonly model: string | null,
		private readonly result: SpeechResult | Error = { text: 'telegram bot kerak', language: 'uzb' },
	) {
		super();
	}
	transcribe(request: SpeechRequest): Promise<SpeechResult> {
		this.requests.push(request);
		return this.result instanceof Error ? Promise.reject(this.result) : Promise.resolve(this.result);
	}
}

/** Usage counters in memory, by key: what consume and used see. */
const fakeUsage = (start: Record<string, number> = {}) => {
	const counts: Record<string, number> = { ...start };
	const usage = {
		consume: jest.fn((key: string, limit: number) => {
			const used = counts[key] ?? 0;
			if (used >= limit) return Promise.resolve({ allowed: false, used: limit });
			counts[key] = used + 1;
			return Promise.resolve({ allowed: true, used: used + 1 });
		}),
		used: jest.fn((key: string) => Promise.resolve(counts[key] ?? 0)),
	};
	return { usage, counts };
};

const setup = (options: { speech?: FakeSpeech; usage?: Record<string, number>; questionsUsed?: number } = {}) => {
	const speech = options.speech ?? new FakeSpeech('scribe_v3');
	const { usage, counts } = fakeUsage(options.usage);
	const assistant = {
		ask: jest.fn(() => Promise.resolve(answer)),
		questionsUsed: jest.fn(() => Promise.resolve(options.questionsUsed ?? 0)),
	};
	const spoken = {
		linkFor: jest.fn((line: SpokenText) => Promise.resolve(`/assistant/speech?t=${encodeURIComponent(line.text)}`)),
	};
	const service = new AssistantVoiceService(
		speech,
		assistant as unknown as AssistantService,
		usage as unknown as AssistantUsageService,
		spoken as unknown as AssistantSpeechService,
	);
	return { service, speech, assistant, usage, counts, spoken };
};

describe('AssistantVoiceService (D-56)', () => {
	beforeEach(() => {
		jest.spyOn(console, 'log').mockImplementation(() => undefined);
		jest.spyOn(console, 'error').mockImplementation(() => undefined);
	});
	afterEach(() => jest.restoreAllMocks());

	it('transcribes the recording and asks the words at once, with the previous question and the locale', async () => {
		const { service, speech, assistant, counts } = setup();

		const result = await service.askByVoice(
			recording(),
			{
				previousQuestion: 'support bot',
				history: [{ question: 'support bot', answer: 'Which channel?' }],
				locale: AssistantLocale.UZ,
			},
			guest,
		);

		expect(result).toEqual({
			status: VoiceStatus.HEARD,
			transcript: 'telegram bot kerak',
			answer,
			loginRequired: false,
			remainingVoiceToday: voiceGuestDailyLimit - 1,
			speechUrl: '/assistant/speech?t=Try%20these.',
		});
		expect(speech.requests).toEqual([{ audio: Buffer.from('voice'), mimeType: 'audio/webm', language: 'uz' }]);
		expect(assistant.ask).toHaveBeenCalledWith(
			{
				question: 'telegram bot kerak',
				previousQuestion: 'support bot',
				history: [{ question: 'support bot', answer: 'Which channel?' }],
				locale: AssistantLocale.UZ,
			},
			guest,
		);
		expect(counts).toEqual({ 'voice:guest:10.0.0.1': 1, 'voice:site': 1 });
	});

	// the answer is read in the language the visitor spoke (uzb from speech to text → uz), not the site's
	it('reads the answer aloud in the language that was heard', async () => {
		const { service, spoken } = setup();
		await service.askByVoice(recording(), { locale: AssistantLocale.EN }, guest);
		expect(spoken.linkFor).toHaveBeenCalledWith({ text: 'Try these.', language: 'uz' });
	});

	it('lets the model detect the language on the English site', async () => {
		const { service, speech } = setup();
		await service.askByVoice(recording(), {}, member);
		expect(speech.requests[0].language).toBeUndefined();
	});

	it('is UNAVAILABLE without a speech key, and counts nothing', async () => {
		const { service, usage, assistant } = setup({ speech: new FakeSpeech(null) });
		expect(service.enabled).toBe(false);
		const result = await service.askByVoice(recording(), {}, guest);
		expect(result).toMatchObject({
			status: VoiceStatus.UNAVAILABLE,
			answer: null,
			loginRequired: false,
			speechUrl: null,
		});
		expect(usage.consume).not.toHaveBeenCalled();
		expect(assistant.ask).not.toHaveBeenCalled();
	});

	it('does not pay for a transcription when the visitor has no questions left (a guest: log in)', async () => {
		const { service, speech, usage } = setup({ questionsUsed: 15 });
		const result = await service.askByVoice(recording(), {}, guest);
		expect(result).toMatchObject({
			status: VoiceStatus.LIMIT_REACHED,
			loginRequired: true,
			remainingVoiceToday: voiceGuestDailyLimit,
		});
		expect(speech.requests).toHaveLength(0);
		expect(usage.consume).not.toHaveBeenCalled();
	});

	it('stops at the daily recordings: a guest gets "log in", a member does not', async () => {
		const full = setup({ usage: { 'voice:guest:10.0.0.1': voiceGuestDailyLimit } });
		expect(await full.service.askByVoice(recording(), {}, guest)).toMatchObject({
			status: VoiceStatus.LIMIT_REACHED,
			loginRequired: true,
			remainingVoiceToday: 0,
		});
		expect(full.speech.requests).toHaveLength(0);

		const memberKey = `voice:member:${String(member.memberId)}`;
		const memberFull = setup({ usage: { [memberKey]: voiceMemberDailyLimit } });
		expect(await memberFull.service.askByVoice(recording(), {}, member)).toMatchObject({
			status: VoiceStatus.LIMIT_REACHED,
			loginRequired: false,
		});
	});

	it("is UNAVAILABLE once the site's daily transcriptions are used up", async () => {
		const { service, speech } = setup({ usage: { 'voice:site': voiceDailyCallCap } });
		expect(await service.askByVoice(recording(), {}, guest)).toMatchObject({
			status: VoiceStatus.UNAVAILABLE,
			remainingVoiceToday: voiceGuestDailyLimit - 1,
		});
		expect(speech.requests).toHaveLength(0);
	});

	it('is UNAVAILABLE when the transcription fails, EMPTY when nothing was said; neither asks', async () => {
		const failing = setup({ speech: new FakeSpeech('scribe_v3', new SpeechUnavailableError('timeout')) });
		expect(await failing.service.askByVoice(recording(), {}, guest)).toMatchObject({ status: VoiceStatus.UNAVAILABLE });
		expect(failing.assistant.ask).not.toHaveBeenCalled();

		expect(failing.spoken.linkFor).not.toHaveBeenCalled();

		const silent = setup({ speech: new FakeSpeech('scribe_v3', { text: '', language: null }) });
		const result = await silent.service.askByVoice(recording(), { locale: AssistantLocale.UZ }, guest);
		expect(result).toMatchObject({ status: VoiceStatus.EMPTY, transcript: '', answer: null });
		expect(silent.assistant.ask).not.toHaveBeenCalled();
		// "didn't catch that", said out loud in the site's language
		expect(silent.spoken.linkFor).toHaveBeenCalledWith({
			text: 'Kechirasiz, eshitmay qoldim. Yana bir bor ayta olasizmi?',
			language: 'uz',
		});
		expect(result.speechUrl).toContain('/assistant/speech?t=');
	});

	it('lets an unexpected error through (a bug, not an unavailable service)', async () => {
		const { service } = setup({ speech: new FakeSpeech('scribe_v3', new TypeError('bug')) });
		await expect(service.askByVoice(recording(), {}, guest)).rejects.toThrow('bug');
	});

	it('refuses a recording that is not audio before counting anything', async () => {
		const { service, usage } = setup();
		await expect(
			service.askByVoice({ mimetype: 'text/plain', createReadStream: () => Readable.from([]) }, {}, guest),
		).rejects.toThrow();
		expect(usage.consume).not.toHaveBeenCalled();
	});
});

describe('cutQuestion', () => {
	it('keeps a short question and cuts a long one at a word within the limit', () => {
		expect(cutQuestion('short question')).toBe('short question');
		const long = 'word '.repeat(200).trim();
		const cut = cutQuestion(long);
		expect(cut.length).toBeLessThanOrEqual(assistantQuestionMaxLength);
		expect(cut.endsWith('word')).toBe(true);
	});

	it('cuts mid-word when there is no space in the second half', () => {
		expect(cutQuestion('a'.repeat(600))).toHaveLength(assistantQuestionMaxLength);
	});
});
