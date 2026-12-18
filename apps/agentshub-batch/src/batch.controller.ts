import { Controller, Get, Logger } from '@nestjs/common';
import { BatchService } from './batch.service';
import { Cron, Timeout } from '@nestjs/schedule';
import { EmbeddingSyncService } from '../../agentshub-api/src/components/embedding/embedding-sync.service';
import { ExchangeRateJob } from './exchange-rate.job';
import { AssistantDigestJob } from './assistant-digest.job';
import {
	BATCH_ASSISTANT_DIGEST,
	BATCH_EMBEDDINGS,
	BATCH_EXCHANGE_RATE,
	BATCH_EXPIRE_OFFERS,
	BATCH_NIGHTLY_JOB,
	BATCH_ROLLBACK,
	BATCH_TOP_CREATORS,
	BATCH_TOP_PRODUCTS,
} from './libs/config';

@Controller()
export class BatchController {
	private logger: Logger = new Logger(BatchController.name);

	private embeddingsRunning = false;

	constructor(
		private readonly batchService: BatchService,
		private readonly embeddingSync: EmbeddingSyncService,
		private readonly exchangeRate: ExchangeRateJob,
		private readonly assistantDigest: AssistantDigestJob,
	) {}

	/** D-65: also the rate right after start, so a new server does not wait for the first morning run. */
	@Timeout(1000)
	async handleTimeout() {
		this.logger.debug('BATCH SERVER READY!');
		// tests boot the batch too, and must not call the bank
		if (process.env.NODE_ENV !== 'test') await this.batchExchangeRate();
	}

	/**
	 * D-65: the Central Bank's USD → UZS rate, and every UZS amount's USD value at it. The bank publishes the day's rate
	 * in the morning (Tashkent, UTC+5); 06:15 UTC is after it. A failure keeps the stored rate (ExchangeRateJob).
	 */
	@Cron('00 15 06 * * *', { name: BATCH_EXCHANGE_RATE })
	public async batchExchangeRate() {
		try {
			const report = await this.exchangeRate.sync();
			this.logger.debug(JSON.stringify(report), BATCH_EXCHANGE_RATE);
		} catch (err) {
			this.logger.error(err, BATCH_EXCHANGE_RATE);
		}
	}

	/**
	 * D-73: yesterday's AI assistant questions and answers, as a file to the owner's Telegram, at 08:00 Tashkent
	 * (03:00 UTC), when the day is over and the owner is up.
	 */
	@Cron('00 00 03 * * *', { name: BATCH_ASSISTANT_DIGEST })
	public async batchAssistantDigest() {
		try {
			const report = await this.assistantDigest.run();
			this.logger.debug(JSON.stringify(report), BATCH_ASSISTANT_DIGEST);
		} catch (err) {
			this.logger.error(err, BATCH_ASSISTANT_DIGEST);
		}
	}

	/** Hammasini bittada yozish xatolikni oldini olish uchun!
	 * One job runs the steps in order, each after the previous one has finished: the ranking steps only rank
	 * documents whose rank is 0, so they must never start before the rollback is done. A failed step stops the rest.
	 */
	@Cron('00 00 01 * * *', { name: BATCH_NIGHTLY_JOB })
	public async batchNightly() {
		try {
			await this.runStep(BATCH_ROLLBACK, () => this.batchService.batchRollback());
			await this.runStep(BATCH_TOP_PRODUCTS, () => this.batchService.batchProducts());
			await this.runStep(BATCH_TOP_CREATORS, () => this.batchService.batchCreators());
		} catch {
			this.logger.error('STOPPED: a step failed, the next steps were skipped', BATCH_NIGHTLY_JOB);
		}
	}

	/**
	 * D-48: its own job, not a step of the nightly ranking: a ranking failure must not leave offers unexpired, and the
	 * other way round. Reads never depend on it (an offer past its expiry is answered as EXPIRED), so once a day is enough.
	 */
	@Cron('00 30 01 * * *', { name: BATCH_EXPIRE_OFFERS })
	public async batchExpireOffers() {
		try {
			await this.runStep(BATCH_EXPIRE_OFFERS, () => this.batchService.expireOffers());
		} catch {
			// already logged by runStep; the next run picks the offers up again
		}
	}

	/**
	 * D-52: the reconcile job. Every 5 minutes, vectors for whatever has none that matches its text: new documents whose
	 * background sync was lost, failures to retry, documents from before D-52 (the backfill), a changed model. A run
	 * that is still going when the next one is due is not started twice. Without VOYAGE_API_KEY it does nothing.
	 */
	@Cron('00 */5 * * * *', { name: BATCH_EMBEDDINGS })
	public async batchEmbeddings() {
		if (this.embeddingsRunning) return;
		this.embeddingsRunning = true;
		try {
			const reports = await this.embeddingSync.syncPending();
			const total = Object.values(reports).reduce((sum, report) => sum + report.embedded + report.failed, 0);
			if (total) this.logger.debug(JSON.stringify(reports), BATCH_EMBEDDINGS);
		} catch (err) {
			this.logger.error(err, BATCH_EMBEDDINGS);
		} finally {
			this.embeddingsRunning = false;
		}
	}

	/** Logs the step under its own context; a failure is logged there too and stops the nightly job. */
	private async runStep(context: string, step: () => Promise<unknown>): Promise<void> {
		this.logger.debug('EXECUTED', context);
		try {
			await step();
		} catch (err) {
			this.logger.error(err, context);
			throw err;
		}
	}

	@Get()
	getHello(): string {
		return this.batchService.getHello();
	}
}
