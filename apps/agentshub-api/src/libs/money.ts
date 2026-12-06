import { BadRequestException } from '@nestjs/common';
import { Currency } from './enums/currency.enum';
import { Message } from './enums/common.enum';

/**
 * D-65: every price, budget and offer keeps the currency it was written in, and the site shows it that way. Lists
 * that compare amounts (price filter, price and budget sorting, the open-budget total) compare their USD value,
 * stored next to the amount: the same number for USD, the amount at the Central Bank rate for UZS.
 */

/** Plausible UZS per USD: a rate outside this range is a broken response, never stored (D-65). */
export const USD_UZS_RANGE = { min: 1_000, max: 100_000 } as const;

const round2 = (value: number): number => Math.round(value * 100) / 100;

/**
 * The USD value of an amount: the amount itself for USD; for UZS the amount at `usdUzs` (UZS per USD), or null when
 * there is no rate yet (the list then sorts it last until the batch sets the rate, D-65). null for no amount.
 */
export const toUsd = (amount: number | null | undefined, currency: Currency, usdUzs: number | null): number | null => {
	if (amount === null || amount === undefined) return null;
	if (currency === Currency.USD) return amount;
	return usdUzs ? round2(amount / usdUzs) : null;
};

/** UZS has no fractional unit in use: an amount in UZS must be a whole number. */
export const checkCurrencyAmount = (amount: number | null | undefined, currency: Currency): void => {
	if (currency === Currency.UZS && typeof amount === 'number' && !Number.isInteger(amount)) {
		throw new BadRequestException(Message.UZS_WHOLE_NUMBER);
	}
};
