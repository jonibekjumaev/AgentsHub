import type { Model } from 'mongoose';
import { Currency } from '../../libs/enums/currency.enum';

/** D-65: the money fields whose USD value is stored for comparing (filter, sort, total). Offers are not compared. */
export const USD_VALUE_FIELDS = [
	{ model: 'Product', amount: 'productPrice', currency: 'productCurrency', usd: 'productPriceUsd' },
	{ model: 'Brief', amount: 'briefBudget', currency: 'briefCurrency', usd: 'briefBudgetUsd' },
] as const;

/** The models a refresh writes to, by name. */
export type UsdValueModels = Record<(typeof USD_VALUE_FIELDS)[number]['model'], Model<unknown>>;

/**
 * D-65: makes every stored USD value match its amount, in one update per collection (an update pipeline, MongoDB
 * 4.2+). USD amounts get their own value. UZS amounts get the value at `usdUzs`, or, without a rate, keep what they
 * have. Called with the new rate by the batch's rate job, and without one at API start to fill in documents saved
 * before D-65. Returns how many documents changed per model.
 */
export const refreshUsdValues = async (
	models: UsdValueModels,
	usdUzs: number | null,
): Promise<Record<string, number>> => {
	const changed: Record<string, number> = {};
	for (const field of USD_VALUE_FIELDS) {
		const amount = `$${field.amount}`;
		const uzsValue = usdUzs ? { $round: [{ $divide: [amount, usdUzs] }, 2] } : `$${field.usd}`;
		const result = await models[field.model].updateMany(
			usdUzs
				? { [field.amount]: { $type: 'number' } }
				: // without a rate only USD amounts whose value is missing or stale
					{
						[field.amount]: { $type: 'number' },
						[field.currency]: { $ne: Currency.UZS },
						$expr: { $ne: [`$${field.usd}`, amount] },
					},
			[{ $set: { [field.usd]: { $cond: [{ $eq: [`$${field.currency}`, Currency.UZS] }, uzsValue, amount] } } }],
		);
		changed[field.model] = result.modifiedCount;
	}
	return changed;
};
