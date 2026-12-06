import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import BriefSchema from '../../schemas/Brief.model';
import ExchangeRateSchema from '../../schemas/ExchangeRate.model';
import OfferSchema from '../../schemas/Offer.model';
import ProductSchema from '../../schemas/Product.model';
import { ExchangeRateService } from './exchange-rate.service';

/** D-65: the stored USD → UZS rate and the USD values of amounts. */
@Module({
	imports: [
		MongooseModule.forFeature([
			{ name: 'ExchangeRate', schema: ExchangeRateSchema },
			{ name: 'Product', schema: ProductSchema },
			{ name: 'Brief', schema: BriefSchema },
			{ name: 'Offer', schema: OfferSchema },
		]),
	],
	providers: [ExchangeRateService],
	exports: [ExchangeRateService],
})
export class ExchangeRateModule {}
