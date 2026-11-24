import { Field, InputType } from '@nestjs/graphql';
import { IsEnum, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { assistantQuestionMaxLength } from '../../config';
import { AssistantLocale } from '../../enums/assistant.enum';

@InputType()
export class AssistantInput {
	/** The visitor's question; blank after trimming → BAD_REQUEST (checked in the service). */
	@IsString()
	@IsNotEmpty()
	@MaxLength(assistantQuestionMaxLength)
	@Field(() => String)
	question!: string;

	/**
	 * The visitor's previous question in the same conversation, if any (review issue 3): "a cheaper one?" only makes
	 * sense next to it. Used for the search and shown to the model as context; one question back, no more.
	 */
	@IsOptional()
	@IsString()
	@MaxLength(assistantQuestionMaxLength)
	@Field(() => String, { nullable: true })
	previousQuestion?: string;

	/** The site's language: the answer's language when the question's own is unclear (default English). */
	@IsOptional()
	@IsEnum(AssistantLocale)
	@Field(() => AssistantLocale, { nullable: true })
	locale?: AssistantLocale;
}
