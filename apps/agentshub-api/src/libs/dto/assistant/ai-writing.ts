import { Field, Int, ObjectType } from '@nestjs/graphql';
import { AgentCategory } from '../../enums/agent-category.enum';
import { AiWritingStatus } from '../../enums/assistant.enum';

/** D-58: a brief draft, already valid for the brief form (lengths, category). */
@ObjectType()
export class AiBriefDraft {
	@Field(() => String)
	briefTitle!: string;

	@Field(() => AgentCategory)
	briefCategory!: AgentCategory;

	@Field(() => String)
	briefContent!: string;
}

/** D-58: an agent listing draft, valid for the agent form (images, pricing and the demo link stay the creator's). */
@ObjectType()
export class AiAgentDraft {
	@Field(() => String)
	productTitle!: string;

	@Field(() => AgentCategory)
	productCategory!: AgentCategory;

	@Field(() => String)
	productDesc!: string;

	@Field(() => [String])
	productTags!: string[];
}

@ObjectType()
export class AiBriefDraftResult {
	@Field(() => AiWritingStatus)
	status!: AiWritingStatus;

	/** Only with DRAFTED. */
	@Field(() => AiBriefDraft, { nullable: true })
	draft!: AiBriefDraft | null;

	/** Drafts left today for this member. */
	@Field(() => Int)
	remainingToday!: number;
}

@ObjectType()
export class AiAgentDraftResult {
	@Field(() => AiWritingStatus)
	status!: AiWritingStatus;

	@Field(() => AiAgentDraft, { nullable: true })
	draft!: AiAgentDraft | null;

	@Field(() => Int)
	remainingToday!: number;
}
