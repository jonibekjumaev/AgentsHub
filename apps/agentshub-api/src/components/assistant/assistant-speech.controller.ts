import { Controller, Get, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { once } from 'events';
import { AssistantSpeechService } from './assistant-speech.service';

/**
 * D-56: plays a spoken answer. A plain GET, so the client sets it as an <audio> source and the browser plays the
 * MP3 while it downloads. The token is the whole authorization (signed by the API, short-lived, only server texts);
 * failures before the first byte are answered with their status (404, 429, 503).
 */
// GET /assistant/speech: keep in step with `speechPath`
@Controller('assistant')
export class AssistantSpeechController {
	constructor(private readonly speech: AssistantSpeechService) {}

	@Get('speech')
	public async play(@Query('t') token: string | undefined, @Res() res: Response): Promise<void> {
		const audio = await this.speech.speak(token ?? '');
		res.status(200);
		res.setHeader('Content-Type', 'audio/mpeg');
		// a link is good for minutes and always the same text: the browser may replay it from its cache
		res.setHeader('Cache-Control', 'private, max-age=600');
		let closed = false;
		res.on('close', () => (closed = true));
		try {
			for await (const chunk of audio) {
				if (closed) break; // leaving the loop returns the stream, which stops the generation upstream
				if (!res.write(chunk)) await once(res, 'drain');
			}
			res.end();
		} catch (err) {
			// mid-stream there is no status left to send: cut the response so the player stops
			console.error('Spoken answer stream broke:', err instanceof Error ? err.message : err);
			res.destroy();
		}
	}
}
