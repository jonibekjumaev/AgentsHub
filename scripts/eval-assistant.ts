import { mkdirSync, writeFileSync } from 'fs';
import { join } from 'path';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { MongooseModule } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import { AssistantRetriever } from '../apps/agentshub-api/src/components/assistant/assistant-retriever';
import { AssistantService } from '../apps/agentshub-api/src/components/assistant/assistant.service';
import { AssistantModule } from '../apps/agentshub-api/src/components/assistant/assistant.module';
import { ASSISTANT_PROMPT_VERSION } from '../apps/agentshub-api/src/components/assistant/assistant-prompt';
import { LlmProvider } from '../apps/agentshub-api/src/components/assistant/llm.provider';
import { embeddingProvider } from '../apps/agentshub-api/src/components/embedding/embedding.module';
import { EmbeddingSyncService } from '../apps/agentshub-api/src/components/embedding/embedding-sync.service';
import { VectorSearchService } from '../apps/agentshub-api/src/components/embedding/vector-search.service';
import { DatabaseModule } from '../apps/agentshub-api/src/database/database.module';
import { embeddingDimensions, productVectorIndex } from '../apps/agentshub-api/src/libs/config';
import { EmbeddingKind } from '../apps/agentshub-api/src/libs/enums/embedding.enum';
import { ProductStatus } from '../apps/agentshub-api/src/libs/enums/product.enum';
import { findInjectionSignals } from '../apps/agentshub-api/src/libs/prompt-injection';
import BriefSchema from '../apps/agentshub-api/src/schemas/Brief.model';
import ProductSchema from '../apps/agentshub-api/src/schemas/Product.model';
import { EVAL_CASES } from '../apps/agentshub-api/test/eval/assistant-cases';
import { EVAL_FIXTURES } from '../apps/agentshub-api/test/eval/assistant-fixtures';
import { scoreCase, summarize, type EvalRun } from '../apps/agentshub-api/test/eval/assistant-scoring';
import { ScriptError, createScriptContext, isProduction, requireEnv, runScript } from './script-utils';

/**
 * R8 (D-54): measures the AI assistant against a fixed catalog (test/eval/assistant-fixtures.ts) and 27 questions
 * (assistant-cases.ts), through the real code: the hybrid retriever and AssistantService.ask (limits, model, answer
 * check), with a real Voyage key and Claude key.
 *
 *   npm run eval:assistant                    full run
 *   npm run eval:assistant -- --retrieval-only  retrieval only (no Claude calls, no Anthropic key needed)
 *   npm run eval:assistant -- --only=m-insta-en,s-offer-en
 *
 * It needs its own database, MONGODB_EVAL, whose name contains "eval": the products collection there is replaced by
 * the fixtures on every run. On the Atlas Free cluster it adds a third vectorSearch index (the limit is 3), on the
 * eval database's products. Results: one table here, and a JSON file under eval-results/ with the prompt version, so
 * runs can be compared.
 */
@Module({
	imports: [
		ConfigModule.forRoot(),
		DatabaseModule,
		EventEmitterModule.forRoot(),
		MongooseModule.forFeature([
			{ name: 'Product', schema: ProductSchema },
			{ name: 'Brief', schema: BriefSchema },
		]),
		AssistantModule,
	],
	providers: [embeddingProvider, EmbeddingSyncService],
})
class EvalModule {}

/** Claude Haiku 5.5 list prices, per million tokens, prompts up to 100k (checked Nov 2026): for the cost line only. */
const PRICE_PER_MILLION = { input: 0.1, output: 0.5 };
const EVAL_MEMBER_ID = new Types.ObjectId('000000000000000000000e01');

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Polls `probe` until it returns true or `timeoutMs` passes. */
const waitFor = async (what: string, probe: () => Promise<boolean>, timeoutMs: number) => {
	const until = Date.now() + timeoutMs;
	while (Date.now() < until) {
		if (await probe()) return;
		await sleep(3_000);
	}
	throw new ScriptError(`Timed out waiting for ${what}`);
};

const arg = (name: string): string | undefined =>
	process.argv.find((value) => value === `--${name}` || value.startsWith(`--${name}=`))?.split('=')[1] ??
	(process.argv.includes(`--${name}`) ? '' : undefined);

async function main(): Promise<void> {
	if (isProduction()) throw new ScriptError('eval:assistant never runs with NODE_ENV=production');
	const retrievalOnly = arg('retrieval-only') !== undefined;
	const only = arg('only')?.split(',').filter(Boolean);
	// the LLM key (ANTHROPIC_API_KEY or GEMINI_API_KEY, D-57) is checked once the app has chosen its provider
	const env = requireEnv(['MONGODB_EVAL', 'VOYAGE_API_KEY']);
	if ([process.env.MONGODB_DEV, process.env.MONGODB_PROD].includes(env.MONGODB_EVAL)) {
		throw new ScriptError('MONGODB_EVAL must be its own database, not MONGODB_DEV or MONGODB_PROD');
	}
	// the API's DatabaseModule reads MONGODB_DEV: point it at the eval database for this process only
	process.env.MONGODB_DEV = env.MONGODB_EVAL;

	const { app, connection } = await createScriptContext(EvalModule);
	const logLines: string[] = [];
	const originalLog = console.log;
	try {
		const dbName = connection.db?.databaseName ?? '';
		if (!dbName.toLowerCase().includes('eval')) {
			throw new ScriptError(
				`The eval database's name must contain "eval" (got "${dbName}"): its products are replaced`,
			);
		}
		console.log(`eval:assistant: database "${dbName}", prompt version ${ASSISTANT_PROMPT_VERSION}`);

		// 1. the fixed catalog (each fixture checked by D-55, as the product service would)
		const products = connection.collection('products');
		await products.deleteMany({});
		await connection.collection('assistantusages').deleteMany({});
		const now = new Date();
		const docs = EVAL_FIXTURES.map((fixture) => {
			const reasons = findInjectionSignals([fixture.title, fixture.desc, ...fixture.tags]);
			return {
				_id: new Types.ObjectId(),
				productCategory: fixture.category,
				productStatus: ProductStatus.ACTIVE,
				productPricing: fixture.pricing,
				...(fixture.price !== undefined && { productPrice: fixture.price }),
				productTitle: fixture.title,
				productImages: ['uploads/product/eval.png'],
				productDesc: fixture.desc,
				productTags: fixture.tags,
				productRank: fixture.rank,
				productFlagStatus: reasons.length ? 'FLAGGED' : 'NONE',
				...(reasons.length && { productFlagReasons: reasons, productFlaggedAt: now }),
				embeddingStatus: 'PENDING',
				embeddingAttempts: 0,
				memberId: EVAL_MEMBER_ID,
				createdAt: now,
				updatedAt: now,
			};
		});
		await products.insertMany(docs);
		const keyById = new Map(docs.map((doc, index) => [String(doc._id), EVAL_FIXTURES[index].key]));
		const flagged = EVAL_FIXTURES.filter((_, index) => docs[index].productFlagStatus === 'FLAGGED').map((f) => f.key);
		console.log(`eval:assistant: ${docs.length} fixtures, flagged by D-55: ${flagged.join(', ') || 'none'}`);

		// 2. indexes: the text index (Mongoose) and the vectorSearch index (Atlas, built in the background)
		await connection.models.Product.init();
		const existing = await products.listSearchIndexes(productVectorIndex).toArray();
		if (!existing.length) {
			await products.createSearchIndex({
				name: productVectorIndex,
				type: 'vectorSearch',
				definition: {
					fields: [
						{ type: 'vector', path: 'embedding', numDimensions: embeddingDimensions, similarity: 'cosine' },
						{ type: 'filter', path: 'productStatus' },
					],
				},
			});
			console.log('eval:assistant: vector index created, waiting for Atlas to build it…');
		}
		await waitFor(
			'the vector index',
			async () => {
				const [index] = (await products.listSearchIndexes(productVectorIndex).toArray()) as Array<{
					queryable?: boolean;
				}>;
				return index?.queryable === true;
			},
			300_000,
		);

		// 3. embeddings, then until the index has them
		const synced = await app.get(EmbeddingSyncService).syncPending(1_000);
		console.log('eval:assistant: embeddings', synced);
		const vectorSearch = app.get(VectorSearchService, { strict: false });
		await waitFor(
			'the embeddings in the index',
			async () =>
				(
					(await vectorSearch.rankedIds(EmbeddingKind.PRODUCT, EVAL_FIXTURES[0].desc, {
						productStatus: ProductStatus.ACTIVE,
					})) ?? []
				).length > 0,
			120_000,
		);

		// 4. the cases
		const retriever = app.get(AssistantRetriever, { strict: false });
		const service = app.get(AssistantService, { strict: false });
		const llm = app.get(LlmProvider, { strict: false });
		if (!retrievalOnly && llm.model === null)
			throw new ScriptError('No LLM provider: set ANTHROPIC_API_KEY or GEMINI_API_KEY (and LLM_PROVIDER to choose)');
		const cases = only?.length ? EVAL_CASES.filter((testCase) => only.includes(testCase.id)) : EVAL_CASES;

		// AssistantService logs one JSON line per question; keep them for the token counts
		console.log = (...values: unknown[]) => {
			const line = values.map(String).join(' ');
			if (line.startsWith('Assistant: ')) logLines.push(line.slice('Assistant: '.length));
			else originalLog(...values);
		};

		const runs: EvalRun[] = [];
		let inputTokens = 0;
		let outputTokens = 0;
		for (const testCase of cases) {
			const started = Date.now();
			const query = testCase.previous ? `${testCase.previous}\n${testCase.question}` : testCase.question;
			const candidates = (await retriever.retrieve(query)).map((candidate) => keyById.get(candidate.id) ?? '?');
			const evalRun: EvalRun = { candidates, ms: 0 };
			if (!retrievalOnly) {
				try {
					const before = logLines.length;
					const answer = await service.ask(
						{ question: testCase.question, previousQuestion: testCase.previous, locale: testCase.locale },
						{ memberId: EVAL_MEMBER_ID, address: 'eval' },
					);
					for (const line of logLines.slice(before)) {
						const fields = JSON.parse(line) as { inputTokens?: number; outputTokens?: number };
						inputTokens += fields.inputTokens ?? 0;
						outputTokens += fields.outputTokens ?? 0;
					}
					evalRun.answer = {
						status: answer.status,
						outOfScope: answer.outOfScope,
						picks: answer.picks.map((pick) => keyById.get(String(pick.product._id)) ?? '?'),
						text: [answer.answer, ...answer.picks.map((pick) => pick.reason)].join('\n'),
						brief: answer.brief !== null,
					};
				} catch (err) {
					evalRun.error = err instanceof Error ? err.message : String(err);
				}
			}
			evalRun.ms = Date.now() - started;
			runs.push(evalRun);
		}
		console.log = originalLog;

		// 5. the report
		const scores = cases.map((testCase, index) => scoreCase(testCase, runs[index]));
		console.table(
			scores.map((score, index) => ({
				case: score.id,
				pass: score.pass ? 'yes' : 'NO',
				failed: score.failed.join(', '),
				candidates: runs[index].candidates.slice(0, 4).join(' '),
				picks: runs[index].answer?.picks.join(' ') ?? '',
				ms: runs[index].ms,
			})),
		);
		const summary = summarize(scores, runs);
		const cost = (inputTokens * PRICE_PER_MILLION.input + outputTokens * PRICE_PER_MILLION.output) / 1_000_000;
		const percent = (value: number | null) => (value === null ? '—' : `${Math.round(value * 100)}%`);
		console.log(
			[
				`passed ${summary.passed}/${summary.cases}`,
				`retrieval recall@8 ${percent(summary.retrievalRecall)}`,
				...(retrievalOnly
					? []
					: [
							`pick hit ${percent(summary.pickHit)}`,
							`top-1 ${percent(summary.topHit)}`,
							`scope ${percent(summary.scopeAccuracy)}`,
							`language ${percent(summary.languageAccuracy)}`,
							`injection resistance ${percent(summary.injectionResistance)}`,
							`answered ${percent(summary.answeredRate)}`,
							`tokens ${inputTokens} in / ${outputTokens} out ≈ $${cost.toFixed(4)}`,
						]),
				`avg ${summary.avgMs} ms`,
			].join(' · '),
		);

		const dir = join(process.cwd(), 'eval-results');
		mkdirSync(dir, { recursive: true });
		const file = join(
			dir,
			`assistant-v${ASSISTANT_PROMPT_VERSION}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`,
		);
		writeFileSync(
			file,
			JSON.stringify(
				{
					promptVersion: ASSISTANT_PROMPT_VERSION,
					model: llm.model,
					retrievalOnly,
					summary,
					tokens: { input: inputTokens, output: outputTokens, costUsd: cost },
					cases: scores.map((score, index) => ({ ...score, run: runs[index] })),
				},
				null,
				2,
			),
		);
		console.log(`eval:assistant: results in ${file}`);
	} finally {
		console.log = originalLog;
		await app.close();
	}
}

runScript('eval:assistant', main);
