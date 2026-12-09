import { VerificationChannel } from '../../libs/enums/verification.enum';
import { ConsoleOtpSender, UnavailableOtpSender } from './otp-sender';
import type { OtpSender, OtpSenders } from './otp-sender';
import { TelegramGatewaySender } from './telegram-gateway-sender';

/**
 * The senders the API uses. A channel with its key in .env gets the real sender, in every environment (that is how
 * the owner tests it locally); without one, development logs codes and production refuses to send.
 * - TELEGRAM: TELEGRAM_GATEWAY_TOKEN (Telegram Gateway).
 * - EMAIL: Resend, next.
 */
export const createOtpSenders = (env: NodeJS.ProcessEnv = process.env): OtpSenders => {
	const fallback = (channel: VerificationChannel): OtpSender =>
		env.NODE_ENV === 'production' ? new UnavailableOtpSender(channel) : new ConsoleOtpSender();
	const telegramToken = env.TELEGRAM_GATEWAY_TOKEN?.trim();
	return {
		[VerificationChannel.TELEGRAM]: telegramToken
			? new TelegramGatewaySender(telegramToken)
			: fallback(VerificationChannel.TELEGRAM),
		[VerificationChannel.EMAIL]: fallback(VerificationChannel.EMAIL),
	};
};
