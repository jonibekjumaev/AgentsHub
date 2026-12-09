import { INestApplication } from '@nestjs/common';
import { Connection } from 'mongoose';
import { Message } from '../src/libs/enums/common.enum';
import { VerificationChannel, VerificationPurpose } from '../src/libs/enums/verification.enum';
import { createE2eApp, gql, onlyError } from './e2e/e2e-app';
import { FakeOtpSender, signupToken, withFakeOtpSender } from './e2e/fake-otp-sender';

type Contacts = {
	memberAuthType: string;
	memberPhone: string | null;
	memberPhoneVerified: boolean | null;
	memberEmail: string | null;
	memberEmailVerified: boolean | null;
};

/** D-68 step 5: changing or adding the verified phone number (Telegram) or email, through GraphQL. */
describe('verified channel change (D-68, e2e)', () => {
	let app: INestApplication;
	let connection: Connection;
	const sender = new FakeOtpSender();
	const PASSWORD = 'channel-password-1';
	const tokens: Record<string, string> = {};

	const signup = async (memberNick: string, channel: VerificationChannel, target: string) => {
		const verificationToken = await signupToken(app, sender, channel, target);
		const response = await gql<{ signup: { accessToken: string } }>(
			app,
			`mutation ($input: MemberInput!) { signup(input: $input) { accessToken } }`,
			{ input: { memberNick, memberPassword: PASSWORD, memberType: 'USER', verificationToken } },
		);
		if (response.errors) throw new Error(response.errors[0].message);
		tokens[memberNick] = response.data!.signup.accessToken;
	};
	const contacts = async (memberNick: string) =>
		(
			await gql<{ getMe: Contacts }>(
				app,
				`query { getMe { memberAuthType memberPhone memberPhoneVerified memberEmail memberEmailVerified } }`,
				{},
				tokens[memberNick],
			)
		).data!.getMe;
	const request = (
		memberNick: string | null,
		channel: VerificationChannel,
		target: string,
		currentPassword = PASSWORD,
	) =>
		gql<{ requestChannelChangeCode: { maskedTarget: string } }>(
			app,
			`mutation ($input: ChannelChangeRequest!) { requestChannelChangeCode(input: $input) { maskedTarget } }`,
			{ input: { channel, target, currentPassword } },
			memberNick ? tokens[memberNick] : undefined,
		);
	const change = (memberNick: string, channel: VerificationChannel, target: string, verificationCode: string) =>
		gql<{ changeVerifiedChannel: Contacts }>(
			app,
			`mutation ($input: ChannelChangeCheck!) {
				changeVerifiedChannel(input: $input) { memberAuthType memberPhone memberPhoneVerified memberEmail memberEmailVerified }
			}`,
			{ input: { channel, target, verificationCode } },
			tokens[memberNick],
		);

	beforeAll(async () => {
		({ app, connection } = await createE2eApp(withFakeOtpSender(sender)));
		await signup('e2e_chg', VerificationChannel.TELEGRAM, '+998905550021');
		await signup('e2e_chg2', VerificationChannel.EMAIL, 'chg.two@e2e.test');
		await signup('e2e_chg3', VerificationChannel.EMAIL, 'chg.three@e2e.test');
	});

	beforeEach(async () => {
		await connection.collection('verificationSends').deleteMany({});
		sender.sent.length = 0;
	});

	afterAll(async () => {
		await app?.close();
	});

	it('needs a session and the current password; a wrong one sends nothing', async () => {
		expect(onlyError(await request(null, VerificationChannel.EMAIL, 'new@e2e.test')).code).toBe('UNAUTHENTICATED');
		expect(onlyError(await request('e2e_chg', VerificationChannel.EMAIL, 'new@e2e.test', 'wrong-password'))).toEqual({
			code: 'BAD_REQUEST',
			message: Message.WRONG_PASSWORD,
		});
		expect(sender.sent).toEqual([]);
	});

	it('a Telegram member adds an email: verified, reset codes go there now, the session goes on', async () => {
		const sent = await request('e2e_chg', VerificationChannel.EMAIL, ' Chg.One@E2E.test ');
		expect(sent.data?.requestChannelChangeCode.maskedTarget).toBe('c***@e2e.test');
		expect(sender.sent).toEqual([expect.objectContaining({ purpose: VerificationPurpose.CHANGE_CHANNEL })]);

		const done = await change(
			'e2e_chg',
			VerificationChannel.EMAIL,
			'chg.one@e2e.test',
			sender.lastCodeFor('chg.one@e2e.test'),
		);
		expect(done.errors).toBeUndefined();
		expect(done.data?.changeVerifiedChannel).toEqual({
			memberAuthType: 'EMAIL',
			memberPhone: '+998905550021',
			memberPhoneVerified: true,
			memberEmail: 'chg.one@e2e.test',
			memberEmailVerified: true,
		});
		expect((await contacts('e2e_chg')).memberEmailVerified).toBe(true); // the old token still works

		// the 60 s per-target wait is shared by every purpose, so forget the change code's send first
		await connection.collection('verificationSends').deleteMany({});
		sender.sent.length = 0;
		await gql(app, `mutation { requestPasswordReset(input: { memberNick: "e2e_chg" }) { resendAfterSec } }`);
		await new Promise((resolve) => setTimeout(resolve, 200)); // the reset code is sent in the background
		expect(sender.sent.map((item) => item.target)).toEqual(['chg.one@e2e.test']);
	});

	it('the same verified value again → CHANNEL_UNCHANGED, nothing sent', async () => {
		expect(onlyError(await request('e2e_chg2', VerificationChannel.EMAIL, 'chg.two@e2e.test')).message).toBe(
			Message.CHANNEL_UNCHANGED,
		);
		expect(sender.sent).toEqual([]);
	});

	it('a code works only for the member who asked for it', async () => {
		await request('e2e_chg2', VerificationChannel.TELEGRAM, '+998905550022');
		const code = sender.lastCodeFor('+998905550022');

		expect(onlyError(await change('e2e_chg3', VerificationChannel.TELEGRAM, '+998905550022', code)).message).toBe(
			Message.VERIFICATION_CODE_INVALID,
		);
		const done = await change('e2e_chg2', VerificationChannel.TELEGRAM, '+998905550022', code);
		expect(done.data?.changeVerifiedChannel).toMatchObject({ memberAuthType: 'TELEGRAM', memberPhoneVerified: true });

		// single use
		expect(onlyError(await change('e2e_chg2', VerificationChannel.TELEGRAM, '+998905550022', code)).message).toBe(
			Message.VERIFICATION_CODE_INVALID,
		);
	});

	it("another member's verified value → CONFLICT, told only after the right code", async () => {
		const sent = await request('e2e_chg3', VerificationChannel.EMAIL, 'chg.two@e2e.test');
		expect(sent.errors).toBeUndefined();
		const conflict = await change(
			'e2e_chg3',
			VerificationChannel.EMAIL,
			'chg.two@e2e.test',
			sender.lastCodeFor('chg.two@e2e.test'),
		);
		expect(onlyError(conflict)).toEqual({ code: 'CONFLICT', message: Message.TARGET_ALREADY_REGISTERED });
		expect((await contacts('e2e_chg3')).memberEmail).toBe('chg.three@e2e.test');
	});

	it('replacing the phone number frees the old one for its next owner', async () => {
		await request('e2e_chg', VerificationChannel.TELEGRAM, '+998905550023');
		const done = await change(
			'e2e_chg',
			VerificationChannel.TELEGRAM,
			'+998905550023',
			sender.lastCodeFor('+998905550023'),
		);
		expect(done.data?.changeVerifiedChannel).toMatchObject({
			memberAuthType: 'TELEGRAM',
			memberPhone: '+998905550023',
		});

		await expect(signup('e2e_chg4', VerificationChannel.TELEGRAM, '+998905550021')).resolves.toBeUndefined();
	});

	it('other members never see whether a contact is verified', async () => {
		const member = await connection.collection('members').findOne({ memberNick: 'e2e_chg' });
		const response = await gql<{
			getMember: { memberPhoneVerified: boolean | null; memberEmailVerified: boolean | null };
		}>(
			app,
			`query ($id: String!) { getMember(memberId: $id) { memberPhoneVerified memberEmailVerified } }`,
			{ id: String(member!._id) },
			tokens['e2e_chg3'],
		);
		expect(response.data?.getMember).toEqual({ memberPhoneVerified: null, memberEmailVerified: null });
	});
});
