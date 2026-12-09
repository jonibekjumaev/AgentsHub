import { INestApplication } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Message } from '../src/libs/enums/common.enum';
import { VerificationChannel, VerificationPurpose } from '../src/libs/enums/verification.enum';
import { VerificationService } from '../src/components/verification/verification.service';
import { AuthService } from '../src/components/auth/auth.service';
import { createE2eApp, gql, onlyError } from './e2e/e2e-app';
import { FakeOtpSender, withFakeOtpSender } from './e2e/fake-otp-sender';

/**
 * D-68 through GraphQL, on the in-memory mongod: codes, tokens and the sending limits. A fake sender keeps the codes
 * instead of sending them; numbers starting with +99899 play "not on Telegram".
 */
const REQUEST = `mutation ($input: VerificationCodeRequest!) {
	requestSignupCode(input: $input) { channel maskedTarget resendAfterSec expiresInSec }
}`;
const VERIFY = `mutation ($input: VerificationCodeCheck!) {
	verifySignupCode(input: $input) { verificationToken expiresInSec }
}`;

type Sent = { requestSignupCode: Record<string, unknown> };
type Passed = { verifySignupCode: { verificationToken: string; expiresInSec: number } };

describe('verification codes (D-68, e2e)', () => {
	let app: INestApplication;
	let sender: FakeOtpSender;
	let codes: Model<Record<string, unknown>>;
	let sends: Model<Record<string, unknown>>;
	let service: VerificationService;

	const request = (channel: VerificationChannel, target: string) =>
		gql<Sent>(app, REQUEST, { input: { channel, target } });
	const verify = (channel: VerificationChannel, target: string, verificationCode: string) =>
		gql<Passed>(app, VERIFY, { input: { channel, target, verificationCode } });
	const wrongCode = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, '0');
	/** Sends recorded earlier for a target or address, as if made `minutesAgo` minutes ago. */
	const pastSends = (count: number, fields: Record<string, unknown>, minutesAgo = 10) =>
		sends.collection.insertMany(
			Array.from({ length: count }, () => ({
				channel: VerificationChannel.EMAIL,
				target: 'someone@else.com',
				purpose: VerificationPurpose.SIGNUP,
				address: '203.0.113.9',
				createdAt: new Date(Date.now() - minutesAgo * 60 * 1000),
				...fields,
			})),
		);

	beforeAll(async () => {
		sender = new FakeOtpSender();
		({ app } = await createE2eApp(withFakeOtpSender(sender)));
		codes = app.get(getModelToken('VerificationCode'));
		sends = app.get(getModelToken('VerificationSend'));
		service = app.get(VerificationService);
		await Promise.all([codes.syncIndexes(), sends.syncIndexes()]);
	});

	beforeEach(async () => {
		await Promise.all([codes.deleteMany({}), sends.deleteMany({})]);
		delete process.env.VERIFICATION_TELEGRAM_DAILY_CAP;
	});

	afterAll(async () => {
		await app?.close();
	});

	it('sends a code to Telegram, and the right code returns a token that proves the number', async () => {
		const sent = await request(VerificationChannel.TELEGRAM, '+998901234567');
		expect(sent.data?.requestSignupCode).toEqual({
			channel: 'TELEGRAM',
			maskedTarget: '+99890***67',
			resendAfterSec: 60,
			expiresInSec: 300,
		});

		const passed = await verify(VerificationChannel.TELEGRAM, '+998901234567', sender.lastCodeFor('+998901234567'));
		const { verificationToken, expiresInSec } = passed.data!.verifySignupCode;
		expect(expiresInSec).toBe(900);
		await expect(service.readToken(verificationToken, VerificationPurpose.SIGNUP)).resolves.toEqual({
			channel: VerificationChannel.TELEGRAM,
			target: '+998901234567',
		});
	});

	it('stores only a hash of the code, never the code', async () => {
		await request(VerificationChannel.EMAIL, 'hash@mail.com');
		const code = sender.lastCodeFor('hash@mail.com');
		const stored = await codes.collection.findOne({ target: 'hash@mail.com' });
		expect(stored?.codeHash).toMatch(/^[0-9a-f]{64}$/);
		expect(JSON.stringify(stored)).not.toContain(code);
	});

	it('normalizes an email, so the code works however the address was typed', async () => {
		await request(VerificationChannel.EMAIL, '  J.Doe@Mail.COM ');
		const code = sender.lastCodeFor('j.doe@mail.com');
		const passed = await verify(VerificationChannel.EMAIL, 'j.doe@mail.com', code);
		expect(passed.errors).toBeUndefined();
	});

	it('a code works once', async () => {
		await request(VerificationChannel.EMAIL, 'once@mail.com');
		const code = sender.lastCodeFor('once@mail.com');
		expect((await verify(VerificationChannel.EMAIL, 'once@mail.com', code)).errors).toBeUndefined();
		expect(onlyError(await verify(VerificationChannel.EMAIL, 'once@mail.com', code))).toEqual({
			code: 'BAD_REQUEST',
			message: Message.VERIFICATION_CODE_INVALID,
		});
	});

	it('after 5 wrong codes the code is thrown away, even the right one fails', async () => {
		await request(VerificationChannel.EMAIL, 'guess@mail.com');
		const code = sender.lastCodeFor('guess@mail.com');
		for (let i = 0; i < 5; i++) {
			expect(onlyError(await verify(VerificationChannel.EMAIL, 'guess@mail.com', wrongCode(code))).message).toBe(
				Message.VERIFICATION_CODE_INVALID,
			);
		}
		expect(await codes.countDocuments({ target: 'guess@mail.com' })).toBe(0);
		expect(onlyError(await verify(VerificationChannel.EMAIL, 'guess@mail.com', code)).message).toBe(
			Message.VERIFICATION_CODE_INVALID,
		);
	});

	it('parallel guesses cannot go past 5 tries', async () => {
		await request(VerificationChannel.EMAIL, 'race@mail.com');
		const code = sender.lastCodeFor('race@mail.com');
		// on the service directly: ten requests at once through supertest only test the test server's sockets
		const results = await Promise.allSettled(
			Array.from({ length: 10 }, () =>
				service.verifyCode(VerificationPurpose.SIGNUP, VerificationChannel.EMAIL, 'race@mail.com', wrongCode(code)),
			),
		);
		expect(results.every((result) => result.status === 'rejected')).toBe(true);
		expect(await codes.countDocuments({ target: 'race@mail.com' })).toBe(0);
		await expect(
			service.verifyCode(VerificationPurpose.SIGNUP, VerificationChannel.EMAIL, 'race@mail.com', code),
		).rejects.toThrow(Message.VERIFICATION_CODE_INVALID);
	});

	it('of two requests with the same right code, only one gets a token', async () => {
		await request(VerificationChannel.EMAIL, 'twice@mail.com');
		const code = sender.lastCodeFor('twice@mail.com');
		const results = await Promise.allSettled(
			Array.from({ length: 2 }, () =>
				service.verifyCode(VerificationPurpose.SIGNUP, VerificationChannel.EMAIL, 'twice@mail.com', code),
			),
		);
		expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
	});

	it('an expired code fails', async () => {
		await request(VerificationChannel.EMAIL, 'late@mail.com');
		await codes.updateOne({ target: 'late@mail.com' }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
		expect(
			onlyError(await verify(VerificationChannel.EMAIL, 'late@mail.com', sender.lastCodeFor('late@mail.com'))).message,
		).toBe(Message.VERIFICATION_CODE_INVALID);
	});

	it('a new code replaces the old one', async () => {
		await request(VerificationChannel.EMAIL, 'again@mail.com');
		const first = sender.lastCodeFor('again@mail.com');
		await sends.updateMany({}, { $set: { createdAt: new Date(Date.now() - 2 * 60 * 1000) } }); // past the wait
		await request(VerificationChannel.EMAIL, 'again@mail.com');
		const second = sender.lastCodeFor('again@mail.com');
		if (first !== second) {
			expect(onlyError(await verify(VerificationChannel.EMAIL, 'again@mail.com', first)).message).toBe(
				Message.VERIFICATION_CODE_INVALID,
			);
		}
		expect((await verify(VerificationChannel.EMAIL, 'again@mail.com', second)).errors).toBeUndefined();
	});

	it('refuses a target that does not fit the channel', async () => {
		expect(onlyError(await request(VerificationChannel.TELEGRAM, 'j@mail.com'))).toEqual({
			code: 'BAD_REQUEST',
			message: Message.INVALID_PHONE,
		});
		expect(onlyError(await request(VerificationChannel.EMAIL, '+998901234567'))).toEqual({
			code: 'BAD_REQUEST',
			message: Message.INVALID_EMAIL,
		});
		expect(sender.sent.filter((item) => item.target === 'j@mail.com')).toHaveLength(0);
	});

	it('a number that is not on Telegram gets NOT_ON_TELEGRAM, and no code stays valid', async () => {
		expect(onlyError(await request(VerificationChannel.TELEGRAM, '+998991234567'))).toEqual({
			code: 'BAD_REQUEST',
			message: Message.NOT_ON_TELEGRAM,
		});
		expect(await codes.countDocuments({ target: '+998991234567' })).toBe(0);
	});

	describe('sending limits', () => {
		it('one code a minute per target', async () => {
			await request(VerificationChannel.EMAIL, 'wait@mail.com');
			expect(onlyError(await request(VerificationChannel.EMAIL, 'wait@mail.com'))).toEqual({
				code: 'TOO_MANY_REQUESTS',
				message: Message.VERIFICATION_RESEND_WAIT,
			});
		});

		it('parallel requests to one target send at most one code', async () => {
			const results = await Promise.allSettled(
				Array.from({ length: 10 }, () =>
					service.requestCode(VerificationPurpose.SIGNUP, VerificationChannel.EMAIL, 'burst@mail.com', '198.51.100.7'),
				),
			);
			expect(sender.sent.filter((item) => item.target === 'burst@mail.com').length).toBeLessThanOrEqual(1);
			expect(results.filter((result) => result.status === 'rejected').length).toBeGreaterThanOrEqual(9);
		});

		it('at most 5 codes an hour per target', async () => {
			await pastSends(5, { target: 'hour@mail.com' });
			expect(onlyError(await request(VerificationChannel.EMAIL, 'hour@mail.com'))).toEqual({
				code: 'TOO_MANY_REQUESTS',
				message: Message.TOO_MANY_VERIFICATION_REQUESTS,
			});
		});

		it('at most 10 codes a day per target', async () => {
			await pastSends(10, { target: 'day@mail.com' }, 120);
			expect(onlyError(await request(VerificationChannel.EMAIL, 'day@mail.com')).message).toBe(
				Message.TOO_MANY_VERIFICATION_REQUESTS,
			);
		});

		it('at most 20 codes an hour per client address, whatever the targets', async () => {
			await request(VerificationChannel.EMAIL, 'first@mail.com');
			const { address } = (await sends.findOne({ target: 'first@mail.com' }).lean().exec()) as { address: string };
			await pastSends(19, { address });
			expect(onlyError(await request(VerificationChannel.EMAIL, 'other@mail.com')).message).toBe(
				Message.TOO_MANY_VERIFICATION_REQUESTS,
			);
		});

		it('a refused request is not counted', async () => {
			await pastSends(5, { target: 'counted@mail.com' });
			await request(VerificationChannel.EMAIL, 'counted@mail.com');
			expect(await sends.countDocuments({ target: 'counted@mail.com' })).toBe(5);
		});

		it('the daily Telegram cap pauses Telegram codes for the whole site; email still works', async () => {
			process.env.VERIFICATION_TELEGRAM_DAILY_CAP = '3';
			await pastSends(3, { channel: VerificationChannel.TELEGRAM, target: '+998900000000' });
			expect(onlyError(await request(VerificationChannel.TELEGRAM, '+998907654321'))).toEqual({
				code: 'SERVICE_UNAVAILABLE',
				message: Message.VERIFICATION_UNAVAILABLE,
			});
			expect((await request(VerificationChannel.EMAIL, 'still@mail.com')).errors).toBeUndefined();
		});
	});

	describe('tokens', () => {
		const tokenFor = async (target: string) => {
			await request(VerificationChannel.EMAIL, target);
			const passed = await verify(VerificationChannel.EMAIL, target, sender.lastCodeFor(target));
			return passed.data!.verifySignupCode.verificationToken;
		};

		it('a signup token is no good for another purpose', async () => {
			const token = await tokenFor('purpose@mail.com');
			await expect(service.readToken(token, VerificationPurpose.RESET_PASSWORD)).rejects.toThrow(
				Message.VERIFICATION_TOKEN_INVALID,
			);
		});

		it('a changed token is refused', async () => {
			const token = await tokenFor('tamper@mail.com');
			const [header, payload, signature] = token.split('.');
			const claims = JSON.parse(Buffer.from(payload, 'base64url').toString()) as Record<string, unknown>;
			const forged = Buffer.from(JSON.stringify({ ...claims, target: 'victim@mail.com' })).toString('base64url');
			await expect(service.readToken(`${header}.${forged}.${signature}`, VerificationPurpose.SIGNUP)).rejects.toThrow(
				Message.VERIFICATION_TOKEN_INVALID,
			);
		});

		it('a verification token is not a login token, and a login token is not a verification token', async () => {
			const token = await tokenFor('kinds@mail.com');
			await expect(app.get(AuthService).verifyToken(token)).rejects.toThrow();
			const login = await app
				.get(AuthService)
				.createToken({ _id: '507f1f77bcf86cd799439011', memberType: 'USER', memberNick: 'someone' } as never);
			await expect(service.readToken(login, VerificationPurpose.SIGNUP)).rejects.toThrow(
				Message.VERIFICATION_TOKEN_INVALID,
			);
		});
	});
});
