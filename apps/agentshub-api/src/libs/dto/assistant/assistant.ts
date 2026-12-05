import { Field, Int, ObjectType } from '@nestjs/graphql';
import { AssistantStatus } from '../../enums/assistant.enum';
import { Product } from '../product/product';

/** GraphQL name AssistantPick (Dto only on the TypeScript side). */
@ObjectType('AssistantPick')
export class AssistantPickDto {
	/** The agent as the catalog shows it (ACTIVE only; a pick paused meanwhile is left out). */
	@Field(() => Product)
	product!: Product;

	/** Why it fits; '' for a search-only answer. */
	@Field(() => String)
	reason!: string;
}

@ObjectType()
export class AssistantBriefDraft {
	@Field(() => String)
	title!: string;

	@Field(() => String)
	content!: string;
}

/**
 * D-54: one answer of the assistant. Texts are the model's, already checked (R4). A search-only answer has an empty
 * `answer`: the client shows its own localized line above the picks.
 */
@ObjectType()
export class AssistantAnswer {
	@Field(() => AssistantStatus)
	status!: AssistantStatus;

	@Field(() => String)
	answer!: string;

	/** The question was not about AgentsHub: no picks, no brief. */
	@Field(() => Boolean)
	outOfScope!: boolean;

	/** D-60: the need was too vague; `answer` is one question back (no picks, no brief). */
	@Field(() => Boolean)
	needsDetails!: boolean;

	/** D-60: only a person can help: the client shows the site's support contact (the answer never carries one). */
	@Field(() => Boolean)
	contactSupport!: boolean;

	@Field(() => [AssistantPickDto])
	picks!: AssistantPickDto[];

	/** A draft for the brief form when no agent fits; null otherwise. */
	@Field(() => AssistantBriefDraft, { nullable: true })
	brief!: AssistantBriefDraft | null;

	/** LIMIT_REACHED for a guest: logging in gives a member's allowance. */
	@Field(() => Boolean)
	loginRequired!: boolean;

	/** Questions left today for this visitor (guest or member). */
	@Field(() => Int)
	remainingToday!: number;
}
