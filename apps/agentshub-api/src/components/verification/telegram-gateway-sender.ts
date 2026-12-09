import { Logger } from '@nestjs/common';
import { verificationCodeTtlMs } from '../../libs/config';
import { VerificationChannel } from '../../libs/enums/verification.enum';
import { OtpUndeliverableError } from './otp-sender';
import type { OtpMessage, OtpSender } from './otp-sender';
import { maskTarget } from './verification-target';

const BASE_URL = 'https://gatewayapi.telegram.org';
const TIMEOUT_MS = 10_000;

type GatewayResponse = { ok: true; result: { request_id: string } } | { ok: false; error?: string };

/**
 * Errors about the account or the request, not about the phone number: never "not on Telegram". The API reference
 * names only ACCESS_TOKEN_INVALID, so this is checked first and anything unknown is treated as a provider error too,
 * unless it is clearly about the number (PHONE…). Every error string is logged, so the real ones show up in testing.
 */
const isAboutTheNumber = (error: string) => /PHONE|USER/i.test(error) && !/TOKEN|BALANCE|FLOOD|LIMIT/i.test(error);

/**
 * D-68 step 7: codes in Telegram through the Telegram Gateway API (https://core.telegram.org/gateway/api). We send our
 * own code (VerificationService makes and checks it), so Telegram only delivers.
 *
 * Two calls: checkSendAbility first, then sendVerificationMessage with its request_id. Within one request_id Telegram
 * charges once, so this costs the same as a plain send, and a number that can't get messages is found out before
 * anything is sent ("not on Telegram" → OtpUndeliverableError, the client offers email). `ttl` = the code's lifetime:
 * a code not delivered in that time is refunded.
 *
 * The token comes only from TELEGRAM_GATEWAY_TOKEN in .env and is never logged.
 */
export class TelegramGatewaySender implements OtpSender {
	private readonly logger = new Logger('TelegramGatewaySender');

	constructor(
		private readonly token: string,
		private readonly fetchFn: typeof fetch = fetch,
	) {}

	public async send({ target, code, purpose }: OtpMessage): Promise<void> {
		const masked = maskTarget(VerificationChannel.TELEGRAM, target);

		const ability = await this.call('checkSendAbility', { phone_number: target });
		if (!ability.ok) {
			const error = ability.error ?? 'UNKNOWN';
			this.logger.warn(`checkSendAbility refused ${masked}: ${error}`);
			if (isAboutTheNumber(error)) throw new OtpUndeliverableError();
			throw new Error(`Telegram Gateway: ${error}`);
		}

		const sent = await this.call('sendVerificationMessage', {
			phone_number: target,
			request_id: ability.result.request_id,
			code,
			ttl: verificationCodeTtlMs / 1000,
			payload: purpose,
		});
		if (!sent.ok) {
			const error = sent.error ?? 'UNKNOWN';
			this.logger.warn(`sendVerificationMessage refused ${masked}: ${error}`);
			throw new Error(`Telegram Gateway: ${error}`);
		}
	}

	private async call(method: string, body: Record<string, unknown>): Promise<GatewayResponse> {
		const response = await this.fetchFn(`${BASE_URL}/${method}`, {
			method: 'POST',
			headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
			body: JSON.stringify(body),
			signal: AbortSignal.timeout(TIMEOUT_MS),
		});
		// the Gateway answers errors as JSON with ok: false; anything else (a proxy page, 5xx HTML) is a provider error
		try {
			return (await response.json()) as GatewayResponse;
		} catch {
			throw new Error(`Telegram Gateway: HTTP ${response.status} without JSON`);
		}
	}
}
