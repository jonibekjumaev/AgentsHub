import { INestApplication } from '@nestjs/common';
import { Connection } from 'mongoose';
import { Message } from '../src/libs/enums/common.enum';
import { VerificationChannel, VerificationPurpose } from '../src/libs/enums/verification.enum';
import { createE2eApp, gql, onlyError } from './e2e/e2e-app';
import { FakeOtpSender, signupToken, withFakeOtpSender } from './e2e/fake-otp-sender';

/** D-68 step 4: "Forgot password" through GraphQL, with a fake sender that keeps the codes. */
describe('password reset (D-68, e2e)', () => {
	let app: INestApplication;
	let connection: Connection;
	const sender = new FakeOtpSender();
	const PASSWORD = 'first-password-1';
	const PHONE = '+998905550011';
	const EMAIL = 'reset.mail@e2e.test';

	const signup = async (memberNick: string, channel: VerificationChannel, target: string) => {
		const verificationToken = await signupToken(app, sender, channel, target);
		const response = await gql(app, `mutation ($input: MemberInput!) { signup(input: $input) { _id } }`, {
			input: { memberNick, memberPassword: PASSWORD, memberType: 'USER', verificationToken },
		});
		if (response.errors) throw new Error(response.errors[0].message);
	};
	const login = (memberNick: string, memberPassword: string) =>
		gql<{ login: { accessToken: string } }>(
			app,
			`mutation ($input: LoginInput!) { login(input: $input) { accessToken } }`,
			{ input: { memberNick, memberPassword } },
		);
	const getMe = (token: string) =>
		gql<{ getMe: { memberNick: string } }>(app, `query { getMe { memberNick } }`, {}, token);
	const request = (memberNick: string) =>
		gql<{ requestPasswordReset: { resendAfterSec: number; expiresInSec: number } }>(
			app,
			`mutation ($input: PasswordResetRequest!) { requestPasswordReset(input: $input) { resendAfterSec expiresInSec } }`,
			{ input: { memberNick } },
		);
	const verify = (memberNick: string, verificationCode: string) =>
		gql<{ verifyPasswordResetCode: { verificationToken: string } }>(
			app,
			`mutation ($input: PasswordResetCheck!) { verifyPasswordResetCode(input: $input) { verificationToken } }`,
			{ input: { memberNick, verificationCode } },
		);
	const reset = (verificationToken: string, newPassword: string) =>
		gql<{ resetPassword: { memberNick: string; accessToken: string } }>(
			app,
			`mutation ($input: ResetPasswordInput!) { resetPassword(input: $input) { memberNick accessToken } }`,
			{ input: { verificationToken, newPassword } },
		);
	/** The code is sent in the background: wait for it (a few event-loop turns) */
	const codeFor = async (target: string) => {
		for (let i = 0; i < 50; i++) {
			const message = [...sender.sent]
				.reverse()
				.find((item) => item.target === target && item.purpose === VerificationPurpose.RESET_PASSWORD);
			if (message) return message.code;
			await new Promise((resolve) => setTimeout(resolve, 20));
		}
		throw new Error(`no reset code reached ${target}`);
	};
	const forgetSends = () => connection.collection('verificationSends').deleteMany({});

	beforeAll(async () => {
		({ app, connection } = await createE2eApp(withFakeOtpSender(sender)));
		await signup('e2e_rst', VerificationChannel.TELEGRAM, PHONE);
		await signup('e2e_rstm', VerificationChannel.EMAIL, EMAIL);
	});

	beforeEach(async () => {
		await forgetSends();
		sender.sent.length = 0;
	});

	afterAll(async () => {
		await app?.close();
	});

	it('answers the same for an unknown nick, and sends nothing (D-27)', async () => {
		const known = await request('e2e_rst');
		const unknown = await request('nobody_here');

		expect(unknown.data).toEqual(known.data);
		expect(known.data?.requestPasswordReset).toEqual({ resendAfterSec: 60, expiresInSec: 300 });
		await codeFor(PHONE);
		expect(sender.sent.map((item) => item.target)).toEqual([PHONE]);
	});

	it('the full reset: code in Telegram, new password, logged in, every old session ended', async () => {
		const before = (await login('e2e_rst', PASSWORD)).data!.login.accessToken;
		await request('e2e_rst');
		const code = await codeFor(PHONE);

		expect(onlyError(await verify('nobody_here', code)).message).toBe(Message.VERIFICATION_CODE_INVALID);
		const passed = await verify('e2e_rst', code);
		expect(passed.errors).toBeUndefined();
		const token = passed.data!.verifyPasswordResetCode.verificationToken;

		const done = await reset(token, 'second-password-2');
		expect(done.errors).toBeUndefined();
		expect((await getMe(done.data!.resetPassword.accessToken)).data?.getMe.memberNick).toBe('e2e_rst');
		expect(onlyError(await getMe(before)).code).toBe('UNAUTHENTICATED');
		expect(onlyError(await login('e2e_rst', PASSWORD)).message).toBe(Message.INVALID_CREDENTIALS);
		expect((await login('e2e_rst', 'second-password-2')).errors).toBeUndefined();

		// the token works once
		expect(onlyError(await reset(token, 'third-password-3'))).toEqual({
			code: 'BAD_REQUEST',
			message: Message.VERIFICATION_TOKEN_INVALID,
		});
	});

	it('an email member gets the code by email', async () => {
		await request('e2e_rstm');
		const code = await codeFor(EMAIL);
		const token = (await verify('e2e_rstm', code)).data!.verifyPasswordResetCode.verificationToken;
		expect((await reset(token, 'mail-password-2')).errors).toBeUndefined();
	});

	it('a signup token or a forged token cannot reset a password', async () => {
		const signupOnly = await signupToken(app, sender, VerificationChannel.TELEGRAM, '+998905550099');
		expect(onlyError(await reset(signupOnly, 'never-set-1')).message).toBe(Message.VERIFICATION_TOKEN_INVALID);
		expect(onlyError(await reset('a.b.c', 'never-set-1')).message).toBe(Message.VERIFICATION_TOKEN_INVALID);
	});

	it('the new password follows the D-26 rule', async () => {
		await request('e2e_rst');
		const token = (await verify('e2e_rst', await codeFor(PHONE))).data!.verifyPasswordResetCode.verificationToken;
		expect(onlyError(await reset(token, 'short'))).toEqual({
			code: 'BAD_REQUEST',
			message: Message.PASSWORD_TOO_SHORT,
		});
	});

	it('a blocked member gets no code, and the answer is still the same', async () => {
		await connection.collection('members').updateOne({ memberNick: 'e2e_rstm' }, { $set: { memberStatus: 'BLOCK' } });
		const response = await request('e2e_rstm');

		expect(response.data?.requestPasswordReset).toEqual({ resendAfterSec: 60, expiresInSec: 300 });
		await new Promise((resolve) => setTimeout(resolve, 200));
		expect(sender.sent).toEqual([]);
		await connection.collection('members').updateOne({ memberNick: 'e2e_rstm' }, { $set: { memberStatus: 'ACTIVE' } });
	});
});
