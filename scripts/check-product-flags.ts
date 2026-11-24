import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { DatabaseModule } from '../apps/agentshub-api/src/database/database.module';
import type { Types } from 'mongoose';
import { findInjectionSignals } from '../apps/agentshub-api/src/libs/prompt-injection';
import { createScriptContext, isProduction, requireEnv, runScript } from './script-utils';

/**
 * D-55: runs the prompt-injection check on products saved before it existed (no productFlagStatus yet) and stores the
 * result: FLAGGED with the matched rules, or NONE. Products already checked (NONE, FLAGGED, CLEARED) are not touched,
 * so it can run again safely, and an admin's CLEARED is never undone. Works in production too:
 * `npm run check-product-flags`. Deleted products are skipped.
 */
@Module({ imports: [ConfigModule.forRoot(), DatabaseModule] })
class FlagScriptModule {}

type TextDoc = { _id: Types.ObjectId; productTitle?: string; productDesc?: string; productTags?: string[] };

async function main(): Promise<void> {
	requireEnv([isProduction() ? 'MONGODB_PROD' : 'MONGODB_DEV']);
	const { app, connection } = await createScriptContext(FlagScriptModule);
	try {
		const products = connection.collection('products');
		console.log(`check-product-flags: database "${connection.db?.databaseName}"`);
		const cursor = products.find<TextDoc>(
			{ productFlagStatus: { $exists: false }, productStatus: { $ne: 'DELETE' } },
			{ projection: { productTitle: 1, productDesc: 1, productTags: 1 } },
		);
		let checked = 0;
		const flagged: Array<{ _id: string; title: string; reasons: string }> = [];
		for await (const doc of cursor) {
			const reasons = findInjectionSignals([doc.productTitle, doc.productDesc, ...(doc.productTags ?? [])]);
			// pinned to "still unchecked", so a product edited meanwhile keeps the result of its own check
			const filter = { _id: doc._id, productFlagStatus: { $exists: false } };
			if (reasons.length) {
				await products.updateOne(filter, {
					$set: { productFlagStatus: 'FLAGGED', productFlagReasons: reasons, productFlaggedAt: new Date() },
				});
				flagged.push({ _id: String(doc._id), title: doc.productTitle ?? '', reasons: reasons.join(', ') });
			} else {
				await products.updateOne(filter, { $set: { productFlagStatus: 'NONE' } });
			}
			checked++;
		}
		console.log(`check-product-flags: checked ${checked} products, flagged ${flagged.length}`);
		if (flagged.length) console.table(flagged);
	} finally {
		await app.close();
	}
}

runScript('check-product-flags', main);
