import { Logger } from '@nestjs/common';
import { VerificationChannel, VerificationPurpose } from '../../libs/enums/verification.enum';
import { OtpUndeliverableError } from './otp-sender';
import { composeOtpEmail, defaultEmailFrom, ResendEmailSender } from './resend-email-sender';

const message = {
	channel: VerificationChannel.EMAIL,
	target: 'jonik@mail.com',
	code: '483920',
	purpose: VerificationPurpose.SIGNUP,
};

type SentEmail = { from: string; to: string[]; subject: string; text: string; html: string; tags: unknown[] };
const sentBody = (init: RequestInit) => JSON.parse(init.body as string) as SentEmail;

/** A fetch that answers with the given status and body, and records what was asked. */
const fakeFetch = (status: number, body: string) => {
	const calls: { url: string; init: RequestInit }[] = [];
	const fn = jest.fn((url: string, init: RequestInit) => {
		calls.push({ url, init });
		return Promise.resolve(new Response(body, { status }));
	});
	return { fn: fn as unknown as typeof fetch, calls };
};

describe('ResendEmailSender (D-68 step 7)', () => {
	let warn: jest.SpyInstance;
	beforeEach(() => {
		warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
	});
	afterEach(() => jest.restoreAllMocks());

	it('sends our code to the member from the default address, with the key as a Bearer token', async () => {
		const { fn, calls } = fakeFetch(200, JSON.stringify({ id: 'e1' }));
		await new ResendEmailSender('re_secret', undefined, fn).send(message);

		expect(calls).toHaveLength(1);
		expect(calls[0].url).toBe('https://api.resend.com/emails');
		expect(calls[0].init.headers).toMatchObject({ Authorization: 'Bearer re_secret' });
		const body = sentBody(calls[0].init);
		expect(body).toMatchObject({
			from: defaultEmailFrom,
			to: ['jonik@mail.com'],
			tags: [{ name: 'purpose', value: 'SIGNUP' }],
		});
		expect(body.text).toContain('483920');
		expect(body.html).toContain('483920');
	});

	it('uses EMAIL_FROM when given', async () => {
		const { fn, calls } = fakeFetch(200, '{"id":"e2"}');
		await new ResendEmailSender('k', 'Test <t@example.com>', fn).send(message);
		expect(sentBody(calls[0].init).from).toBe('Test <t@example.com>');
	});

	it('a refusal is a provider error with Resend\'s name, never "undeliverable", and logs neither key nor code', async () => {
		for (const [status, name] of [
			[403, 'validation_error'],
			[429, 'daily_quota_exceeded'],
			[401, 'missing_api_key'],
		] as const) {
			const { fn } = fakeFetch(status, JSON.stringify({ name, message: 'x' }));
			const failure = new ResendEmailSender('re_secret', undefined, fn).send(message);
			await expect(failure).rejects.toThrow(`Resend: HTTP ${status} ${name}`);
			await expect(failure).rejects.not.toBeInstanceOf(OtpUndeliverableError);
		}
		const logged = warn.mock.calls.flat().join(' ');
		expect(logged).toContain('j***@mail.com');
		expect(logged).not.toContain('re_secret');
		expect(logged).not.toContain('483920');
		expect(logged).not.toContain('jonik@mail.com');
	});

	it('a non-JSON error page is a provider error too', async () => {
		const { fn } = fakeFetch(502, '<html>Bad gateway</html>');
		await expect(new ResendEmailSender('k', undefined, fn).send(message)).rejects.toThrow('Resend: HTTP 502 no JSON');
	});
});

describe('composeOtpEmail (D-68 step 7)', () => {
	it('each purpose has its own subject; Uzbek comes first, then English; the lifetime is the code TTL', () => {
		const subjects = Object.values(VerificationPurpose).map((purpose) => composeOtpEmail('111222', purpose).subject);
		expect(new Set(subjects).size).toBe(subjects.length);

		const { text } = composeOtpEmail('111222', VerificationPurpose.RESET_PASSWORD);
		expect(text.indexOf('parolingizni')).toBeLessThan(text.indexOf('password reset'));
		expect(text).toContain('5 daqiqa');
		expect(text).toContain('5 minutes');
	});

	it('contains no Cyrillic', () => {
		for (const purpose of Object.values(VerificationPurpose)) {
			const { subject, text, html } = composeOtpEmail('111222', purpose);
			expect(`${subject}${text}${html}`).not.toMatch(/[Ѐ-ӿ]/);
		}
	});
});
