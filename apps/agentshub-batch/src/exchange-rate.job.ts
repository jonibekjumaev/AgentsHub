import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { USD_UZS } from '../../agentshub-api/src/components/exchange-rate/exchange-rate.service';
import { refreshUsdValues } from '../../agentshub-api/src/components/exchange-rate/usd-values';
import { USD_UZS_RANGE } from '../../agentshub-api/src/libs/money';

/** D-65: the Central Bank of Uzbekistan's rates of the day, all currencies, as JSON (public, no key). */
export const CBU_RATES_URL = 'https://cbu.uz/uz/arkhiv-kursov-valyut/json/';
const CBU_TIMEOUT_MS = 15_000;

/** The bank's date ("06.12.2026" or "2026-12-06") as YYYY-MM-DD; null when it is neither. */
const toIsoDate = (value: unknown): string | null => {
	const text = typeof value === 'string' ? value : '';
	const dotted = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(text);
	if (dotted) return `${dotted[3]}-${dotted[2]}-${dotted[1]}`;
	return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null;
};

/**
 * The USD row of the bank's answer: UZS per 1 USD (Rate / Nominal) and its date. null when the answer is not the
 * expected list, has no USD row, or the rate is outside USD_UZS_RANGE: a broken answer never becomes the rate.
 */
export const parseCbuUsd = (body: unknown, today: string): { rate: number; rateDate: string } | null => {
	if (!Array.isArray(body)) return null;
	const row = (body as Array<Record<string, unknown>>).find((item) => item?.Ccy === 'USD');
	if (!row) return null;
	const rate = Number(row.Rate) / (Number(row.Nominal) || 1);
	if (!Number.isFinite(rate) || rate < USD_UZS_RANGE.min || rate > USD_UZS_RANGE.max) return null;
	return { rate, rateDate: toIsoDate(row.Date) ?? today };
};

export type RateSyncReport = {
	/** Where the rate used came from: today's answer, the last stored one, or none at all. */
	source: 'cbu' | 'stored' | 'none';
	rate: number | null;
	rateDate: string | null;
	updated: Record<string, number>;
};

/**
 * D-65: once a day, the bank's USD → UZS rate is stored and every UZS amount gets its USD value at it. If the bank
 * can't be reached or answers something unexpected, the last stored rate is kept and applied (so amounts saved
 * before any rate get one as soon as a rate exists); nothing is ever set from a guess.
 */
@Injectable()
export class ExchangeRateJob {
	private readonly logger = new Logger(ExchangeRateJob.name);

	/** Swapped in tests; the global fetch of Node 18+ otherwise. */
	public fetcher: (url: string, init: RequestInit) => Promise<Pick<Response, 'ok' | 'status' | 'json'>> = (url, init) =>
		fetch(url, init);

	constructor(
		@InjectModel('ExchangeRate') private readonly rateModel: Model<{ pair: string; rate: number; rateDate: string }>,
		@InjectModel('Product') private readonly productModel: Model<unknown>,
		@InjectModel('Brief') private readonly briefModel: Model<unknown>,
	) {}

	public async sync(now = new Date()): Promise<RateSyncReport> {
		const today = now.toISOString().slice(0, 10);
		let fresh: { rate: number; rateDate: string } | null = null;
		try {
			const response = await this.fetcher(CBU_RATES_URL, { signal: AbortSignal.timeout(CBU_TIMEOUT_MS) });
			if (!response.ok) throw new Error(`CBU ${response.status}`);
			fresh = parseCbuUsd(await response.json(), today);
			if (!fresh) throw new Error('CBU: no plausible USD rate in the answer');
		} catch (err) {
			this.logger.warn(`keeping the stored rate: ${err instanceof Error ? err.message : String(err)}`);
		}

		if (fresh) {
			await this.rateModel.updateOne({ pair: USD_UZS }, { $set: fresh }, { upsert: true }).exec();
		}
		const stored = fresh ?? (await this.rateModel.findOne({ pair: USD_UZS }).lean().exec());
		const models = { Product: this.productModel, Brief: this.briefModel };
		if (!stored) return { source: 'none', rate: null, rateDate: null, updated: await refreshUsdValues(models, null) };

		return {
			source: fresh ? 'cbu' : 'stored',
			rate: stored.rate,
			rateDate: stored.rateDate,
			updated: await refreshUsdValues(models, stored.rate),
		};
	}
}
