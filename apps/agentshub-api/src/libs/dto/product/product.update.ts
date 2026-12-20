import { Field, Float, InputType } from '@nestjs/graphql';
import {
	ArrayMaxSize,
	IsArray,
	IsEnum,
	IsMongoId,
	IsNotEmpty,
	IsNumber,
	IsOptional,
	IsString,
	IsUrl,
	Length,
	Matches,
	MaxLength,
	ValidateIf,
} from 'class-validator';
import { ProductPricing, ProductStatus } from '../../enums/product.enum';
import { AgentCategory } from '../../enums/agent-category.enum';
import { Currency } from '../../enums/currency.enum';
import type { ObjectId } from '../../types/common';
import {
	productDemoUrlMaxLength,
	productDescMaxLength,
	productDescMinLength,
	productImagesMaxCount,
	productTagMaxLength,
	productTagsMaxCount,
} from '../../config';

@InputType()
export class ProductUpdate {
	@IsNotEmpty()
	@IsMongoId()
	@Field(() => String)
	_id!: ObjectId;

	@ValidateIf((o: ProductUpdate) => o.productCategory !== undefined) // reject null: the field is required
	@IsEnum(AgentCategory)
	@Field(() => AgentCategory, { nullable: true })
	productCategory?: AgentCategory;

	// reject null (B11). The allowed status changes are checked in ProductService (D-16, D-29)
	@ValidateIf((o: ProductUpdate) => o.productStatus !== undefined)
	@IsEnum(ProductStatus)
	@Field(() => ProductStatus, { nullable: true })
	productStatus?: ProductStatus;

	@ValidateIf((o: ProductUpdate) => o.productPricing !== undefined) // reject null: the field is required
	@IsEnum(ProductPricing)
	@Field(() => ProductPricing, { nullable: true })
	productPricing?: ProductPricing;

	@ValidateIf((o: ProductUpdate) => o.productTitle !== undefined) // reject null: the field is required
	@IsString()
	@Length(3, 100)
	@Field(() => String, { nullable: true })
	productTitle?: string;

	// leave out to keep the stored price, null clears it. The final pricing/price pair is checked in ProductService (D-03)
	@IsOptional()
	@IsNumber()
	@Field(() => Float, { nullable: true })
	productPrice?: number;

	// D-65: leave out to keep the stored currency; null is rejected (the field is required)
	@ValidateIf((o: ProductUpdate) => o.productCurrency !== undefined)
	@IsEnum(Currency)
	@Field(() => Currency, { nullable: true })
	productCurrency?: Currency;

	// null removes the demo link
	@IsOptional()
	@IsUrl({ protocols: ['http', 'https'], require_protocol: true })
	@MaxLength(productDemoUrlMaxLength)
	@Field(() => String, { nullable: true })
	productDemoUrl?: string;

	// reject null; send [] to remove all tags. Saved normalized (normalizeTags)
	@ValidateIf((o: ProductUpdate) => o.productTags !== undefined)
	@IsArray()
	@ArrayMaxSize(productTagsMaxCount)
	@IsString({ each: true })
	@Length(1, productTagMaxLength, { each: true })
	@Matches(/\S/, { each: true, message: 'each tag must contain a non-space character' })
	@Field(() => [String], { nullable: true })
	productTags?: string[];

	@ValidateIf((o: ProductUpdate) => o.productDesc !== undefined) // reject null and '': the description can't be cleared (D-18)
	@IsString()
	@Length(productDescMinLength, productDescMaxLength)
	@Field(() => String, { nullable: true })
	productDesc?: string;

	// D-74: leave out to keep the stored images; reject null; send [] to remove all of them
	@ValidateIf((o: ProductUpdate) => o.productImages !== undefined)
	@IsArray()
	@ArrayMaxSize(productImagesMaxCount)
	@IsString({ each: true })
	@Field(() => [String], { nullable: true })
	productImages?: string[];

	deletedAt?: Date;
}
