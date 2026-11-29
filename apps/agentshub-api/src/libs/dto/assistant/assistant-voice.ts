import { Field, Int, ObjectType } from '@nestjs/graphql';
import { VoiceStatus } from '../../enums/assistant.enum';
import { AssistantAnswer } from './assistant';

/**
 * D-56: a spoken question and what came of it. With HEARD, `transcript` is what the visitor said (the client shows it
 * as their message) and `answer` the assistant's answer to it; otherwise `answer` is null and the client says why.
 */
@ObjectType()
export class AssistantVoiceAnswer {
	@Field(() => VoiceStatus)
	status!: VoiceStatus;

	/** The words heard; '' unless HEARD. */
	@Field(() => String)
	transcript!: string;

	@Field(() => AssistantAnswer, { nullable: true })
	answer!: AssistantAnswer | null;

	/** LIMIT_REACHED for a guest: logging in gives a member's allowance. */
	@Field(() => Boolean)
	loginRequired!: boolean;

	/**
	 * Where to play the answer aloud (relative to the API's origin, a GET for an <audio> element), valid for 10
	 * minutes; null when spoken answers are off or used up for today (the answer is then text only).
	 */
	@Field(() => String, { nullable: true })
	speechUrl!: string | null;

	/** Recordings left today for this visitor (a separate allowance from questions). */
	@Field(() => Int)
	remainingVoiceToday!: number;
}
