import { Field, InputType } from '@nestjs/graphql';
import { ArrayMaxSize, IsArray, IsEnum, IsOptional, IsString, Length, MaxLength } from 'class-validator';
import {
	aiWritingIdeaMaxLength,
	aiWritingIdeaMinLength,
	briefContentMaxLength,
	briefTitleMaxLength,
	productDescMaxLength,
	productTagMaxLength,
	productTagsMaxCount,
} from '../../config';
import { AssistantLocale } from '../../enums/assistant.enum';

/** D-58: what a business owner tells the brief helper, and what the form holds already (to improve it). */
@InputType()
export class AiBriefDraftInput {
	@IsString()
	@Length(aiWritingIdeaMinLength, aiWritingIdeaMaxLength)
	@Field(() => String)
	notes!: string;

	@IsOptional()
	@IsString()
	@MaxLength(briefTitleMaxLength)
	@Field(() => String, { nullable: true })
	currentTitle?: string;

	@IsOptional()
	@IsString()
	@MaxLength(briefContentMaxLength)
	@Field(() => String, { nullable: true })
	currentContent?: string;

	@IsOptional()
	@IsEnum(AssistantLocale)
	@Field(() => AssistantLocale, { nullable: true })
	locale?: AssistantLocale;
}

/** D-58: what a creator tells the listing helper, and what the form holds already. */
@InputType()
export class AiAgentDraftInput {
	@IsString()
	@Length(aiWritingIdeaMinLength, aiWritingIdeaMaxLength)
	@Field(() => String)
	notes!: string;

	@IsOptional()
	@IsString()
	@MaxLength(100)
	@Field(() => String, { nullable: true })
	currentTitle?: string;

	@IsOptional()
	@IsString()
	@MaxLength(productDescMaxLength)
	@Field(() => String, { nullable: true })
	currentDesc?: string;

	@IsOptional()
	@IsArray()
	@ArrayMaxSize(productTagsMaxCount)
	@IsString({ each: true })
	@MaxLength(productTagMaxLength, { each: true })
	@Field(() => [String], { nullable: true })
	currentTags?: string[];

	@IsOptional()
	@IsEnum(AssistantLocale)
	@Field(() => AssistantLocale, { nullable: true })
	locale?: AssistantLocale;
}
