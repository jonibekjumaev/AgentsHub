import { INestApplicationContext } from '@nestjs/common';
import { MongooseModule, getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { Model, Types } from 'mongoose';
import { ExchangeRateJob } from '../../agentshub-batch/src/exchange-rate.job';
import { ExchangeRateModule } from '../src/components/exchange-rate/exchange-rate.module';
import { ExchangeRateService } from '../src/components/exchange-rate/exchange-rate.service';
import BriefSchema from '../src/schemas/Brief.model';
import ExchangeRateSchema from '../src/schemas/ExchangeRate.model';
import ProductSchema from '../src/schemas/Product.model';

/**
 * D-65 on a real mongod: the update pipelines that set USD values, the backfill at API start and the batch's rate job
 * (with a fake bank). Its own database, so the API smoke suite's counts never see these documents.
 */
const uri = process.env.MONGODB_DEV!.replace(/\/[^/?]*(\?|$)/, '/agentsHubMoney$1');

describe('money (D-65, e2e)', () => {
	let app: INestApplicationContext;
	let products: Model<Record<string, unknown>>;
	let briefs: Model<Record<string, unknown>>;
	let job: ExchangeRateJob;

	const bank = (body: unknown, ok = true) =>
		jest.fn().mockResolvedValue({ ok, status: ok ? 200 : 503, json: () => Promise.resolve(body) });
	const product = (fields: Record<string, unknown>) =>
		products.collection.insertOne({
			memberId: new Types.ObjectId(),
			productTitle: `P ${new Types.ObjectId().toHexString()}`,
			productCategory: 'SALES',
			productPricing: 'ONE_TIME',
			productDesc: 'A product for the money e2e suite.',
			...fields,
		});
	const usdOf = async (id: Types.ObjectId) =>
		((await products.collection.findOne({ _id: id })) as Record<string, unknown>).productPriceUsd;

	beforeAll(async () => {
		const moduleRef = await Test.createTestingModule({
			imports: [
				MongooseModule.forRoot(uri),
				MongooseModule.forFeature([
					{ name: 'ExchangeRate', schema: ExchangeRateSchema },
					{ name: 'Product', schema: ProductSchema },
					{ name: 'Brief', schema: BriefSchema },
				]),
				ExchangeRateModule,
			],
			providers: [ExchangeRateJob],
		}).compile();
		app = moduleRef;
		products = app.get(getModelToken('Product'));
		briefs = app.get(getModelToken('Brief'));
		job = app.get(ExchangeRateJob);
		await products.db.dropDatabase();
	});

	afterAll(async () => {
		await products?.db.dropDatabase();
		await app?.close();
	});

	it('at start, gives documents saved before D-65 the USD currency and their USD value', async () => {
		const old = await product({ productPrice: 49 });
		const free = await product({ productPricing: 'FREE' });
		const brief = await briefs.collection.insertOne({ briefTitle: 'Old brief', briefBudget: 300 });

		await app.get(ExchangeRateService).onApplicationBootstrap();

		const stored = await products.collection.findOne({ _id: old.insertedId });
		expect(stored).toMatchObject({ productCurrency: 'USD', productPriceUsd: 49 });
		expect(await products.collection.findOne({ _id: free.insertedId })).toMatchObject({ productCurrency: 'USD' });
		expect(await usdOf(free.insertedId)).toBeUndefined();
		expect(await briefs.collection.findOne({ _id: brief.insertedId })).toMatchObject({
			briefCurrency: 'USD',
			briefBudgetUsd: 300,
		});
	});

	it('without any rate, a UZS amount has no USD value, and a failed bank call stores nothing', async () => {
		const uzs = await product({ productPrice: 600_000, productCurrency: 'UZS' });
		job.fetcher = bank(null, false);

		expect(await job.sync()).toMatchObject({ source: 'none', rate: null });
		expect(await usdOf(uzs.insertedId)).toBeUndefined();
	});

	it("stores the bank's rate and sets every UZS amount's USD value at it", async () => {
		const uzs = await product({ productPrice: 600_000, productCurrency: 'UZS' });
		const usd = await product({ productPrice: 49, productCurrency: 'USD' });
		job.fetcher = bank([
			{ Ccy: 'EUR', Rate: '13754.18', Nominal: '1', Date: '06.12.2026' },
			{ Ccy: 'USD', Rate: '12000.00', Nominal: '1', Date: '06.12.2026' },
		]);

		expect(await job.sync()).toMatchObject({ source: 'cbu', rate: 12000, rateDate: '2026-12-06' });
		expect(await usdOf(uzs.insertedId)).toBe(50);
		expect(await usdOf(usd.insertedId)).toBe(49);
	});

	it('keeps the stored rate when the bank answers nonsense, and applies it', async () => {
		const later = await product({ productPrice: 240_000, productCurrency: 'UZS' });
		job.fetcher = bank([{ Ccy: 'USD', Rate: '12.5', Nominal: '1', Date: '07.12.2026' }]);

		expect(await job.sync()).toMatchObject({ source: 'stored', rate: 12000, rateDate: '2026-12-06' });
		expect(await usdOf(later.insertedId)).toBe(20);
	});

	it('the API reads the stored rate', async () => {
		const service = app.get(ExchangeRateService);
		service.forget();
		expect(await service.usdUzs()).toBe(12000);
	});
});
