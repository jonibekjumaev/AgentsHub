import { NestFactory } from '@nestjs/core';
import { AgentsHubBatchModule } from './batch.module';
import { portFromEnv } from '../../agentshub-api/src/libs/config';
import { registerProcessHandlers } from '../../agentshub-api/src/libs/process-handlers';

async function bootstrap() {
	// an orphaned rejection in a nightly job is logged instead of exiting the batch app (B22)
	registerProcessHandlers();
	const app = await NestFactory.create(AgentsHubBatchModule);
	const port = portFromEnv(process.env.PORT_BATCH, 3008);
	await app.listen(port);

	console.log('localhost:', port);
}
bootstrap().catch((error) => {
	console.error('Bootstrap failed:', error);
	process.exit(1);
});
