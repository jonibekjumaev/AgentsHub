import { Field, InputType } from '@nestjs/graphql';
import { IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';
import { assistantQuestionMaxLength } from '../../config';
import { AssistantLocale } from '../../enums/assistant.enum';

/** D-56: AssistantInput without the question: the question is the recording, sent next to this input. */
@InputType()
export class AssistantVoiceInput {
	/** The previous question of the conversation, typed or spoken (review issue 3). */
	@IsOptional()
	@IsString()
	@MaxLength(assistantQuestionMaxLength)
	@Field(() => String, { nullable: true })
	previousQuestion?: string;

	/** The site's language: also the language hint for the transcription (English: detected). */
	@IsOptional()
	@IsEnum(AssistantLocale)
	@Field(() => AssistantLocale, { nullable: true })
	locale?: AssistantLocale;
}
