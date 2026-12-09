import { BadRequestException } from '@nestjs/common';
import { Message } from '../../libs/enums/common.enum';
import { VerificationChannel } from '../../libs/enums/verification.enum';
import { maskTarget, normalizeTarget } from './verification-target';

const { TELEGRAM, EMAIL } = VerificationChannel;

describe('verification targets (D-68)', () => {
	describe('normalizeTarget', () => {
		it('keeps an E.164 number for Telegram, without spaces or dashes', () => {
			expect(normalizeTarget(TELEGRAM, '+998901234567')).toBe('+998901234567');
			expect(normalizeTarget(TELEGRAM, ' +998 90-123-45-67 ')).toBe('+998901234567');
		});

		it.each(['998901234567', '+0998901234567', '+99890', 'j@mail.com', ''])(
			'refuses %p for Telegram with INVALID_PHONE',
			(raw) => {
				expect(() => normalizeTarget(TELEGRAM, raw)).toThrow(new BadRequestException(Message.INVALID_PHONE));
			},
		);

		it('trims and lower-cases an email, like memberEmail', () => {
			expect(normalizeTarget(EMAIL, '  J.Doe@Mail.COM ')).toBe('j.doe@mail.com');
		});

		it.each(['not-an-email', '+998901234567', `${'a'.repeat(250)}@x.com`])(
			'refuses %p for email with INVALID_EMAIL',
			(raw) => {
				expect(() => normalizeTarget(EMAIL, raw)).toThrow(new BadRequestException(Message.INVALID_EMAIL));
			},
		);
	});

	describe('maskTarget', () => {
		it('shows the country and operator code and the last two digits of a number', () => {
			expect(maskTarget(TELEGRAM, '+998901234567')).toBe('+99890***67');
		});

		it('shows the first letter and the domain of an email', () => {
			expect(maskTarget(EMAIL, 'jonibek@gmail.com')).toBe('j***@gmail.com');
		});
	});
});
