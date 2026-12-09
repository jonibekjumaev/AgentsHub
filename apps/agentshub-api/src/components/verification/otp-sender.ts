import { Logger } from '@nestjs/common';
import { VerificationChannel, VerificationPurpose } from '../../libs/enums/verification.enum';

/** What a sender needs to deliver one code. */
export interface OtpMessage {
	channel: VerificationChannel;
	target: string;
	code: string;
	purpose: VerificationPurpose;
}

/**
 * D-68: delivers a code, nothing more. The code is made and checked by VerificationService, so a sender can be swapped
 * (Telegram Gateway, an email API, SMS later) without touching that logic.
 *
 * Throws OtpUndeliverableError when this target can never receive codes on this channel (a phone number that is not on
 * Telegram); any other error means "try again later".
 */
export interface OtpSender {
	send(message: OtpMessage): Promise<void>;
}

export class OtpUndeliverableError extends Error {
	constructor(message = 'The target cannot receive codes on this channel') {
		super(message);
		this.name = 'OtpUndeliverableError';
	}
}

/** Injection token: one sender per channel. */
export const OTP_SENDERS = 'OTP_SENDERS';
export type OtpSenders = Record<VerificationChannel, OtpSender>;

/**
 * Development and tests: writes the code to the API log instead of sending it. Never used in production, where a
 * code in a log would let anyone with log access take over accounts.
 */
export class ConsoleOtpSender implements OtpSender {
	private readonly logger = new Logger('ConsoleOtpSender');

	public send({ channel, target, code, purpose }: OtpMessage): Promise<void> {
		this.logger.warn(`[dev only] ${purpose} code for ${channel} ${target}: ${code}`);
		return Promise.resolve();
	}
}

/** Production without a configured provider: every send fails, so the API answers VERIFICATION_UNAVAILABLE. */
export class UnavailableOtpSender implements OtpSender {
	constructor(private readonly channel: VerificationChannel) {}

	public send(): Promise<void> {
		return Promise.reject(new Error(`No code sender is configured for ${this.channel}`));
	}
}
