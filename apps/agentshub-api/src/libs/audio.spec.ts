import { BadRequestException } from '@nestjs/common';
import { Readable } from 'stream';
import { baseMimeType, readAudio } from './audio';
import { Message } from './enums/common.enum';

const upload = (mimetype: string, chunks: Buffer[], error?: Error) => ({
	mimetype,
	createReadStream: () => {
		// with `error`: the stream fails on its first read, as graphql-upload's does past its limit
		const stream = error
			? new Readable({
					read() {
						this.destroy(error);
					},
				})
			: Readable.from(chunks);
		return stream as unknown as ReturnType<Parameters<typeof readAudio>[0]['createReadStream']>;
	},
});

const messageOf = async (promise: Promise<unknown>) => {
	const error = await promise.catch((err: unknown) => err);
	expect(error).toBeInstanceOf(BadRequestException);
	return (error as Error).message;
};

describe('readAudio (D-56)', () => {
	it('reads the whole recording and drops the codec parameters from the type', async () => {
		const result = await readAudio(upload('audio/webm;codecs=opus', [Buffer.from('ab'), Buffer.from('cd')]));
		expect(result.mimeType).toBe('audio/webm');
		expect(result.audio.toString()).toBe('abcd');
	});

	it('refuses a type that is not audio before reading it', async () => {
		const read = jest.fn();
		const message = await messageOf(readAudio({ mimetype: 'image/png', createReadStream: read }));
		expect(message).toBe(Message.PROVIDE_AUDIO);
		expect(read).not.toHaveBeenCalled();
	});

	it('stops reading as soon as the recording passes the limit', async () => {
		const message = await messageOf(readAudio(upload('audio/mp4', [Buffer.alloc(6), Buffer.alloc(6)]), 10));
		expect(message).toBe(Message.AUDIO_TOO_LARGE);
	});

	it('refuses an empty recording', async () => {
		expect(await messageOf(readAudio(upload('audio/ogg', [])))).toBe(Message.UPLOAD_FAILED);
	});

	it("turns graphql-upload's 413 into the size message and any other stream error into UPLOAD_FAILED", async () => {
		const tooBig = Object.assign(new Error('File truncated'), { status: 413 });
		expect(await messageOf(readAudio(upload('audio/webm', [Buffer.alloc(1)], tooBig)))).toBe(Message.AUDIO_TOO_LARGE);
		expect(await messageOf(readAudio(upload('audio/webm', [Buffer.alloc(1)], new Error('reset'))))).toBe(
			Message.UPLOAD_FAILED,
		);
	});
});

describe('baseMimeType', () => {
	it('keeps the type, lower-cased, without parameters', () => {
		expect(baseMimeType('Audio/MP4; codecs="mp4a.40.2"')).toBe('audio/mp4');
		expect(baseMimeType('')).toBe('');
	});
});
