import { Field, Float, Int, ObjectType } from '@nestjs/graphql';
import { Currency } from '../../enums/currency.enum';
import type { ObjectId } from '../../types/common';
import { ProductFlagStatus, ProductPricing, ProductStatus } from '../../enums/product.enum';
import { AgentCategory } from '../../enums/agent-category.enum';
import { Member, TotalCounter } from '../member/member';
import { CategoryFacet } from '../facet';
import { MeLiked } from '../like/like';

@ObjectType()
export class Product {
	@Field(() => String)
	_id!: ObjectId;

	@Field(() => AgentCategory)
	productCategory!: AgentCategory;

	@Field(() => ProductStatus)
	productStatus!: ProductStatus;

	@Field(() => ProductPricing)
	productPricing!: ProductPricing;

	@Field(() => String)
	productTitle!: string;

	// null for FREE and CUSTOM pricing (D-03)
	@Field(() => Float, { nullable: true })
	productPrice?: number;

	// D-65: the currency the amount above is written in
	@Field(() => Currency)
	productCurrency!: Currency;

	@Field(() => String, { nullable: true })
	productDemoUrl?: string;

	@Field(() => [String], { nullable: true })
	productTags?: string[];

	// D-74: optional (unlike the old required productImages, D-61); [] when the creator uploaded none. The first
	// path is the cover shown on cards; the client reads the array for any detail-page gallery
	@Field(() => [String])
	productImages!: string[];

	@Field(() => Int)
	productViews!: number;

	@Field(() => Int)
	productLikes!: number;

	@Field(() => Int)
	productComments!: number;

	@Field(() => Int)
	productRank!: number;

	/** The place in the nightly ranking (1 = top); null when not ranked (Step 13a item 5) */
	@Field(() => Int, { nullable: true })
	productRankPosition?: number;

	@Field(() => String)
	productDesc!: string;

	@Field(() => String)
	memberId!: ObjectId;

	@Field(() => Date, { nullable: true })
	deletedAt?: Date;

	/** D-55: the prompt-injection check; null on products saved before it existed (= NONE) */
	@Field(() => ProductFlagStatus, { nullable: true })
	productFlagStatus?: ProductFlagStatus;

	/** D-55: the ids of the rules that matched, for the admin's review */
	@Field(() => [String], { nullable: true })
	productFlagReasons?: string[];

	@Field(() => Date, { nullable: true })
	productFlaggedAt?: Date;

	@Field(() => Date)
	createdAt!: Date;

	@Field(() => Date)
	updatedAt!: Date;

	/** from aggregation */

	@Field(() => [MeLiked], { nullable: true })
	meLiked?: MeLiked[];

	@Field(() => Member, { nullable: true })
	memberData?: Member;
}

@ObjectType()
export class Products {
	@Field(() => [Product])
	list!: Product[];

	@Field(() => [TotalCounter], { nullable: true })
	metaCounter!: TotalCounter[];
}

// CategoryFacet lives in ../facet (shared with briefs and creators, D-44, D-45); re-exported for existing imports.
export { CategoryFacet };

/** How many ACTIVE products one pricing option would show (D-43). */
@ObjectType()
export class PricingFacet {
	@Field(() => ProductPricing)
	value!: ProductPricing;

	@Field(() => Int)
	count!: number;
}

/**
 * Live counts for the /agents filter options (D-43). Every category and every pricing is listed, in enum
 * order, with 0 when nothing matches. Each group is counted with all the other filters applied, but not its
 * own: the category counts ignore categoryList, the pricing counts ignore pricingList.
 */
@ObjectType()
export class ProductFacets {
	@Field(() => [CategoryFacet])
	categories!: CategoryFacet[];

	@Field(() => [PricingFacet])
	pricing!: PricingFacet[];
}
