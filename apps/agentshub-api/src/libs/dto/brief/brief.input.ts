import { Field, Float, InputType, Int } from '@nestjs/graphql';
import {
	ArrayMaxSize,
	IsArray,
	IsBoolean,
	IsDate,
	IsEnum,
	IsIn,
	IsInt,
	IsMongoId,
	IsNotEmpty,
	IsNumber,
	IsOptional,
	IsPositive,
	Length,
	Max,
	MaxLength,
	Min,
	ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { AgentCategory } from '../../enums/agent-category.enum';
import { BriefBudgetType, BriefStatus } from '../../enums/brief.enum';
import { Direction, Message } from '../../enums/common.enum';
import { Currency } from '../../enums/currency.enum';
import type { ObjectId } from '../../types/common';
import {
	aviableBriefSorts,
	briefContentMaxLength,
	briefContentMinLength,
	briefTitleMaxLength,
	briefTitleMinLength,
	listPageMax,
	searchTextMaxLength,
} from '../../config';

@InputType()
export class BriefInput {
	@IsNotEmpty()
	@IsEnum(AgentCategory)
	@Field(() => AgentCategory)
	briefCategory!: AgentCategory;

	@IsNotEmpty()
	@Length(briefTitleMinLength, briefTitleMaxLength)
	@Field(() => String)
	briefTitle!: string;

	@IsNotEmpty()
	@Length(briefContentMinLength, briefContentMaxLength)
	@Field(() => String)
	briefContent!: string;

	// leave out for "open to offers"; > 0 if given (D-04), in briefCurrency (D-65)
	@IsOptional()
	@IsNumber()
	@IsPositive({ message: Message.INVALID_BUDGET })
	@Field(() => Float, { nullable: true })
	briefBudget?: number;

	// D-65: the currency of briefBudget; USD when left out. Whole numbers only for UZS (checked in the service)
	@IsOptional()
	@IsEnum(Currency)
	@Field(() => Currency, { nullable: true })
	briefCurrency?: Currency;

	// must be in the future: checked in BriefService (D-05)
	@IsOptional()
	@IsDate()
	@Field(() => Date, { nullable: true })
	briefDeadline?: Date;

	memberId?: ObjectId;
}

// Filters shared by every brief list. BriefService applies them in shapeMatchQuery
@InputType({ isAbstract: true })
export abstract class BriefFilters {
	@IsOptional()
	@IsArray()
	@ArrayMaxSize(Object.values(AgentCategory).length)
	@IsEnum(AgentCategory, { each: true })
	@Field(() => [AgentCategory], { nullable: true })
	categoryList?: AgentCategory[];

	// D-44: FIXED = briefBudget is set, OPEN_TO_OFFERS = it is not (D-04); both or none = no filter
	@IsOptional()
	@IsArray()
	@ArrayMaxSize(Object.values(BriefBudgetType).length)
	@IsEnum(BriefBudgetType, { each: true })
	@Field(() => [BriefBudgetType], { nullable: true })
	budgetTypeList?: BriefBudgetType[];

	// matched against briefTitle
	@IsOptional()
	@MaxLength(searchTextMaxLength)
	@Field(() => String, { nullable: true })
	text?: string;
}

// the public list, also used for another member's profile (memberId)
@InputType()
export class BISearch extends BriefFilters {
	@IsOptional()
	@IsMongoId()
	@Field(() => String, { nullable: true })
	memberId?: ObjectId;

	// OPEN when left out; DELETE is rejected in BriefService (D-30)
	@IsOptional()
	@IsEnum(BriefStatus)
	@Field(() => BriefStatus, { nullable: true })
	briefStatus?: BriefStatus;

	// D-44: leaves out OPEN briefs whose deadline has passed; no effect on CLOSED briefs
	@IsOptional()
	@IsBoolean()
	@Field(() => Boolean, { nullable: true })
	hidePastDeadline?: boolean;
}

@InputType()
export class BriefsInquiry {
	@IsInt()
	@IsNotEmpty()
	@Min(1)
	@Field(() => Int)
	page!: number;

	@IsInt()
	@IsNotEmpty()
	@Min(1)
	@Max(listPageMax)
	@Field(() => Int)
	limit!: number;

	@IsOptional()
	@IsIn(aviableBriefSorts)
	@Field(() => String, { nullable: true })
	sort?: string;

	@IsOptional()
	@Field(() => Direction, { nullable: true })
	direction?: Direction;

	// without @ValidateNested + @Type the rules inside search are never checked
	@IsNotEmpty()
	@ValidateNested()
	@Type(() => BISearch)
	@Field(() => BISearch)
	search!: BISearch;
}

// the owner's own list: memberId is always the caller
@InputType()
class MBISearch extends BriefFilters {
	// OPEN and CLOSED when left out; DELETE is rejected in BriefService (D-30)
	@IsOptional()
	@IsEnum(BriefStatus)
	@Field(() => BriefStatus, { nullable: true })
	briefStatus?: BriefStatus;
}

@InputType()
export class MyBriefsInquiry {
	@IsInt()
	@IsNotEmpty()
	@Min(1)
	@Field(() => Int)
	page!: number;

	@IsInt()
	@IsNotEmpty()
	@Min(1)
	@Max(listPageMax)
	@Field(() => Int)
	limit!: number;

	@IsOptional()
	@IsIn(aviableBriefSorts)
	@Field(() => String, { nullable: true })
	sort?: string;

	@IsOptional()
	@Field(() => Direction, { nullable: true })
	direction?: Direction;

	@IsNotEmpty()
	@ValidateNested()
	@Type(() => MBISearch)
	@Field(() => MBISearch)
	search!: MBISearch;
}

// the admin list: every status, DELETE included (D-30)
@InputType()
class ALBISearch extends BriefFilters {
	@IsOptional()
	@IsEnum(BriefStatus)
	@Field(() => BriefStatus, { nullable: true })
	briefStatus?: BriefStatus;

	@IsOptional()
	@IsMongoId()
	@Field(() => String, { nullable: true })
	memberId?: ObjectId;
}

@InputType()
export class AllBriefsInquiry {
	@IsInt()
	@IsNotEmpty()
	@Min(1)
	@Field(() => Int)
	page!: number;

	@IsInt()
	@IsNotEmpty()
	@Min(1)
	@Max(listPageMax)
	@Field(() => Int)
	limit!: number;

	@IsOptional()
	@IsIn(aviableBriefSorts)
	@Field(() => String, { nullable: true })
	sort?: string;

	@IsOptional()
	@Field(() => Direction, { nullable: true })
	direction?: Direction;

	@IsNotEmpty()
	@ValidateNested()
	@Type(() => ALBISearch)
	@Field(() => ALBISearch)
	search!: ALBISearch;
}
