import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
	assistantCandidateCount,
	assistantCandidatePool,
	assistantQualityWeight,
	assistantSummaryLength,
	assistantTagLimit,
	rankFusionK,
} from '../../libs/config';
import { Currency } from '../../libs/enums/currency.enum';
import { EmbeddingKind } from '../../libs/enums/embedding.enum';
import { ProductFlagStatus, ProductPricing, ProductStatus } from '../../libs/enums/product.enum';
import { findInjectionSignals } from '../../libs/prompt-injection';
import type { ObjectId } from '../../libs/types/common';
import { categoryWords } from '../embedding/embedding-text';
import { HybridSearchService } from '../embedding/hybrid-search.service';

/**
 * One agent as the assistant sees it (D-54). Every number comes from the database; the description is only a
 * shortened summary. The prompt (R3) shows these fields, and the answer check (R4) accepts only these ids.
 */
export type AssistantCandidate = {
	id: string;
	title: string;
	/** In words ("customer support"), as in the embedding text. */
	category: string;
	pricing: ProductPricing;
	price: number | null;
	/** D-65: the currency of price, as the creator wrote it. */
	currency: Currency;
	tags: string[];
	summary: string;
	likes: number;
	views: number;
	/** The nightly score (D-17); 0 = not ranked yet. */
	rank: number;
};

type CandidateDoc = {
	_id: ObjectId;
	productTitle: string;
	productCategory: string;
	productPricing: ProductPricing;
	productPrice?: number | null;
	productCurrency?: Currency;
	productTags?: string[] | null;
	productDesc: string;
	productLikes?: number;
	productViews?: number;
	productRank?: number;
};

/** Whitespace collapsed, cut at a word boundary with "…" when longer than `max`. */
export const summarize = (text: string, max = assistantSummaryLength): string => {
	const flat = text.replace(/\s+/g, ' ').trim();
	if (flat.length <= max) return flat;
	const cut = flat.slice(0, max);
	const lastSpace = cut.lastIndexOf(' ');
	return `${(lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
};

/**
 * D-54: the order among the candidates, decided in code, not by the model. `relevance` is the RRF weight of the
 * hybrid position (1 / (k + position)); the stored rank lifts it by up to `weight` (relative to the best rank among the
 * candidates). Ties keep the hybrid order. Pure, so it is tested on its own and tuned in R8.
 */
export const orderCandidates = <C extends { rank: number }>(
	inHybridOrder: C[],
	weight = assistantQualityWeight,
	k = rankFusionK,
): C[] => {
	const bestRank = Math.max(0, ...inHybridOrder.map((candidate) => candidate.rank));
	return inHybridOrder
		.map((candidate, position) => {
			const quality = bestRank > 0 ? Math.max(0, candidate.rank) / bestRank : 0;
			return { candidate, position, score: (1 / (k + position + 1)) * (1 + weight * quality) };
		})
		.sort((a, b) => b.score - a.score || a.position - b.position)
		.map((entry) => entry.candidate);
};

/**
 * R1 (D-54): the agents the assistant may recommend for a question. Hybrid search (meaning + words, D-53) over ACTIVE
 * products picks the pool; the pool is loaded with only the fields the prompt needs, ordered by `orderCandidates`, and
 * cut to `assistantCandidateCount`. An empty list means no search could answer: the assistant then says it found none.
 */
@Injectable()
export class AssistantRetriever {
	constructor(
		@InjectModel('Product') private readonly productModel: Model<unknown>,
		private readonly hybridSearch: HybridSearchService,
	) {}

	public async retrieve(question: string): Promise<AssistantCandidate[]> {
		const filter = { productStatus: ProductStatus.ACTIVE };
		const ranked = await this.hybridSearch.rankedIds(EmbeddingKind.PRODUCT, question, filter);
		const pool = (ranked ?? []).slice(0, assistantCandidatePool);
		if (!pool.length) return [];

		const docs = await this.productModel
			.find(
				// D-55: a FLAGGED product stays in the catalog but out of the assistant until an admin clears it
				{ _id: { $in: pool }, ...filter, productFlagStatus: { $ne: ProductFlagStatus.FLAGGED } },
				{
					productTitle: 1,
					productCategory: 1,
					productPricing: 1,
					productPrice: 1,
					productCurrency: 1,
					productTags: 1,
					productDesc: 1,
					productLikes: 1,
					productViews: 1,
					productRank: 1,
				},
			)
			.lean<CandidateDoc[]>()
			.exec();

		// back into the hybrid order ($in returns them in any order); a product paused meanwhile is simply missing
		const byId = new Map(docs.map((doc) => [String(doc._id), doc]));
		const inHybridOrder = pool
			.map((id) => byId.get(String(id)))
			.filter((doc): doc is CandidateDoc => doc !== undefined)
			// D-60: the D-55 check again, with today's rules: a product saved before a rule existed is not FLAGGED yet
			.filter((doc) => !findInjectionSignals([doc.productTitle, doc.productDesc, ...(doc.productTags ?? [])]).length)
			.map(toCandidate);

		return orderCandidates(inHybridOrder).slice(0, assistantCandidateCount);
	}
}

const toCandidate = (doc: CandidateDoc): AssistantCandidate => ({
	id: String(doc._id),
	title: doc.productTitle.trim(),
	category: categoryWords(doc.productCategory),
	pricing: doc.productPricing,
	price: doc.productPrice ?? null,
	currency: doc.productCurrency ?? Currency.USD,
	tags: (doc.productTags ?? []).slice(0, assistantTagLimit),
	summary: summarize(doc.productDesc),
	likes: doc.productLikes ?? 0,
	views: doc.productViews ?? 0,
	rank: doc.productRank ?? 0,
});
