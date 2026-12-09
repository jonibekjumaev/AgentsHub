import { VerificationChannel, VerificationPurpose } from '../../libs/enums/verification.enum';
import { OtpUndeliverableError } from './otp-sender';
import { TelegramGatewaySender } from './telegram-gateway-sender';

const message = {
	channel: VerificationChannel.TELEGRAM,
	target: '+998901234567',
	code: '123456',
	purpose: VerificationPurpose.SIGNUP,
};

/** A fetch that answers each call with the next body, and records what was asked. */
const fakeFetch = (...bodies: unknown[]) => {
	const calls: { url: string; init: RequestInit }[] = [];
	const fn = jest.fn((url: string, init: RequestInit) => {
		calls.push({ url, init });
		const body = bodies.shift();
		return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
	});
	return { fn: fn as unknown as typeof fetch, calls };
};

describe('TelegramGatewaySender (D-68 step 7)', () => {
	beforeEach(() => jest.spyOn(console, 'warn').mockImplementation(() => undefined));

	it('checks the number, then sends our code with the same request_id (charged once) and the code lifetime as ttl', async () => {
		const { fn, calls } = fakeFetch(
			{ ok: true, result: { request_id: 'r1' } },
			{ ok: true, result: { request_id: 'r1' } },
		);
		await new TelegramGatewaySender('secret-token', fn).send(message);

		expect(calls.map((call) => call.url)).toEqual([
			'https://gatewayapi.telegram.org/checkSendAbility',
			'https://gatewayapi.telegram.org/sendVerificationMessage',
		]);
		expect(calls[0].init.headers).toMatchObject({ Authorization: 'Bearer secret-token' });
		expect(JSON.parse(calls[1].init.body as string)).toEqual({
			phone_number: '+998901234567',
			request_id: 'r1',
			code: '123456',
			ttl: 300,
			payload: 'SIGNUP',
		});
	});

	it('a number that cannot get messages → OtpUndeliverableError, nothing sent', async () => {
		const { fn, calls } = fakeFetch({ ok: false, error: 'PHONE_NUMBER_NOT_FOUND' });
		await expect(new TelegramGatewaySender('t', fn).send(message)).rejects.toBeInstanceOf(OtpUndeliverableError);
		expect(calls).toHaveLength(1);
	});

	it('account problems are provider errors, never "not on Telegram"', async () => {
		for (const error of ['ACCESS_TOKEN_INVALID', 'BALANCE_NOT_ENOUGH', 'PHONE_NUMBER_FLOOD', 'SOMETHING_NEW']) {
			const { fn } = fakeFetch({ ok: false, error });
			const failure = new TelegramGatewaySender('t', fn).send(message);
			await expect(failure).rejects.toThrow(`Telegram Gateway: ${error}`);
			await expect(failure).rejects.not.toBeInstanceOf(OtpUndeliverableError);
		}
	});

	it('a refused send or a non-JSON answer is a provider error', async () => {
		const refused = fakeFetch({ ok: true, result: { request_id: 'r2' } }, { ok: false, error: 'CODE_INVALID' });
		await expect(new TelegramGatewaySender('t', refused.fn).send(message)).rejects.toThrow(
			'Telegram Gateway: CODE_INVALID',
		);

		const html = jest.fn(() =>
			Promise.resolve(new Response('<html>502</html>', { status: 502 })),
		) as unknown as typeof fetch;
		await expect(new TelegramGatewaySender('t', html).send(message)).rejects.toThrow('HTTP 502 without JSON');
	});
});
