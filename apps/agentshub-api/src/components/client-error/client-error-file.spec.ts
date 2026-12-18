import { mkdtemp, readFile, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { ClientErrorFile } from './client-error-file';

describe('ClientErrorFile (D-72)', () => {
	let dir: string;
	beforeEach(async () => {
		dir = await mkdtemp(join(tmpdir(), 'client-errors-'));
	});
	afterEach(() => rm(dir, { recursive: true, force: true }));

	it('appends one line per report, creating the folder', async () => {
		const path = join(dir, 'logs', 'client-errors.log');
		const file = new ClientErrorFile(path, jest.fn());
		await file.append('{"a":1}');
		await file.append('{"b":2}');
		expect(await readFile(path, 'utf8')).toBe('{"a":1}\n{"b":2}\n');
	});

	it('rotates at the size and keeps only the newest files', async () => {
		const path = join(dir, 'client-errors.log');
		const file = new ClientErrorFile(path, jest.fn(), 10, 2);
		for (const line of ['111111', '222222', '333333', '444444']) await file.append(line);

		expect(await readFile(path, 'utf8')).toBe('444444\n');
		expect(await readFile(`${path}.1`, 'utf8')).toBe('333333\n');
		expect(await readFile(`${path}.2`, 'utf8')).toBe('222222\n');
		await expect(readFile(`${path}.3`, 'utf8')).rejects.toThrow();
	});

	it('never throws when it cannot write, and says so once per kind of failure', async () => {
		const blocker = join(dir, 'not-a-folder');
		await writeFile(blocker, 'x');
		const onError = jest.fn();
		const file = new ClientErrorFile(join(blocker, 'client-errors.log'), onError);

		await expect(file.append('one')).resolves.toBeUndefined();
		await expect(file.append('two')).resolves.toBeUndefined();
		expect(onError).toHaveBeenCalledTimes(1);
		expect(onError).toHaveBeenCalledWith(expect.stringContaining('reports stay in the API log'));
	});
});
