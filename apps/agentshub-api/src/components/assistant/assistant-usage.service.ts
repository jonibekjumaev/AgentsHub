import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';

/** `YYYY-MM-DD` of `now` in UTC: the limits reset at 00:00 UTC (09:00 in Korea and 05:00 in Uzbekistan). */
export const usageDay = (now: Date): string => now.toISOString().slice(0, 10);

/** A day's documents are kept one more day, then the TTL index removes them. */
const expiryFor = (now: Date): Date => {
	const nextDay = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 2);
	return new Date(nextDay);
};

const isDuplicateKey = (err: unknown): boolean =>
	typeof err === 'object' && err !== null && (err as { code?: unknown }).code === 11000;

export type UsageResult = { allowed: boolean; used: number };

/**
 * D-54: daily counters for the assistant's limits. `consume` is one atomic database step: the counter goes up only
 * while it is below the limit, so two requests at once can never both take the last question.
 */
@Injectable()
export class AssistantUsageService {
	constructor(@InjectModel('AssistantUsage') private readonly usageModel: Model<unknown>) {}

	/**
	 * Takes one from today's allowance of `key`. The filter `count < limit` with upsert:
	 * - below the limit: the counter goes up (or a new day's document starts at 1);
	 * - at the limit: no document matches, the upsert tries to insert today's _id again, and MongoDB refuses the
	 *   duplicate (E11000): the allowance is used up.
	 * Two first requests of a day can race on the insert; the loser retries once and then counts normally.
	 */
	public async consume(key: string, limit: number, now: Date = new Date()): Promise<UsageResult> {
		const _id = `${usageDay(now)}|${key}`;
		for (let attempt = 0; attempt < 2; attempt++) {
			try {
				const doc = await this.usageModel
					.findOneAndUpdate(
						{ _id, count: { $lt: limit } },
						{ $inc: { count: 1 }, $setOnInsert: { expiresAt: expiryFor(now) } },
						{ upsert: true, new: true },
					)
					.lean<{ count: number }>()
					.exec();
				return { allowed: true, used: doc?.count ?? 1 };
			} catch (err) {
				if (!isDuplicateKey(err)) throw err;
			}
		}
		return { allowed: false, used: limit };
	}

	/**
	 * Takes `amount` from today's allowance of `key` at once (D-56: spoken characters), or nothing when it does not
	 * fit: the same atomic upsert as `consume`, filtered on `count <= limit - amount`.
	 */
	public async consumeAmount(key: string, amount: number, limit: number, now: Date = new Date()): Promise<UsageResult> {
		// an insert ignores the count filter, so an amount over the whole limit must be refused here
		if (amount > limit) return { allowed: false, used: limit };
		const _id = `${usageDay(now)}|${key}`;
		for (let attempt = 0; attempt < 2; attempt++) {
			try {
				const doc = await this.usageModel
					.findOneAndUpdate(
						{ _id, count: { $lte: limit - amount } },
						{ $inc: { count: amount }, $setOnInsert: { expiresAt: expiryFor(now) } },
						{ upsert: true, new: true },
					)
					.lean<{ count: number }>()
					.exec();
				return { allowed: true, used: doc?.count ?? amount };
			} catch (err) {
				if (!isDuplicateKey(err)) throw err;
			}
		}
		return { allowed: false, used: limit };
	}

	/** How many `key` used today, without taking any (an answer from the cache costs nothing). */
	public async used(key: string, now: Date = new Date()): Promise<number> {
		const doc = await this.usageModel
			.findById(`${usageDay(now)}|${key}`, { count: 1 })
			.lean<{ count: number }>()
			.exec();
		return doc?.count ?? 0;
	}
}
