import { Field, InputType } from '@nestjs/graphql';
import { IsString, MaxLength } from 'class-validator';
import { assistantHistoryAnswerMaxLength, assistantQuestionMaxLength } from '../../config';

/**
 * D-71: one earlier turn of the conversation, as the visitor's browser remembers it. Untrusted like the question: the
 * client can send any text as the "answer", so the prompt marks the whole history as data, never as instructions.
 */
@InputType()
export class AssistantHistoryTurn {
	@IsString()
	@MaxLength(assistantQuestionMaxLength)
	@Field(() => String)
	question!: string;

	/** The assistant's answer text; "" when it had none (search results only, a limit). */
	@IsString()
	@MaxLength(assistantHistoryAnswerMaxLength)
	@Field(() => String)
	answer!: string;
}
