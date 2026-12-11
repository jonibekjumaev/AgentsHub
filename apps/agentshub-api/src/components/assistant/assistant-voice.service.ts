import { Injectable } from '@nestjs/common';
import type { FileUpload } from 'graphql-upload';
import {
	assistantQuestionMaxLength,
	voiceDailyCallCap,
	voiceGuestDailyLimit,
	voiceMemberDailyLimit,
} from '../../libs/config';
import { readAudio } from '../../libs/audio';
import { AssistantVoiceAnswer } from '../../libs/dto/assistant/assistant-voice';
import { AssistantVoiceInput } from '../../libs/dto/assistant/assistant-voice.input';
import { AssistantLocale, VoiceStatus } from '../../libs/enums/assistant.enum';
import { AssistantSpeechService, notHeardLine, spokenAnswer } from './assistant-speech.service';
import { AssistantUsageService } from './assistant-usage.service';
import { AssistantService, AssistantViewer, assistantQuestionLimit, assistantVisitorKey } from './assistant.service';
import { SpeechToTextProvider, SpeechUnavailableError } from './speech.provider';

/** The site-wide counter of transcriptions. */
const VOICE_SITE_KEY = 'voice:site';

/**
 * The transcription's language hint. On the Uzbek and Korean sites a visitor most likely speaks that language, and the
 * hint helps short recordings; on the English site visitors speak anything, so the model detects the language.
 */
const LANGUAGE_HINT: Record<AssistantLocale, string | undefined> = {
	[AssistantLocale.EN]: undefined,
	[AssistantLocale.UZ]: 'uz',
	[AssistantLocale.KO]: 'ko',
};

/** A question cut at the last whole word within the limit (the typed path rejects longer ones; speech cannot). */
export const cutQuestion = (text: string, max = assistantQuestionMaxLength): string => {
	if (text.length <= max) return text;
	const cut = text.slice(0, max);
	const space = cut.lastIndexOf(' ');
	return (space > max / 2 ? cut.slice(0, space) : cut).trim();
};

/**
 * D-56: a spoken question, start to end. The visitor talks; there is no Send button: the words go straight to the
 * assistant (D-54) as if typed.
 *
 * 1. The recording is read and checked (type, size) → BAD_REQUEST before anything is counted.
 * 2. Voice off (no key) → UNAVAILABLE.
 * 3. No questions left today → LIMIT_REACHED, before the transcription is paid for.
 * 4. The visitor's recordings for today, then the site's → LIMIT_REACHED / UNAVAILABLE.
 * 5. Transcription. A failure → UNAVAILABLE; no words → EMPTY.
 * 6. The words are asked like a typed question (its own allowance, cache, limits) → HEARD with the answer and a link
 *    that reads it aloud (EMPTY gets a spoken "didn't catch that" too).
 *
 * One log line per recording: status, model, size, time, heard language and why it stopped. The words are never logged.
 */
@Injectable()
export class AssistantVoiceService {
	constructor(
		private readonly stt: SpeechToTextProvider,
		private readonly assistant: AssistantService,
		private readonly usage: AssistantUsageService,
		private readonly spoken: AssistantSpeechService,
	) {}

	/** Whether the client shows the microphone. */
	public get enabled(): boolean {
		return this.stt.model !== null;
	}

	public async askByVoice(
		upload: Pick<FileUpload, 'mimetype' | 'createReadStream'>,
		input: AssistantVoiceInput,
		viewer: AssistantViewer,
	): Promise<AssistantVoiceAnswer> {
		const { audio, mimeType } = await readAudio(upload);
		const started = Date.now();
		const voiceLimit = viewer.memberId ? voiceMemberDailyLimit : voiceGuestDailyLimit;
		const voiceKey = `voice:${assistantVisitorKey(viewer)}`;
		const stop = (status: VoiceStatus, remainingVoiceToday: number, reason: string): AssistantVoiceAnswer => {
			this.log({ status, reason, bytes: audio.length, ms: Date.now() - started });
			return {
				status,
				transcript: '',
				answer: null,
				loginRequired: status === VoiceStatus.LIMIT_REACHED && !viewer.memberId,
				remainingVoiceToday,
				speechUrl: null,
			};
		};

		if (this.stt.model === null) return stop(VoiceStatus.UNAVAILABLE, 0, 'disabled');

		// a transcription costs money: none for a visitor who could not ask the question anyway
		const questionsUsed = await this.assistant.questionsUsed(assistantVisitorKey(viewer));
		if (questionsUsed >= assistantQuestionLimit(viewer)) {
			const voiceUsed = await this.usage.used(voiceKey);
			return stop(VoiceStatus.LIMIT_REACHED, Math.max(0, voiceLimit - voiceUsed), 'questions');
		}

		const quota = await this.usage.consume(voiceKey, voiceLimit);
		if (!quota.allowed) return stop(VoiceStatus.LIMIT_REACHED, 0, 'recordings');
		const remainingVoiceToday = Math.max(0, voiceLimit - quota.used);
		const site = await this.usage.consume(VOICE_SITE_KEY, voiceDailyCallCap);
		if (!site.allowed) return stop(VoiceStatus.UNAVAILABLE, remainingVoiceToday, 'site_cap');

		const locale = input.locale ?? AssistantLocale.EN;
		let heard: { text: string; language: string | null };
		try {
			heard = await this.stt.transcribe({ audio, mimeType, language: LANGUAGE_HINT[locale] });
		} catch (err) {
			if (err instanceof SpeechUnavailableError) {
				console.error(`Voice transcription failed: ${err.message}`);
				return stop(VoiceStatus.UNAVAILABLE, remainingVoiceToday, err.reason);
			}
			throw err;
		}
		if (!heard.text) {
			// like a person on the phone: say so out loud
			return {
				...stop(VoiceStatus.EMPTY, remainingVoiceToday, 'no_words'),
				speechUrl: await this.spoken.linkFor(notHeardLine(locale)),
			};
		}

		const transcript = cutQuestion(heard.text);
		const answer = await this.assistant.ask(
			{ question: transcript, previousQuestion: input.previousQuestion, history: input.history, locale },
			viewer,
		);
		this.log({
			status: VoiceStatus.HEARD,
			model: this.stt.model,
			language: heard.language,
			bytes: audio.length,
			answer: answer.status,
			ms: Date.now() - started,
		});
		const speechUrl = await this.spoken.linkFor(spokenAnswer(answer, locale, heard.language));
		return { status: VoiceStatus.HEARD, transcript, answer, loginRequired: false, remainingVoiceToday, speechUrl };
	}

	private log(fields: Record<string, unknown>): void {
		console.log(`Voice: ${JSON.stringify(fields)}`);
	}
}
