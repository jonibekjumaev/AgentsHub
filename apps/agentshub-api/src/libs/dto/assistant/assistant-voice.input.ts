import { Field, InputType } from '@nestjs/graphql';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsEnum, IsOptional, IsString, MaxLength, ValidateNested } from 'class-validator';
import { assistantHistoryMaxTurns, assistantQuestionMaxLength } from '../../config';
import { AssistantLocale } from '../../enums/assistant.enum';
import { AssistantHistoryTurn } from './assistant-history.input';

/** D-56: AssistantInput without the question: the question is the recording, sent next to this input. */
@InputType()
export class AssistantVoiceInput {
	/** The previous question (review issue 3); superseded by `history` (D-71), read only without it. */
	@IsOptional()
	@IsString()
	@MaxLength(assistantQuestionMaxLength)
	@Field(() => String, { nullable: true })
	previousQuestion?: string;

	/** D-71: the last turns of the conversation, oldest first; the server keeps only the last few. */
	@IsOptional()
	@IsArray()
	@ArrayMaxSize(assistantHistoryMaxTurns)
	@ValidateNested({ each: true })
	@Type(() => AssistantHistoryTurn)
	@Field(() => [AssistantHistoryTurn], { nullable: true })
	history?: AssistantHistoryTurn[];

	/** The site's language: also the language hint for the transcription (English: detected). */
	@IsOptional()
	@IsEnum(AssistantLocale)
	@Field(() => AssistantLocale, { nullable: true })
	locale?: AssistantLocale;
}
