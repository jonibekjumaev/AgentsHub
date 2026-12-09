import { INestApplication } from '@nestjs/common';
import { Message } from '../src/libs/enums/common.enum';
import { VerificationChannel } from '../src/libs/enums/verification.enum';
import { createE2eApp, gql, onlyError } from './e2e/e2e-app';
import { FakeOtpSender, signupToken, withFakeOtpSender } from './e2e/fake-otp-sender';

/** D-68: a password change ends every session from before; only the token it returns goes on working. */
describe('sessions end on a password change (D-68, e2e)', () => {
	let app: INestApplication;
	const sender = new FakeOtpSender();
	const PASSWORD = 'first-password-1';
	const NEW_PASSWORD = 'second-password-2';

	const login = async (memberPassword: string) => {
		const response = await gql<{ login: { accessToken: string } }>(
			app,
			`mutation ($input: LoginInput!) { login(input: $input) { accessToken } }`,
			{ input: { memberNick: 'e2e_sess', memberPassword } },
		);
		if (response.errors) throw new Error(response.errors[0].message);
		return response.data!.login.accessToken;
	};
	const getMe = (token: string) =>
		gql<{ getMe: { memberNick: string } }>(app, `query { getMe { memberNick } }`, {}, token);
	const changePassword = (token: string, currentPassword: string, newPassword: string) =>
		gql<{ changePassword: { accessToken: string; memberNick: string } }>(
			app,
			`mutation ($input: ChangePasswordInput!) { changePassword(input: $input) { memberNick accessToken } }`,
			{ input: { currentPassword, newPassword } },
			token,
		);

	beforeAll(async () => {
		({ app } = await createE2eApp(withFakeOtpSender(sender)));
		const verificationToken = await signupToken(app, sender, VerificationChannel.EMAIL, 'sessions@e2e.test');
		const signup = await gql(app, `mutation ($input: MemberInput!) { signup(input: $input) { _id } }`, {
			input: { memberNick: 'e2e_sess', memberPassword: PASSWORD, memberType: 'USER', verificationToken },
		});
		if (signup.errors) throw new Error(signup.errors[0].message);
	});

	afterAll(async () => {
		await app?.close();
	});

	it('a wrong current password changes nothing: every session keeps working', async () => {
		const phone = await login(PASSWORD);
		const response = await changePassword(phone, 'not-the-password', NEW_PASSWORD);

		expect(onlyError(response)).toEqual({ code: 'BAD_REQUEST', message: Message.WRONG_PASSWORD });
		expect((await getMe(phone)).data?.getMe.memberNick).toBe('e2e_sess');
	});

	it('ends the other devices and the old token of this one; the returned token works', async () => {
		const laptop = await login(PASSWORD);
		const phone = await login(PASSWORD);

		const response = await changePassword(laptop, PASSWORD, NEW_PASSWORD);
		expect(response.errors).toBeUndefined();
		const fresh = response.data!.changePassword.accessToken;
		expect(fresh).not.toBe(laptop);

		for (const old of [laptop, phone]) {
			expect(onlyError(await getMe(old))).toEqual({ code: 'UNAUTHENTICATED', message: Message.NOT_AUTHENTICATED });
		}
		expect((await getMe(fresh)).data?.getMe.memberNick).toBe('e2e_sess');
	});

	it('the old password no longer logs in; the new one does, and its token works', async () => {
		await expect(login(PASSWORD)).rejects.toThrow();
		const token = await login(NEW_PASSWORD);
		expect((await getMe(token)).data?.getMe.memberNick).toBe('e2e_sess');
	});

	it('a guest gets nothing from changePassword', async () => {
		const response = await gql(
			app,
			`mutation { changePassword(input: { currentPassword: "a", newPassword: "b" }) { _id } }`,
		);
		expect(onlyError(response).code).toBe('UNAUTHENTICATED');
	});
});
