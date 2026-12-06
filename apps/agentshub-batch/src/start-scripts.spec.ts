import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * D-62: both servers pick their database by NODE_ENV (MONGODB_PROD only when it is "production"), so a production
 * start script without it would run the nightly jobs on the development database.
 */
describe('production start scripts (D-62)', () => {
	const { scripts } = JSON.parse(readFileSync(join(__dirname, '../../../package.json'), 'utf8')) as {
		scripts: Record<string, string>;
	};

	it.each(['start:prod', 'start:prod:batch'])('%s runs with NODE_ENV=production', (name) => {
		expect(scripts[name]).toMatch(/^NODE_ENV=production node dist\//);
	});
});
