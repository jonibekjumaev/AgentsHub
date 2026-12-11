import { Logger } from '@nestjs/common';
import { verificationCodeTtlMs } from '../../libs/config';
import { VerificationChannel, VerificationPurpose } from '../../libs/enums/verification.enum';
import type { OtpMessage, OtpSender } from './otp-sender';
import { maskTarget } from './verification-target';

const API_URL = 'https://api.resend.com/emails';
const TIMEOUT_MS = 10_000;
/** The sending address; the domain must be verified in Resend. EMAIL_FROM overrides it. */
export const defaultEmailFrom = 'AiHubs <no-reply@mail.aihubs.uz>';

/** Subject and first line per purpose, Uzbek first, then English (the client's languages). */
const wording: Record<VerificationPurpose, { subject: string; uz: string; en: string }> = {
	[VerificationPurpose.SIGNUP]: {
		subject: 'AiHubs: tasdiqlash kodi / verification code',
		uz: "AiHubs'da ro'yxatdan o'tish kodingiz:",
		en: 'Your AiHubs sign-up code:',
	},
	[VerificationPurpose.RESET_PASSWORD]: {
		subject: 'AiHubs: parolni tiklash kodi / password reset code',
		uz: 'AiHubs parolingizni tiklash kodi:',
		en: 'Your AiHubs password reset code:',
	},
	[VerificationPurpose.CHANGE_CHANNEL]: {
		subject: 'AiHubs: emailni tasdiqlash kodi / email confirmation code',
		uz: 'Bu emailni AiHubs hisobingizga ulash kodi:',
		en: 'The code to connect this email to your AiHubs account:',
	},
};

/** The email's text and HTML. The code is digits only and the wording is ours, so nothing needs escaping. */
export const composeOtpEmail = (code: string, purpose: VerificationPurpose) => {
	const words = wording[purpose];
	const minutes = Math.round(verificationCodeTtlMs / 60_000);
	const uzNote = `Kod ${minutes} daqiqa amal qiladi. Uni hech kimga bermang. Agar siz so'ramagan bo'lsangiz, bu xatni e'tiborsiz qoldiring.`;
	const enNote = `The code is valid for ${minutes} minutes. Never share it. If you didn't ask for it, ignore this email.`;

	const text = [words.uz, code, uzNote, '', words.en, code, enNote].join('\n');
	const block = (lead: string, note: string) =>
		`<p style="margin:0 0 8px">${lead}</p>` +
		`<p style="margin:0 0 8px;font-size:28px;font-weight:700;letter-spacing:6px">${code}</p>` +
		`<p style="margin:0;color:#555;font-size:13px">${note}</p>`;
	const html =
		'<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;color:#111;max-width:480px">' +
		block(words.uz, uzNote) +
		'<hr style="border:none;border-top:1px solid #ddd;margin:20px 0">' +
		block(words.en, enNote) +
		'</div>';
	return { subject: words.subject, text, html };
};

/**
 * D-68 step 7: codes by email through Resend (https://resend.com/docs/api-reference/emails/send-email). Like the
 * Telegram sender it only delivers the code VerificationService made.
 *
 * Resend accepts any well-formed address and reports bounces later, so an email target is never
 * OtpUndeliverableError: every refusal (bad key, unverified domain, quota: 100 a day on the free plan) is a provider
 * error, and the member gets VERIFICATION_UNAVAILABLE. Resend's error name is logged; the key and the code never.
 */
export class ResendEmailSender implements OtpSender {
	private readonly logger = new Logger('ResendEmailSender');

	constructor(
		private readonly apiKey: string,
		private readonly from: string = defaultEmailFrom,
		private readonly fetchFn: typeof fetch = fetch,
	) {}

	public async send({ target, code, purpose }: OtpMessage): Promise<void> {
		const { subject, text, html } = composeOtpEmail(code, purpose);
		const response = await this.fetchFn(API_URL, {
			method: 'POST',
			headers: { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json' },
			body: JSON.stringify({
				from: this.from,
				to: [target],
				subject,
				text,
				html,
				tags: [{ name: 'purpose', value: purpose }],
			}),
			signal: AbortSignal.timeout(TIMEOUT_MS),
		});
		if (response.ok) return;

		// errors come as JSON with a `name` (validation_error, daily_quota_exceeded…); anything else is just the status
		let name = 'UNKNOWN';
		try {
			const body = (await response.json()) as { name?: unknown };
			if (typeof body.name === 'string') name = body.name;
		} catch {
			name = 'no JSON';
		}
		this.logger.warn(
			`Resend refused ${maskTarget(VerificationChannel.EMAIL, target)}: HTTP ${response.status} ${name}`,
		);
		throw new Error(`Resend: HTTP ${response.status} ${name}`);
	}
}
