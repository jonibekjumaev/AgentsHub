import { INestApplication } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { TestingModuleBuilder } from '@nestjs/testing';
import { Model } from 'mongoose';
import { VerificationChannel } from '../../src/libs/enums/verification.enum';
import {
	OTP_SENDERS,
	OtpMessage,
	OtpSender,
	OtpUndeliverableError,
} from '../../src/components/verification/otp-sender';
import { gql } from './e2e-app';

/**
 * D-68: keeps the codes instead of sending them, so a suite can type them back. Numbers starting with +99899 play
 * "not on Telegram".
 */
export class FakeOtpSender implements OtpSender {
	public readonly sent: OtpMessage[] = [];

	public send(message: OtpMessage): Promise<void> {
		if (message.target.startsWith('+99899')) return Promise.reject(new OtpUndeliverableError());
		this.sent.push(message);
		return Promise.resolve();
	}

	/** The last code sent to `target`, typed as the member typed it (the API stores it normalized) */
	public lastCodeFor(target: string): string {
		const normalized = target.replace(/\s/g, '').toLowerCase();
		const message = [...this.sent].reverse().find((item) => item.target === normalized);
		if (!message) throw new Error(`no code was sent to ${target}`);
		return message.code;
	}
}

/** For createE2eApp(customize): both channels deliver to `sender`. */
export const withFakeOtpSender =
	(sender: FakeOtpSender) =>
	(builder: TestingModuleBuilder): TestingModuleBuilder =>
		builder.overrideProvider(OTP_SENDERS).useValue({
			[VerificationChannel.TELEGRAM]: sender,
			[VerificationChannel.EMAIL]: sender,
		});

/**
 * The verification token a signup needs: requests a code, types it back. Forgets earlier sends first, so suites that
 * sign up many members from one address don't meet the sending limits (those have their own tests).
 */
export const signupToken = async (
	app: INestApplication,
	sender: FakeOtpSender,
	channel: VerificationChannel,
	target: string,
): Promise<string> => {
	await app.get<Model<unknown>>(getModelToken('VerificationSend')).deleteMany({});
	const requested = await gql(
		app,
		`mutation ($input: VerificationCodeRequest!) { requestSignupCode(input: $input) { maskedTarget } }`,
		{ input: { channel, target } },
	);
	if (requested.errors) throw new Error(`requestSignupCode failed: ${requested.errors[0].message}`);
	const verified = await gql<{ verifySignupCode: { verificationToken: string } }>(
		app,
		`mutation ($input: VerificationCodeCheck!) { verifySignupCode(input: $input) { verificationToken } }`,
		{ input: { channel, target, verificationCode: sender.lastCodeFor(target) } },
	);
	if (verified.errors) throw new Error(`verifySignupCode failed: ${verified.errors[0].message}`);
	return verified.data!.verifySignupCode.verificationToken;
};
