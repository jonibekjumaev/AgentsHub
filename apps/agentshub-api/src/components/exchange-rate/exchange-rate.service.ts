import { Injectable, OnApplicationBootstrap } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { Currency } from '../../libs/enums/currency.enum';
import { refreshUsdValues } from './usd-values';

/** D-65: the pair stored in exchangeRates; the batch writes it, the API reads it. */
export const USD_UZS = 'USD_UZS';

/** How long the API keeps the rate in memory: it changes once a day, a write may use a rate a few minutes old. */
const RATE_TTL_MS = 10 * 60 * 1000;

/**
 * D-65: the USD → UZS rate for the USD value of a new or changed amount. Reads the batch's latest rate; null until
 * the batch has stored one (a UZS amount then has no USD value until the next rate job).
 */
@Injectable()
export class ExchangeRateService implements OnApplicationBootstrap {
	private cached: { rate: number | null; until: number } | null = null;

	constructor(
		@InjectModel('ExchangeRate') private readonly rateModel: Model<{ pair: string; rate: number }>,
		@InjectModel('Product') private readonly productModel: Model<unknown>,
		@InjectModel('Brief') private readonly briefModel: Model<unknown>,
		@InjectModel('Offer') private readonly offerModel: Model<unknown>,
	) {}

	/** UZS per 1 USD, or null before the first rate. */
	public async usdUzs(): Promise<number | null> {
		const now = Date.now();
		if (this.cached && this.cached.until > now) return this.cached.rate;
		const doc = await this.rateModel.findOne({ pair: USD_UZS }).select('rate').lean().exec();
		this.cached = { rate: doc?.rate ?? null, until: now + RATE_TTL_MS };
		return this.cached.rate;
	}

	/** After the batch stores a new rate in the same process (batch:run), so the next read is not the cached one. */
	public forget(): void {
		this.cached = null;
	}

	/**
	 * D-65: documents saved before currencies existed get USD, and USD amounts get their USD value, so the lists can
	 * compare them at once. Only documents missing a field are touched, so a later start changes nothing.
	 */
	public async onApplicationBootstrap(): Promise<void> {
		const missing = (field: string) => ({ [field]: { $exists: false } });
		await Promise.all([
			this.productModel.updateMany(missing('productCurrency'), { $set: { productCurrency: Currency.USD } }),
			this.briefModel.updateMany(missing('briefCurrency'), { $set: { briefCurrency: Currency.USD } }),
			this.offerModel.updateMany(missing('offerCurrency'), { $set: { offerCurrency: Currency.USD } }),
		]);
		await refreshUsdValues({ Product: this.productModel, Brief: this.briefModel }, null);
	}
}
