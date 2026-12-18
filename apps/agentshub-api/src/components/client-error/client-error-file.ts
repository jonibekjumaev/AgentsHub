import { appendFile, mkdir, rename, stat } from 'fs/promises';
import { dirname } from 'path';
import { clientErrorLogKeep, clientErrorLogMaxBytes } from '../../libs/config';

/**
 * D-72: appends one line per report to a file, rotated by size (`file` → `file.1` → … → `file.<keep>`, the oldest
 * dropped), so the reports outlive a container and the disk can't fill up. Writes run one after another (a chain),
 * so rotation never races an append. A failed write is passed to `onError` once per kind and never thrown: the
 * report is in the API log anyway.
 */
export class ClientErrorFile {
	private chain: Promise<void> = Promise.resolve();
	private readonly reported = new Set<string>();

	constructor(
		private readonly path: string,
		private readonly onError: (message: string) => void,
		private readonly maxBytes = clientErrorLogMaxBytes,
		private readonly keep = clientErrorLogKeep,
	) {}

	/** Queues the line; the returned promise settles when it is written (or failed), for tests. */
	public append(line: string): Promise<void> {
		const text = `${line}\n`;
		this.chain = this.chain.then(() => this.write(text)).catch((err: unknown) => this.fail(err));
		return this.chain;
	}

	private async write(text: string): Promise<void> {
		await mkdir(dirname(this.path), { recursive: true });
		const size = await stat(this.path).then(
			(info) => info.size,
			() => 0,
		);
		if (size > 0 && size + Buffer.byteLength(text) > this.maxBytes) await this.rotate();
		await appendFile(this.path, text, 'utf8');
	}

	private async rotate(): Promise<void> {
		for (let index = this.keep - 1; index >= 1; index--) {
			await rename(`${this.path}.${index}`, `${this.path}.${index + 1}`).catch(() => undefined);
		}
		await rename(this.path, `${this.path}.1`);
	}

	private fail(err: unknown): void {
		const code = (err as NodeJS.ErrnoException)?.code ?? 'ERROR';
		if (this.reported.has(code)) return;
		this.reported.add(code);
		this.onError(`Client error file ${this.path} not written (${code}); reports stay in the API log`);
	}
}
