import { Schema } from 'mongoose';

/**
 * D-65: the latest USD → UZS rate of the Central Bank of Uzbekistan, written by the batch once a day. One document per
 * pair. `rate` is UZS per 1 USD; `rateDate` is the day the bank set it (YYYY-MM-DD).
 */
const ExchangeRateSchema = new Schema(
	{
		pair: {
			type: String,
			required: true,
		},

		rate: {
			type: Number,
			required: true,
		},

		rateDate: {
			type: String,
			required: true,
		},
	},
	{ timestamps: true, collection: 'exchangeRates' },
);

ExchangeRateSchema.index({ pair: 1 }, { unique: true });

export default ExchangeRateSchema;
