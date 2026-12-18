import { Body, Controller, Headers, HttpCode, Logger, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { clientErrorLogFile } from '../../libs/config';
import { TelegramAlert } from '../../libs/telegram-alert';
import { ClientErrorThrottle, sanitizeClientError } from './client-error';
import { ClientErrorAlerts } from './client-error-alerts';
import { ClientErrorFile } from './client-error-file';

/**
 * D-72: the site sends what crashed in a visitor's browser here, so it shows up in the API log
 * (`docker compose logs api | grep CLIENT_ERROR`) and, when CLIENT_ERROR_LOG_FILE is set, in that file, one JSON
 * line each with its time (the file outlives a deploy, the container's log does not). Public on purpose (a crash
 * happens before or without a login), so the body is cut to known fields and bounded, and the throttle bounds the
 * volume. Always 204: the page has nothing to do with the answer. D-73: each new error is also sent to the owner's
 * Telegram (ClientErrorAlerts decides which).
 */
// POST /client-errors: keep in step with the client's `clientErrorsUrl`
@Controller('client-errors')
export class ClientErrorController {
	private readonly logger = new Logger('CLIENT_ERROR');
	private readonly throttle = new ClientErrorThrottle();
	private readonly file: ClientErrorFile | null;
	private readonly alerts = new ClientErrorAlerts();

	constructor(private readonly telegram: TelegramAlert) {
		const path = clientErrorLogFile();
		this.file = path ? new ClientErrorFile(path, (message) => this.logger.error(message)) : null;
	}

	@Post()
	@HttpCode(204)
	public report(
		@Body() body: unknown,
		@Headers('user-agent') userAgent: string | undefined,
		@Req() req: Request,
	): void {
		const report = sanitizeClientError(body, userAgent);
		if (!report) return;
		// D-51: behind the proxy, TRUST_PROXY makes req.ip the visitor's address; used for counting only, never logged
		if (!this.throttle.allow(req.ip ?? 'unknown')) return;
		this.logger.warn(JSON.stringify(report));
		void this.file?.append(JSON.stringify({ time: new Date().toISOString(), ...report }));
		if (this.telegram.enabled) {
			const message = this.alerts.messageFor(report);
			if (message) void this.telegram.sendText(message);
		}
	}
}
