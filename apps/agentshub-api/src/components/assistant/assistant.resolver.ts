import { UseGuards } from '@nestjs/common';
import { Args, Context, Mutation, Query, Resolver } from '@nestjs/graphql';
import type { Request } from 'express';
import { GraphQLUpload } from 'graphql-upload';
import type { FileUpload } from 'graphql-upload';
import { AssistantAnswer } from '../../libs/dto/assistant/assistant';
import { AssistantInput } from '../../libs/dto/assistant/assistant.input';
import { AssistantVoiceAnswer } from '../../libs/dto/assistant/assistant-voice';
import { AssistantVoiceInput } from '../../libs/dto/assistant/assistant-voice.input';
import type { AuthPayload } from '../../libs/types/common';
import { AuthMember } from '../auth/decorators/authMember.decorator';
import { WithoutGuard } from '../auth/guards/without.guard';
import { AssistantLogService } from './assistant-log.service';
import { AssistantVoiceService } from './assistant-voice.service';
import { AssistantService, type AssistantViewer } from './assistant.service';

@Resolver()
export class AssistantResolver {
	constructor(
		private readonly assistantService: AssistantService,
		private readonly voiceService: AssistantVoiceService,
		private readonly log: AssistantLogService,
	) {}

	/**
	 * D-54: ask the AI assistant. Guests too (the portfolio must be tryable); a mutation because each question uses up
	 * part of a daily allowance.
	 */
	@UseGuards(WithoutGuard)
	@Mutation(() => AssistantAnswer)
	public async askAssistant(
		@Args('input') input: AssistantInput,
		@AuthMember() member: AuthPayload | null,
		@Context('req') req?: Request,
	): Promise<AssistantAnswer> {
		console.log('Mutation: askAssistant');
		const viewer = toViewer(member, req);
		const answer = await this.assistantService.ask(input, viewer);
		// D-73: kept for the owner's daily file
		this.log.record({
			channel: 'TEXT',
			viewer: toLogViewer(member, viewer.address),
			question: input.question,
			locale: input.locale,
			answer,
			status: answer.status,
		});
		return answer;
	}

	/** D-56: whether voice questions are on (a speech key is set); the client shows the microphone only then. */
	@Query(() => Boolean)
	public assistantVoiceEnabled(): boolean {
		return this.voiceService.enabled;
	}

	/**
	 * D-56: ask the assistant out loud. The recording is transcribed and asked at once, like a typed question (no Send
	 * step); the answer carries what was heard. Guests too, with a smaller daily allowance of recordings.
	 */
	@UseGuards(WithoutGuard)
	@Mutation(() => AssistantVoiceAnswer)
	public async askAssistantByVoice(
		@Args({ name: 'audio', type: () => GraphQLUpload }) audio: FileUpload,
		@Args('input') input: AssistantVoiceInput,
		@AuthMember() member: AuthPayload | null,
		@Context('req') req?: Request,
	): Promise<AssistantVoiceAnswer> {
		console.log('Mutation: askAssistantByVoice');
		const viewer = toViewer(member, req);
		const result = await this.voiceService.askByVoice(audio, input, viewer);
		// D-73: only what was heard is a question; a recording nobody could hear has nothing to keep
		if (result.transcript)
			this.log.record({
				channel: 'VOICE',
				viewer: toLogViewer(member, viewer.address),
				question: result.transcript,
				locale: input.locale,
				answer: result.answer,
				status: result.answer?.status ?? result.status,
			});
		return result;
	}
}

/**
 * Who asks: the member of the token (id and account type, D-60), or a guest by the client address as Express sees it
 * (D-51: behind a proxy, set TRUST_PROXY so this is the real client).
 */
const toViewer = (member: AuthPayload | null, req?: Request): AssistantViewer => ({
	memberId: member?._id ?? null,
	memberType: member?.memberType ?? null,
	address: req?.ip ?? 'unknown',
});

/** D-73: the asker for the daily file: the address always, the member's id and nick when signed in. */
const toLogViewer = (member: AuthPayload | null, address: string) => ({
	address,
	memberId: member?._id ? String(member._id) : null,
	memberNick: member?.memberNick ?? null,
});
