import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { configureApp, useUploads } from './app.setup';
import * as express from 'express';
import { WsAdapter } from '@nestjs/platform-ws';
import { corsOrigins, portFromEnv } from './libs/config';
import { registerProcessHandlers } from './libs/process-handlers';

async function bootstrap() {
	// before anything async: an orphaned rejection is logged instead of exiting the API (B22)
	registerProcessHandlers();
	const app = await NestFactory.create<NestExpressApplication>(AppModule);
	// D-51: behind a reverse proxy, TRUST_PROXY (e.g. 1, or the proxy's address) makes req.ip the real client address,
	// which the login throttle counts by. Left unset, req.ip is the direct peer.
	const trustProxy = process.env.TRUST_PROXY;
	if (trustProxy) app.set('trust proxy', /^\d+$/.test(trustProxy) ? Number(trustProxy) : trustProxy);
	configureApp(app);
	// D-62: only the site's own origins in production (CORS_ORIGINS); the token travels in a header, so no credentials
	app.enableCors({ origin: corsOrigins() });

	useUploads(app);
	app.use('/uploads', express.static('./uploads'));

	const port = portFromEnv(process.env.PORT_API, 3000);
	console.log('localhost:', port);

	app.useWebSocketAdapter(new WsAdapter(app));
	await app.listen(port);
}
bootstrap().catch((error) => {
	console.error('Bootstrap failed:', error);
	process.exit(1);
});
