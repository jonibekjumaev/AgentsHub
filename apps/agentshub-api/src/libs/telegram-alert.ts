import { Injectable, Logger } from '@nestjs/common';
import { alertTelegram } from './config';

// Telegram's own limits: a text message, and a document caption
const TEXT_MAX = 4000;
const CAPTION_MAX = 1000;

/**
 * D-73: messages and files to the site owner's Telegram chat through the Bot API (ALERT_TELEGRAM_BOT_TOKEN,
 * ALERT_TELEGRAM_CHAT_ID). Off when either is unset. Never throws and never holds up the caller: a failure is
 * logged (without the token) and the message is dropped.
 */
@Injectable()
export class TelegramAlert {
	private readonly logger = new Logger('TELEGRAM_ALERT');
	private readonly target = alertTelegram();

	public get enabled(): boolean {
		return this.target !== null;
	}

	public async sendText(text: string): Promise<boolean> {
		if (!this.target) return false;
		return this.call('sendMessage', {
			body: JSON.stringify({
				chat_id: this.target.chatId,
				text: text.slice(0, TEXT_MAX),
				disable_web_page_preview: true,
			}),
			headers: { 'Content-Type': 'application/json' },
		});
	}

	public async sendDocument(fileName: string, content: string, caption: string): Promise<boolean> {
		if (!this.target) return false;
		const form = new FormData();
		form.append('chat_id', this.target.chatId);
		form.append('caption', caption.slice(0, CAPTION_MAX));
		form.append('document', new Blob([content], { type: 'text/plain;charset=utf-8' }), fileName);
		return this.call('sendDocument', { body: form });
	}

	private async call(
		method: string,
		init: { body: string | FormData; headers?: Record<string, string> },
	): Promise<boolean> {
		try {
			const response = await fetch(`https://api.telegram.org/bot${this.target!.token}/${method}`, {
				method: 'POST',
				...init,
				signal: AbortSignal.timeout(15_000),
			});
			if (response.ok) return true;
			// Telegram's description says why (wrong chat id, bot blocked); the URL with the token is never logged
			const detail = await response.text().catch(() => '');
			this.logger.error(`${method} failed: ${response.status} ${detail.slice(0, 200)}`);
		} catch (err) {
			this.logger.error(`${method} failed: ${err instanceof Error ? err.message : 'unknown error'}`);
		}
		return false;
	}
}
