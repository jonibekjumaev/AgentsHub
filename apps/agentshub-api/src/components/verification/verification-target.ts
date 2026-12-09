import { BadRequestException } from '@nestjs/common';
import { isEmail } from 'class-validator';
import { e164PhoneRegex, memberEmailMaxLength } from '../../libs/config';
import { Message } from '../../libs/enums/common.enum';
import { VerificationChannel } from '../../libs/enums/verification.enum';

/**
 * D-68: the one stored form of a target, so "+998 90…" and "J@Mail.com" can't dodge the limits or the unique checks.
 * TELEGRAM: an E.164 number (D-25), spaces and dashes removed. EMAIL: trimmed and lower-cased, like memberEmail.
 */
export const normalizeTarget = (channel: VerificationChannel, raw: string): string => {
	if (channel === VerificationChannel.TELEGRAM) {
		const phone = raw.replace(/[\s-]/g, '');
		if (!e164PhoneRegex.test(phone)) throw new BadRequestException(Message.INVALID_PHONE);
		return phone;
	}
	const email = raw.trim().toLowerCase();
	if (email.length > memberEmailMaxLength || !isEmail(email)) throw new BadRequestException(Message.INVALID_EMAIL);
	return email;
};

/** "+99890***12" / "j***@gmail.com": enough for the member to recognise, not enough to read off a screen. */
export const maskTarget = (channel: VerificationChannel, target: string): string => {
	if (channel === VerificationChannel.TELEGRAM) return `${target.slice(0, 6)}***${target.slice(-2)}`;
	const at = target.lastIndexOf('@');
	return `${target.slice(0, 1)}***${target.slice(at)}`;
};
