import { HttpException, INestApplication, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AssistantSpeechController } from './assistant-speech.controller';
import { AssistantSpeechService } from './assistant-speech.service';

async function* chunks(...parts: string[]): AsyncIterable<Uint8Array> {
	for (const part of parts) yield await Promise.resolve(Buffer.from(part));
}

describe('AssistantSpeechController (D-56)', () => {
	let app: INestApplication;
	const speech = { speak: jest.fn() };

	beforeAll(async () => {
		const moduleRef = await Test.createTestingModule({
			controllers: [AssistantSpeechController],
			providers: [{ provide: AssistantSpeechService, useValue: speech }],
		}).compile();
		app = moduleRef.createNestApplication();
		await app.init();
	});
	afterAll(() => app.close());
	beforeEach(() => speech.speak.mockReset());

	it('streams the MP3 of a link as audio/mpeg', async () => {
		speech.speak.mockResolvedValue(chunks('ID3', '-frame-1', '-frame-2'));

		const response = await request(app.getHttpServer())
			.get('/assistant/speech?t=abc.def')
			.buffer(true)
			.parse((res, done) => {
				const parts: Buffer[] = [];
				res.on('data', (part: Buffer) => parts.push(part));
				res.on('end', () => done(null, Buffer.concat(parts)));
			});

		expect(response.status).toBe(200);
		expect(response.headers['content-type']).toBe('audio/mpeg');
		expect(response.headers['cache-control']).toBe('private, max-age=600');
		expect((response.body as Buffer).toString()).toBe('ID3-frame-1-frame-2');
		expect(speech.speak).toHaveBeenCalledWith('abc.def');
	});

	it('answers a refusal before the first byte with its status (404, 429)', async () => {
		speech.speak.mockRejectedValueOnce(new NotFoundException('This answer can no longer be played'));
		const gone = await request(app.getHttpServer()).get('/assistant/speech?t=old');
		expect(gone.status).toBe(404);

		speech.speak.mockRejectedValueOnce(new HttpException("Today's spoken answers are used up", 429));
		expect((await request(app.getHttpServer()).get('/assistant/speech?t=x')).status).toBe(429);
	});

	it('passes an empty token on when there is none', async () => {
		speech.speak.mockRejectedValueOnce(new NotFoundException());
		await request(app.getHttpServer()).get('/assistant/speech');
		expect(speech.speak).toHaveBeenCalledWith('');
	});

	it('cuts the response when the stream breaks mid-way', async () => {
		jest.spyOn(console, 'error').mockImplementation(() => undefined);
		async function* broken(): AsyncIterable<Uint8Array> {
			yield await Promise.resolve(Buffer.from('ID3'));
			throw new Error('upstream reset');
		}
		speech.speak.mockResolvedValue(broken());
		await expect(request(app.getHttpServer()).get('/assistant/speech?t=x')).rejects.toThrow();
	});
});
