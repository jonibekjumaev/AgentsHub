import { Field, Float, Int, ObjectType } from '@nestjs/graphql';
import { Currency } from '../../enums/currency.enum';
import type { ObjectId } from '../../types/common';
import { BriefBudgetType, BriefStatus } from '../../enums/brief.enum';
import { AgentCategory } from '../../enums/agent-category.enum';
import { Member, TotalCounter } from '../member/member';
import { CategoryFacet } from '../facet';
import { Offer } from '../offer/offer';

@ObjectType()
export class Brief {
	@Field(() => String)
	_id!: ObjectId;

	@Field(() => AgentCategory)
	briefCategory!: AgentCategory;

	@Field(() => BriefStatus)
	briefStatus!: BriefStatus;

	@Field(() => String)
	briefTitle!: string;

	@Field(() => String)
	briefContent!: string;

	// null means "open to offers" (D-04)
	@Field(() => Float, { nullable: true })
	briefBudget?: number;

	// D-65: the currency the amount above is written in
	@Field(() => Currency)
	briefCurrency!: Currency;

	@Field(() => Date, { nullable: true })
	briefDeadline?: Date;

	@Field(() => Int)
	briefViews!: number;

	@Field(() => Int)
	briefComments!: number;

	/** D-48: PENDING + ACCEPTED offers. A brief stored before D-48 has no field: BriefFieldsResolver answers 0 */
	@Field(() => Int)
	briefOffers!: number;

	@Field(() => String)
	memberId!: ObjectId;

	@Field(() => Date, { nullable: true })
	closedAt?: Date;

	@Field(() => Date, { nullable: true })
	deletedAt?: Date;

	@Field(() => Date)
	createdAt!: Date;

	@Field(() => Date)
	updatedAt!: Date;

	/** from aggregation */

	@Field(() => Member, { nullable: true })
	memberData?: Member;

	/**
	 * D-47: whether the caller saved this brief. true / false for a logged-in USER or CREATOR on getBrief, getBriefs and
	 * getSavedBriefs; null for guests, admins and the other lists.
	 */
	@Field(() => Boolean, { nullable: true })
	meSaved?: boolean;

	/** D-48: the caller's own offer on this brief, for a CREATOR on getBrief; null for everyone else and every list */
	@Field(() => Offer, { nullable: true })
	meOffer?: Offer;

	/** D-48: whether the brief's owner invited the caller, for a CREATOR on getBrief; null otherwise */
	@Field(() => Boolean, { nullable: true })
	meInvited?: boolean;
}

@ObjectType()
export class Briefs {
	@Field(() => [Brief])
	list!: Brief[];

	@Field(() => [TotalCounter], { nullable: true })
	metaCounter!: TotalCounter[];
}

/** D-44: the number of briefs with one budget type, for the /briefs filters. */
@ObjectType()
export class BudgetTypeFacet {
	@Field(() => BriefBudgetType)
	value!: BriefBudgetType;

	@Field(() => Int)
	count!: number;
}

/** D-44: the number of briefs with one status (OPEN or CLOSED, never DELETE), for the /briefs tabs. */
@ObjectType()
export class BriefStatusFacet {
	@Field(() => BriefStatus)
	value!: BriefStatus;

	@Field(() => Int)
	count!: number;
}

/** D-44: live counts next to the /briefs filters. Each group is counted without its own filter. */
@ObjectType()
export class BriefFacets {
	@Field(() => [CategoryFacet])
	categories!: CategoryFacet[];

	@Field(() => [BudgetTypeFacet])
	budgetTypes!: BudgetTypeFacet[];

	@Field(() => [BriefStatusFacet])
	statuses!: BriefStatusFacet[];
}

/** D-44: the /briefs live badge: OPEN briefs whose deadline has not passed, and the sum of their fixed budgets. */
@ObjectType()
export class OpenBriefStats {
	@Field(() => Int)
	openNow!: number;

	/** USD (D-65: UZS budgets at the bank rate), rounded to cents */
	@Field(() => Float)
	budgetTotal!: number;
}
