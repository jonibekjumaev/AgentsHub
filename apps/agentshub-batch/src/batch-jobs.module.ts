import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { BatchService } from './batch.service';
import MemberSchema from '../../agentshub-api/src/schemas/Member.model';
import ProductSchema from '../../agentshub-api/src/schemas/Product.model';
import OfferSchema from '../../agentshub-api/src/schemas/Offer.model';
import BriefSchema from '../../agentshub-api/src/schemas/Brief.model';
import ExchangeRateSchema from '../../agentshub-api/src/schemas/ExchangeRate.model';
import AssistantLogSchema from '../../agentshub-api/src/schemas/AssistantLog.model';
import { TelegramAlert } from '../../agentshub-api/src/libs/telegram-alert';
import { AssistantDigestJob } from './assistant-digest.job';
import { ExchangeRateJob } from './exchange-rate.job';
import { EmbeddingSyncService } from '../../agentshub-api/src/components/embedding/embedding-sync.service';
import { embeddingProvider } from '../../agentshub-api/src/components/embedding/embedding.module';

/**
 * The ranking, offer-expiry, embedding (D-52), exchange-rate (D-65) and assistant digest (D-73) jobs without the scheduler: used by AgentsHubBatchModule (crons) and by `npm run batch:run`
 * (scripts/run-batch.ts), which runs a job once by hand.
 */
@Module({
	imports: [
		MongooseModule.forFeature([{ name: 'Product', schema: ProductSchema }]),
		MongooseModule.forFeature([{ name: 'Member', schema: MemberSchema }]),
		MongooseModule.forFeature([
			{ name: 'Offer', schema: OfferSchema },
			{ name: 'Brief', schema: BriefSchema },
			{ name: 'ExchangeRate', schema: ExchangeRateSchema },
			{ name: 'AssistantLog', schema: AssistantLogSchema },
		]),
	],
	providers: [
		BatchService,
		embeddingProvider,
		EmbeddingSyncService,
		ExchangeRateJob,
		TelegramAlert,
		AssistantDigestJob,
	],
	exports: [BatchService, EmbeddingSyncService, ExchangeRateJob, AssistantDigestJob],
})
export class BatchJobsModule {}
