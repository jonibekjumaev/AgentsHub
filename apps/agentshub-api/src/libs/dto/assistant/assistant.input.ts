import { Field, InputType } from '@nestjs/graphql';
import { Type } from 'class-transformer';
import {
	ArrayMaxSize,
	IsArray,
	IsEnum,
	IsNotEmpty,
	IsOptional,
	IsString,
	MaxLength,
	ValidateNested,
} from 'class-validator';
import { assistantHistoryMaxTurns, assistantQuestionMaxLength } from '../../config';
import { AssistantLocale } from '../../enums/assistant.enum';
import { AssistantHistoryTurn } from './assistant-history.input';

@InputType()
export class AssistantInput {
	/** The visitor's question; blank after trimming → BAD_REQUEST (checked in the service). */
	@IsString()
	@IsNotEmpty()
	@MaxLength(assistantQuestionMaxLength)
	@Field(() => String)
	question!: string;

	/**
	 * The visitor's previous question (review issue 3). Superseded by `history` (D-71): still read from a client that
	 * sends no history, as a one-turn history without an answer; ignored when `history` is sent.
	 */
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

	/** The site's language: the answer's language when the question's own is unclear (default English). */
	@IsOptional()
	@IsEnum(AssistantLocale)
	@Field(() => AssistantLocale, { nullable: true })
	locale?: AssistantLocale;
}
