import { UseGuards } from '@nestjs/common';
import { Args, Context, Mutation, Query, Resolver } from '@nestjs/graphql';
import type { Request } from 'express';
import { GraphQLUpload } from 'graphql-upload';
import type { FileUpload } from 'graphql-upload';
import { AssistantAnswer } from '../../libs/dto/assistant/assistant';
import { AssistantInput } from '../../libs/dto/assistant/assistant.input';
import { AssistantVoiceAnswer } from '../../libs/dto/assistant/assistant-voice';
import { AssistantVoiceInput } from '../../libs/dto/assistant/assistant-voice.input';
import type { ObjectId } from '../../libs/types/common';
import { AuthMember } from '../auth/decorators/authMember.decorator';
import { WithoutGuard } from '../auth/guards/without.guard';
import { AssistantVoiceService } from './assistant-voice.service';
import { AssistantService } from './assistant.service';

@Resolver()
export class AssistantResolver {
	constructor(
		private readonly assistantService: AssistantService,
		private readonly voiceService: AssistantVoiceService,
	) {}

	/**
	 * D-54: ask the AI assistant. Guests too (the portfolio must be tryable); a mutation because each question uses up
	 * part of a daily allowance.
	 */
	@UseGuards(WithoutGuard)
	@Mutation(() => AssistantAnswer)
	public async askAssistant(
		@Args('input') input: AssistantInput,
		@AuthMember('_id') memberId: ObjectId | null,
		@Context('req') req?: Request,
	): Promise<AssistantAnswer> {
		console.log('Mutation: askAssistant');
		// D-51: the client address as Express sees it (behind a proxy, set TRUST_PROXY so this is the real client)
		return await this.assistantService.ask(input, { memberId, address: req?.ip ?? 'unknown' });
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
		@AuthMember('_id') memberId: ObjectId | null,
		@Context('req') req?: Request,
	): Promise<AssistantVoiceAnswer> {
		console.log('Mutation: askAssistantByVoice');
		return await this.voiceService.askByVoice(audio, input, { memberId, address: req?.ip ?? 'unknown' });
	}
}
