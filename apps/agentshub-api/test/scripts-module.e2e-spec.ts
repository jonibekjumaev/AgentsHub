import { INestApplicationContext } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { Connection } from 'mongoose';
import { ProductService } from '../src/components/product/product.service';
import { ScriptsModule } from '../../../scripts/scripts.module';

/**
 * `npm run seed` and `npm run create-admin` boot ScriptsModule, not AppModule, so a provider the app gets from
 * AppModule (EventEmitterModule.forRoot() for the embedding queue, D-52) must be in ScriptsModule too. Runs on the
 * in-memory database of the e2e setup (D-32).
 */
describe('ScriptsModule (e2e)', () => {
	let app: INestApplicationContext;

	afterEach(async () => {
		await app?.close();
	});

	it('boots with every API service, as the seed and create-admin scripts need', async () => {
		const moduleRef = await Test.createTestingModule({ imports: [ScriptsModule] }).compile();
		app = await moduleRef.init();

		const { host } = app.get<Connection>(getConnectionToken());
		expect(['127.0.0.1', 'localhost']).toContain(host);
		expect(app.get(ProductService)).toBeInstanceOf(ProductService);
	});
});
