import {
	BadRequestException,
	ConflictException,
	Injectable,
	InternalServerErrorException,
	NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { HydratedDocument, Model, PipelineStage, UpdateQuery } from 'mongoose';
import {
	CreatorProductsInquiry,
	AllProductsInquiry,
	ProductsInquiry,
	PeriodsRange,
	PIsearch,
	ProductFilters,
	ProductInput,
} from '../../libs/dto/product/product.input';
import { OrdinaryInquiry } from '../../libs/dto/common.input';
import { Products, Product, ProductFacets } from '../../libs/dto/product/product';
import { Direction, Message } from '../../libs/enums/common.enum';
import { MemberService } from '../member/member.service';
import { ObjectId, StatisticModifier, T } from '../../libs/types/common';
import { ProductFlagStatus, ProductPricing, ProductStatus } from '../../libs/enums/product.enum';
import { AgentCategory } from '../../libs/enums/agent-category.enum';
import { MemberType } from '../../libs/enums/member.enum';
import { ViewGroup } from '../../libs/enums/view.enum';
import { ViewService } from '../view/view.service';
import { ViewInput } from '../../libs/dto/view/view.input';
import { ProductUpdate } from '../../libs/dto/product/product.update';
import moment from 'moment';
import {
	escapeRegex,
	lookupAuthMemberLiked,
	lookupMember,
	paidProductPricings,
	shapeInToMongoObjectId,
	unwindKeepingItem,
	withoutEmbedding,
} from '../../libs/config';
import { LikeService, withMeLiked } from '../like/like.service';
import { LikeInput } from '../../libs/dto/like/like.input';
import { LikeGroup } from '../../libs/enums/like.enum';
import { describeDbError, isDuplicateKeyError, normalizeTags } from '../../libs/utils';
import { EmbeddingKind, EmbeddingStatus } from '../../libs/enums/embedding.enum';
import { EmbeddingQueue } from '../embedding/embedding-queue';
import { HybridSearchService } from '../embedding/hybrid-search.service';
import { productTextKeys } from '../embedding/embedding-text';
import { Currency } from '../../libs/enums/currency.enum';
import { checkCurrencyAmount, toUsd } from '../../libs/money';
import { ExchangeRateService } from '../exchange-rate/exchange-rate.service';
import { findInjectionSignals } from '../../libs/prompt-injection';

type FacetRow = { _id: string; count: number };

/**
 * D-52/D-53: the order of a ranked text search. A title containing the text comes first (rank -1: the member typed a
 * name), then the hybrid order (the index in `ids`, best first); ties by the newest _id.
 */
export const relevanceSortStages = (
	titleField: string,
	semantic: { ids: ObjectId[]; text?: string },
): PipelineStage[] => [
	{
		$addFields: {
			_relevance: {
				$cond: [
					{ $regexMatch: { input: `$${titleField}`, regex: escapeRegex(semantic.text ?? ''), options: 'i' } },
					-1,
					{ $indexOfArray: [semantic.ids, '$_id'] },
				],
			},
		},
	},
	{ $sort: { _relevance: 1, _id: -1 } },
	{ $unset: '_relevance' },
];

const countOf = (rows: FacetRow[], value: string): number => rows.find((row) => row._id === value)?.count ?? 0;

/** Only `key` of a $match object (empty when the match has no condition on it). */
const pick = (match: T, key: string): T => (key in match ? { [key]: match[key] as unknown } : {});

@Injectable()
export class ProductService {
	constructor(
		@InjectModel('Product') private readonly productModel: Model<Product>,
		private memberService: MemberService,
		private viewService: ViewService,
		private likeService: LikeService,
		private embeddingQueue: EmbeddingQueue,
		private hybridSearch: HybridSearchService,
		private exchangeRate: ExchangeRateService,
	) {}

	public async createProduct(input: ProductInput): Promise<Product> {
		if (input.productTags) input.productTags = normalizeTags(input.productTags);
		this.checkPricingRule(input.productPricing, input.productPrice);
		if (input.productPrice === null) delete input.productPrice; // FREE / CUSTOM: no price is stored (D-03)
		// D-65: the currency it was written in, and its USD value for the price filter and sorting
		input.productCurrency = input.productCurrency ?? Currency.USD;
		checkCurrencyAmount(input.productPrice, input.productCurrency);
		const productPriceUsd = toUsd(input.productPrice, input.productCurrency, await this.exchangeRate.usdUzs());
		if (productPriceUsd !== null) Object.assign(input, { productPriceUsd });
		// D-55: text that speaks to an AI keeps the product out of the assistant until an admin reviews it
		const signals = findInjectionSignals([input.productTitle, input.productDesc, ...(input.productTags ?? [])]);
		let result: HydratedDocument<Product>;
		try {
			result = await this.productModel.create(signals.length ? { ...input, ...flaggedFields(signals) } : input);
		} catch (err) {
			console.log('Error: Service.model', describeDbError(err));
			if (isDuplicateKeyError(err)) throw new ConflictException(Message.USED_PRODUCT_TITLE);
			throw new BadRequestException(Message.CREATE_FAILED);
		}

		// outside the catch: the product exists, so a counter failure is a server error, not CREATE_FAILED (B20)
		await this.memberService.memberStatsEditor({
			_id: result.memberId,
			targetKey: 'memberProducts',
			modifier: 1,
		});
		this.embeddingQueue.requestSync(EmbeddingKind.PRODUCT, result._id); // D-52, in the background
		return result;
	}

	public async getProduct(
		memberId: ObjectId | null,
		memberType: MemberType | null,
		productId: ObjectId,
	): Promise<Product> {
		const targetProduct = await this.productModel.findOne({ _id: productId }).lean().exec();
		// a product the caller may not see gets the same answer as a missing one (D-16)
		if (!targetProduct || !this.isProductVisible(targetProduct, memberId, memberType)) {
			throw new NotFoundException(Message.NO_DATA_FOUND);
		}

		if (memberId) {
			// own product views don't count (D-22); a PAUSED product records no view, not even for the owner (D-16);
			// admins' views never count (D-42, inside recordView)
			const isOwnProduct = memberId.equals(targetProduct.memberId);
			const isActive = targetProduct.productStatus === ProductStatus.ACTIVE;
			const viewInput: ViewInput = { memberId: memberId, viewRefId: productId, viewGroup: ViewGroup.PRODUCT };
			const newView = isOwnProduct || !isActive ? false : await this.viewService.recordView(viewInput, memberType);
			if (newView) {
				await this.productStatsEditor({ _id: productId, targetKey: 'productViews', modifier: 1 });
				targetProduct.productViews++;
			}

			//meLiked
			const likeInput: LikeInput = { memberId: memberId, likeRefId: productId, likeGroup: LikeGroup.PRODUCT };
			targetProduct.meLiked = await this.likeService.checkLikeExistence(likeInput);
		}

		targetProduct.memberData = (await this.memberService.getAuthorData(targetProduct.memberId)) ?? undefined; // D-38
		return targetProduct;
	}

	public async updateProduct(memberId: ObjectId, input: ProductUpdate): Promise<Product> {
		return await this.applyProductUpdate({ _id: input._id, memberId: memberId }, input);
	}

	/**
	 * The public list. D-52/D-53: with a search text, the best matches by meaning and by words come first (sort
	 * `relevance`, the default then); when neither ranking can answer, the text matches titles as before.
	 */
	public async getProducts(memberId: ObjectId, input: ProductsInquiry): Promise<Products> {
		const match: T = { productStatus: ProductStatus.ACTIVE };
		const semantic = await this.semanticIds(input.search.text);

		this.shapeMatchQuery(match, input.search, semantic);

		const result = await this.productModel
			.aggregate([
				{ $match: match },
				withoutEmbedding,
				...this.shapeSortStages(
					input.sort,
					input.direction,
					semantic ? { ids: semantic, text: input.search.text } : null,
				),
				{
					$facet: {
						list: [
							{ $skip: (input.page - 1) * input.limit },
							{ $limit: input.limit },
							//meliked
							lookupAuthMemberLiked(memberId),

							lookupMember,
							unwindKeepingItem('$memberData'),
						],
						metaCounter: [{ $count: 'total' }],
					},
				},
			])
			.exec();
		if (!result.length) throw new InternalServerErrorException(Message.NO_DATA_FOUND);
		return result[0] as Products;
	}

	/**
	 * Live counts for the /agents filter options (D-43), for the same ACTIVE products getProducts lists.
	 * Each group ignores its own filter, so a selected option never hides its siblings: the category counts
	 * use every filter but categoryList, the pricing counts every filter but pricingList.
	 *
	 * One aggregation: the filters both groups share go into the first $match (it can use indexes; a $facet
	 * sub-pipeline cannot), then each $facet branch adds the other group's filter and counts.
	 */
	public async getProductFacets(search: PIsearch): Promise<ProductFacets> {
		const shared: T = { productStatus: ProductStatus.ACTIVE };
		// D-52: the same products getProducts lists for this text (its query vector is cached by then)
		const semantic = await this.semanticIds(search.text);
		this.shapeMatchQuery(shared, { ...search, categoryList: undefined, pricingList: undefined }, semantic);

		// The full match without one group's own list; only the other group's field differs from `shared`.
		const forCategories: T = {};
		this.shapeMatchQuery(forCategories, { ...search, categoryList: undefined });
		const forPricing: T = {};
		this.shapeMatchQuery(forPricing, { ...search, pricingList: undefined });

		const branch = (extra: T, field: string): PipelineStage.FacetPipelineStage[] => [
			...(Object.keys(extra).length ? [{ $match: extra }] : []),
			{ $group: { _id: `$${field}`, count: { $sum: 1 } } },
		];

		const result = await this.productModel
			.aggregate<{ categories: FacetRow[]; pricing: FacetRow[] }>([
				{ $match: shared },
				{
					$facet: {
						categories: branch(pick(forCategories, 'productPricing'), 'productCategory'),
						pricing: branch(pick(forPricing, 'productCategory'), 'productPricing'),
					},
				},
			])
			.exec();
		const counts = result[0] ?? { categories: [], pricing: [] };

		return {
			categories: Object.values(AgentCategory).map((value) => ({ value, count: countOf(counts.categories, value) })),
			pricing: Object.values(ProductPricing).map((value) => ({ value, count: countOf(counts.pricing, value) })),
		};
	}

	/** D-53: the ACTIVE products matching the text by meaning and by words, best first; null without a text or ranking. */
	private async semanticIds(text: string | undefined): Promise<ObjectId[] | null> {
		if (!text) return null;
		return await this.hybridSearch.rankedIds(EmbeddingKind.PRODUCT, text, { productStatus: ProductStatus.ACTIVE });
	}

	/**
	 * The search filters shared by the three product lists (Step 6 part 13). Empty lists mean "no filter".
	 * D-52/D-53: with `semantic` (hybrid-ranked) ids the text matches those products or a title containing it (an exact
	 * name or a part of a word is never missed); without, only the title, as before.
	 */
	private shapeMatchQuery(
		match: T,
		search: ProductFilters & { memberId?: ObjectId; periodsRange?: PeriodsRange },
		semantic: ObjectId[] | null = null,
	): void {
		const { memberId, periodsRange, pricesRange, categoryList, pricingList, tagList, text } = search;

		if (memberId) match.memberId = shapeInToMongoObjectId(memberId);
		if (categoryList?.length) match.productCategory = { $in: categoryList };
		if (pricingList?.length) match.productPricing = { $in: pricingList };

		if (pricesRange) {
			if (pricesRange.start > pricesRange.end) throw new BadRequestException(Message.INVALID_PRICE_RANGE);
			// D-03: only ONE_TIME / SUBSCRIPTION products have a price; with a pricingList, only the overlap is matched
			const pricings = pricingList?.length
				? pricingList.filter((pricing) => paidProductPricings.includes(pricing))
				: paidProductPricings;
			match.productPricing = { $in: pricings };
			// D-65: in USD, so a UZS price is compared at the Central Bank rate
			match.productPriceUsd = { $gte: pricesRange.start, $lte: pricesRange.end };
		}

		if (tagList?.length) match.productTags = { $all: normalizeTags(tagList) };
		if (periodsRange) match.createdAt = { $gte: periodsRange.start, $lte: periodsRange.end };
		if (text) {
			const byTitle: T = { productTitle: { $regex: new RegExp(escapeRegex(text), 'i') } };
			if (semantic) match.$or = [{ _id: { $in: semantic } }, byTitle];
			else Object.assign(match, byTitle);
		}
	}

	/**
	 * The $sort stages of the product lists. Ties are broken by the newest _id, so skip/limit pages stay stable.
	 * Sorting by productPrice compares the USD value (D-65) and puts products without one (FREE / CUSTOM, D-03, or UZS
	 * before the first rate) last in both directions.
	 * D-52/D-53: `relevance` (the default when there is a ranked search) puts title matches first, then the hybrid
	 * order; without a ranked search it is createdAt.
	 */
	private shapeSortStages(
		sort: string | undefined,
		direction: Direction = Direction.DESC,
		semantic: { ids: ObjectId[]; text?: string } | null = null,
	): PipelineStage[] {
		if (semantic && (sort === undefined || sort === 'relevance')) return relevanceSortStages('productTitle', semantic);
		if (sort === undefined || sort === 'relevance') sort = 'createdAt';
		if (sort === 'productPrice') {
			return [
				{ $addFields: { _hasPrice: { $cond: [{ $isNumber: '$productPriceUsd' }, 1, 0] } } },
				{ $sort: { _hasPrice: -1, productPriceUsd: direction, _id: -1 } },
				{ $unset: '_hasPrice' },
			];
		}
		return [{ $sort: { [sort]: direction, _id: -1 } }];
	}

	public async getFavorities(memberId: ObjectId, input: OrdinaryInquiry): Promise<Products> {
		return await this.likeService.getFavoriteProducts(memberId, input);
	}

	public async getVisited(memberId: ObjectId, input: OrdinaryInquiry): Promise<Products> {
		return await this.viewService.getVisitedProducts(memberId, input);
	}

	public async getCreatorProducts(memberId: ObjectId, input: CreatorProductsInquiry): Promise<Products> {
		const { productStatus } = input.search;
		if (productStatus === ProductStatus.DELETE) throw new BadRequestException(Message.NO_DATA_FOUND);

		const match: T = {
			memberId,
			productStatus: productStatus ?? { $ne: ProductStatus.DELETE },
		};
		this.shapeMatchQuery(match, input.search);

		const result = await this.productModel
			.aggregate([
				{ $match: match },
				withoutEmbedding,
				...this.shapeSortStages(input.sort, input.direction),
				{
					$facet: {
						list: [
							{ $skip: (input.page - 1) * input.limit },
							{ $limit: input.limit },
							lookupMember,
							unwindKeepingItem('$memberData'),
						],
						metaCounter: [{ $count: 'total' }],
					},
				},
			])
			.exec();

		if (!result.length) throw new InternalServerErrorException(Message.NO_DATA_FOUND);
		return result[0] as Products;
	}

	public async likeTargetProduct(memberId: ObjectId, likeRefId: ObjectId): Promise<Product> {
		const target = await this.productModel.findOne({ _id: likeRefId, productStatus: ProductStatus.ACTIVE }).exec();
		if (!target) throw new NotFoundException(Message.NO_DATA_FOUND);
		if (memberId.equals(target.memberId)) throw new BadRequestException(Message.NOT_ALLOWED_REQUEST); // D-22

		const input: LikeInput = {
			memberId: memberId,
			likeRefId: likeRefId,
			likeGroup: LikeGroup.PRODUCT,
		};

		//LIKE TOGGLE
		const modifier: number = await this.likeService.toggleLike(input);
		const result = await this.productStatsEditor({ _id: likeRefId, targetKey: 'productLikes', modifier: modifier });

		if (!result) throw new InternalServerErrorException(Message.SOMETHING_WENT_WRONG);
		return withMeLiked(result, input, modifier);
	}

	public async getAllProductsByAdmin(input: AllProductsInquiry): Promise<Products> {
		const { productStatus, productFlagStatus } = input.search;
		const match: T = {};

		if (productStatus) match.productStatus = productStatus;
		// D-55: products saved before the check have no flag field: they count as NONE
		if (productFlagStatus === ProductFlagStatus.NONE) {
			match.productFlagStatus = { $nin: [ProductFlagStatus.FLAGGED, ProductFlagStatus.CLEARED] };
		} else if (productFlagStatus) match.productFlagStatus = productFlagStatus;
		this.shapeMatchQuery(match, input.search);

		const result = await this.productModel
			.aggregate([
				{ $match: match },
				withoutEmbedding,
				...this.shapeSortStages(input.sort, input.direction),
				{
					$facet: {
						list: [
							{ $skip: (input.page - 1) * input.limit },
							{ $limit: input.limit },
							lookupMember,
							unwindKeepingItem('$memberData'),
						],
						metaCounter: [{ $count: 'total' }],
					},
				},
			])
			.exec();
		if (!result.length) throw new InternalServerErrorException(Message.NO_DATA_FOUND);
		return result[0] as Products;
	}

	public async updateProductByAdmin(input: ProductUpdate): Promise<Product> {
		// admins may make the same status changes as the owner (D-29)
		return await this.applyProductUpdate({ _id: input._id }, input);
	}

	/**
	 * D-55: an admin reviewed a FLAGGED product and found it harmless: CLEARED, so the assistant may recommend it again.
	 * Only a FLAGGED product can be cleared; the reasons stay for the record. A later text change checks it again.
	 */
	public async clearProductFlagByAdmin(productId: ObjectId): Promise<Product> {
		const result = await this.productModel
			.findOneAndUpdate(
				{ _id: productId, productFlagStatus: ProductFlagStatus.FLAGGED },
				{ productFlagStatus: ProductFlagStatus.CLEARED },
				{ new: true },
			)
			.exec();
		if (!result) throw new NotFoundException(Message.UPDATE_FAILED);
		return result;
	}

	public async removeProductByAdmin(productId: ObjectId): Promise<Product> {
		const search = {
			_id: productId,
			productStatus: ProductStatus.DELETE,
		};

		const result = await this.productModel.findOneAndDelete(search).exec();
		if (!result) throw new NotFoundException(Message.REMOVE_FAILED);
		return result;
	}

	public async productStatsEditor(input: StatisticModifier): Promise<Product> {
		const { _id, targetKey, modifier } = input;
		const result = await this.productModel
			.findByIdAndUpdate(
				_id,
				{
					$inc: { [targetKey]: modifier },
				},
				{ new: true },
			)
			.exec();

		if (!result) throw new InternalServerErrorException(Message.UPDATE_FAILED);
		return result;
	}

	/**
	 * D-16 visibility of one product: ACTIVE for everyone, PAUSED only for its owner and admins, DELETE for nobody
	 * (admins see deleted products only in getAllProductsByAdmin). Child records (e.g. comments) follow the same rule.
	 */
	public isProductVisible(
		product: Pick<Product, 'productStatus' | 'memberId'>,
		memberId: ObjectId | null,
		memberType: MemberType | null,
	): boolean {
		if (product.productStatus === ProductStatus.ACTIVE) return true;
		if (product.productStatus !== ProductStatus.PAUSED) return false;
		return memberType === MemberType.ADMIN || (!!memberId && memberId.equals(product.memberId));
	}

	/** D-03, the only place it is checked: ONE_TIME / SUBSCRIPTION need a price > 0, FREE / CUSTOM must have none. */
	private checkPricingRule(productPricing: ProductPricing, productPrice: number | null | undefined): void {
		const isPaid = paidProductPricings.includes(productPricing);
		const hasPrice = productPrice !== null && productPrice !== undefined;

		if (isPaid && !(hasPrice && productPrice > 0)) throw new BadRequestException(Message.PRICE_REQUIRED);
		if (!isPaid && hasPrice) throw new BadRequestException(Message.PRICE_NOT_ALLOWED);
	}

	/**
	 * The update shared by updateProduct (search has the owner's memberId) and updateProductByAdmin. A deleted product
	 * is not matched, so it answers like a missing one. The write is pinned to the status that was read and checked,
	 * so a concurrent change (e.g. a second DELETE) matches nothing: memberProducts is decremented once (D-16).
	 */
	private async applyProductUpdate(search: T, input: ProductUpdate): Promise<Product> {
		if (input.productTags) input.productTags = normalizeTags(input.productTags);

		const stored = await this.productModel
			.findOne({ ...search, productStatus: { $ne: ProductStatus.DELETE } })
			.select(
				'productStatus productPricing productPrice productCurrency productTitle productDesc productTags productFlagStatus',
			)
			.lean()
			.exec();
		if (!stored) throw new NotFoundException(Message.UPDATE_FAILED);

		const isDeleting = this.checkStatusChange(stored.productStatus, input.productStatus);
		if (isDeleting) input.deletedAt = moment().toDate();
		const update = await this.shapePricingUpdate(stored, input);
		// D-52: a text change makes the vector stale at once (the reconcile job sees it even if the sync below is lost)
		const textChanged = productTextKeys.some((key) => input[key] !== undefined);
		if (textChanged) Object.assign(update, { embeddingStatus: EmbeddingStatus.PENDING, embeddingAttempts: 0 });
		// D-55: the check runs on the final text (stored values merged with the input); a new text needs a new review
		if (textChanged) {
			const signals = findInjectionSignals([
				input.productTitle ?? stored.productTitle,
				input.productDesc ?? stored.productDesc,
				...(input.productTags ?? stored.productTags ?? []),
			]);
			if (signals.length) Object.assign(update, flaggedFields(signals));
			else if (stored.productFlagStatus && stored.productFlagStatus !== ProductFlagStatus.NONE) {
				update.productFlagStatus = ProductFlagStatus.NONE;
				update.$unset = { ...(update.$unset as object | undefined), productFlagReasons: 1, productFlaggedAt: 1 };
			}
		}

		let result: HydratedDocument<Product> | null;
		try {
			result = await this.productModel
				.findOneAndUpdate({ ...search, productStatus: stored.productStatus }, update, { new: true })
				.exec();
		} catch (err) {
			if (isDuplicateKeyError(err)) throw new ConflictException(Message.USED_PRODUCT_TITLE); // B15
			throw err;
		}
		if (!result) throw new NotFoundException(Message.UPDATE_FAILED); // the status changed since it was read

		// memberProducts counts ACTIVE + PAUSED: only a change to DELETE decrements it, pause/resume don't (D-16)
		if (isDeleting) {
			await this.memberService.memberStatsEditor({
				_id: result.memberId,
				targetKey: 'memberProducts',
				modifier: -1,
			});
		}
		if (textChanged && !isDeleting) this.embeddingQueue.requestSync(EmbeddingKind.PRODUCT, result._id);
		return result;
	}

	/**
	 * D-16 / D-29 status changes: ACTIVE <-> PAUSED, ACTIVE | PAUSED -> DELETE; DELETE is final. The same status (or
	 * none) is no change. Returns whether the product is being deleted.
	 */
	private checkStatusChange(current: ProductStatus, next: ProductStatus | undefined): boolean {
		if (next === undefined || next === current) return false;

		const isAllowed =
			(current === ProductStatus.ACTIVE && next === ProductStatus.PAUSED) ||
			(current === ProductStatus.PAUSED && next === ProductStatus.ACTIVE) ||
			(current !== ProductStatus.DELETE && next === ProductStatus.DELETE);
		if (!isAllowed) throw new BadRequestException(Message.INVALID_PRODUCT_STATUS_CHANGE);
		return next === ProductStatus.DELETE;
	}

	/**
	 * Checks D-03 on the final pricing/price of an update (stored values merged with the input) and returns the update.
	 * A price left out is kept, except that switching to FREE / CUSTOM clears it; no price is stored as $unset, not null.
	 * D-65: the final price in the final currency gets its USD value again (whole numbers for UZS).
	 */
	private async shapePricingUpdate(
		stored: Pick<Product, 'productPricing' | 'productPrice' | 'productCurrency'>,
		input: ProductUpdate,
	): Promise<UpdateQuery<Product>> {
		const finalPricing = input.productPricing ?? stored.productPricing;
		const isPaid = paidProductPricings.includes(finalPricing);
		let finalPrice: number | null | undefined;
		if (input.productPrice !== undefined) finalPrice = input.productPrice;
		else finalPrice = isPaid ? stored.productPrice : null;

		this.checkPricingRule(finalPricing, finalPrice);

		const finalCurrency = input.productCurrency ?? stored.productCurrency ?? Currency.USD;
		checkCurrencyAmount(finalPrice, finalCurrency);

		const update: UpdateQuery<Product> = { ...input };
		if (finalPrice === null || finalPrice === undefined) {
			delete update.productPrice;
			update.$unset = { productPrice: 1, productPriceUsd: 1 };
			return update;
		}
		const productPriceUsd = toUsd(finalPrice, finalCurrency, await this.exchangeRate.usdUzs());
		if (productPriceUsd === null) update.$unset = { productPriceUsd: 1 };
		else update.productPriceUsd = productPriceUsd;
		return update;
	}
}

/** D-55: the fields of a product whose text matched the prompt-injection rules. */
const flaggedFields = (reasons: string[]) => ({
	productFlagStatus: ProductFlagStatus.FLAGGED,
	productFlagReasons: reasons,
	productFlaggedAt: new Date(),
});
