/**
 * The API for the client's browser tests (Playwright, in the AgentsHub-client repo). `npm run e2e:server` starts the
 * real AppModule, as main.ts builds it, on a throwaway in-memory mongod, so nothing touches the dev database or Atlas.
 *
 * What differs from production, and only here:
 * - codes are not sent: FakeOtpSender keeps them, and GET /__e2e/code?target=<email> gives the last one to the test;
 * - POST /__e2e/reset forgets the sending limits (every test runs from 127.0.0.1);
 * - GET /__e2e/health answers 200 once the API is up (Playwright's webServer waits for it);
 * - CORS is open to any origin (the site runs on another port).
 * The /__e2e routes live in this file alone: AppModule, main.ts and the production image know nothing about them.
 * No LLM, Voyage or ElevenLabs key is loaded (e2e-env.ts), so the assistant answers with plain search results.
 */
import { getConnectionToken, getModelToken } from '@nestjs/mongoose';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { WsAdapter } from '@nestjs/platform-ws';
import { Test } from '@nestjs/testing';
import type { Express, Request, Response } from 'express';
import { MongoMemoryServer } from 'mongodb-memory-server';
import type { Connection, Model } from 'mongoose';

async function main(): Promise<void> {
	const mongod = await MongoMemoryServer.create({
		instance: { ip: '127.0.0.1', args: ['--setParameter', 'indexBuildMinAvailableDiskSpaceMB=0'] },
	});
	process.env.E2E_MONGODB_URI = mongod.getUri('agentsHubBrowserE2e');

	// the environment first: modules read it when they are imported (see e2e-env.ts), so the rest is loaded with
	// require() only now (a static import would run before the database exists)
	/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/no-var-requires */
	require('./e2e-env');
	const { AppModule } = require('../../src/app.module') as typeof import('../../src/app.module');
	const { configureApp, useUploads } = require('../../src/app.setup') as typeof import('../../src/app.setup');
	const { OTP_SENDERS } =
		require('../../src/components/verification/otp-sender') as typeof import('../../src/components/verification/otp-sender');
	const { VerificationChannel } =
		require('../../src/libs/enums/verification.enum') as typeof import('../../src/libs/enums/verification.enum');
	const { FakeOtpSender } = require('./fake-otp-sender') as typeof import('./fake-otp-sender');
	/* eslint-enable @typescript-eslint/no-require-imports, @typescript-eslint/no-var-requires */

	const sender = new FakeOtpSender();
	const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
		.overrideProvider(OTP_SENDERS)
		.useValue({ [VerificationChannel.TELEGRAM]: sender, [VerificationChannel.EMAIL]: sender })
		.compile();

	const app = moduleRef.createNestApplication<NestExpressApplication>();
	configureApp(app);
	app.enableCors({ origin: true });
	useUploads(app);
	app.useWebSocketAdapter(new WsAdapter(app));

	const http: Express = app.getHttpAdapter().getInstance();
	http.get('/__e2e/health', (_req: Request, res: Response) => {
		res.status(200).json({ ok: true });
	});
	http.get('/__e2e/code', (req: Request, res: Response) => {
		const target = typeof req.query.target === 'string' ? req.query.target : '';
		try {
			res.status(200).json({ code: sender.lastCodeFor(target) });
		} catch {
			res.status(404).json({ error: 'no code was sent to this target' });
		}
	});
	http.post('/__e2e/reset', (_req: Request, res: Response) => {
		void app
			.get<Model<unknown>>(getModelToken('VerificationSend'))
			.deleteMany({})
			.then(() => res.status(204).end());
	});

	await app.init();
	const connection = app.get<Connection>(getConnectionToken());
	if (connection.host !== '127.0.0.1' && connection.host !== 'localhost') {
		await app.close();
		throw new Error(`Refusing to start: connected to ${connection.host}, not the local in-memory mongod`);
	}

	const port = Number(process.env.E2E_API_PORT) || 3005;
	await app.listen(port, '127.0.0.1');
	console.log(`E2E API ready on http://127.0.0.1:${port}`);

	const stop = async (): Promise<void> => {
		await app.close();
		await mongod.stop();
		process.exit(0);
	};
	process.on('SIGINT', () => void stop());
	process.on('SIGTERM', () => void stop());
}

main().catch((error: unknown) => {
	console.error('E2E server failed:', error);
	process.exit(1);
});
