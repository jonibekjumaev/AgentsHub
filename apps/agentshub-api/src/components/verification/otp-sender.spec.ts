import { VerificationChannel, VerificationPurpose } from '../../libs/enums/verification.enum';
import { ConsoleOtpSender, UnavailableOtpSender } from './otp-sender';
import { createOtpSenders } from './otp-sender.factory';
import { TelegramGatewaySender } from './telegram-gateway-sender';

describe('createOtpSenders (D-68)', () => {
	it('logs codes outside production', () => {
		const senders = createOtpSenders({ NODE_ENV: 'development' });
		expect(senders[VerificationChannel.TELEGRAM]).toBeInstanceOf(ConsoleOtpSender);
		expect(senders[VerificationChannel.EMAIL]).toBeInstanceOf(ConsoleOtpSender);
	});

	it('never logs codes in production: without a provider every send fails', async () => {
		const senders = createOtpSenders({ NODE_ENV: 'production' });
		expect(senders[VerificationChannel.TELEGRAM]).toBeInstanceOf(UnavailableOtpSender);
		await expect(
			senders[VerificationChannel.EMAIL].send({
				channel: VerificationChannel.EMAIL,
				target: 'j@mail.com',
				code: '123456',
				purpose: VerificationPurpose.SIGNUP,
			}),
		).rejects.toThrow('No code sender is configured for EMAIL');
	});

	it('uses Telegram Gateway when TELEGRAM_GATEWAY_TOKEN is set, in any environment', () => {
		const senders = createOtpSenders({ NODE_ENV: 'development', TELEGRAM_GATEWAY_TOKEN: ' token ' });
		expect(senders[VerificationChannel.TELEGRAM]).toBeInstanceOf(TelegramGatewaySender);
		expect(senders[VerificationChannel.EMAIL]).toBeInstanceOf(ConsoleOtpSender);
		expect(
			createOtpSenders({ NODE_ENV: 'production', TELEGRAM_GATEWAY_TOKEN: '' })[VerificationChannel.TELEGRAM],
		).toBeInstanceOf(UnavailableOtpSender);
	});
});
