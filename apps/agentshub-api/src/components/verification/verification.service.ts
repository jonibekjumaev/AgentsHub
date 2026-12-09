import {
	BadRequestException,
	ConflictException,
	HttpException,
	HttpStatus,
	Inject,
	Injectable,
	Logger,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { JwtService } from '@nestjs/jwt';
import { Model } from 'mongoose';
import { createHmac, randomInt, timingSafeEqual } from 'crypto';
import {
	verificationAddressHourLimit,
	verificationCodeLength,
	verificationCodeTtlMs,
	verificationMaxAttempts,
	verificationResendAfterMs,
	verificationTargetDayLimit,
	verificationTargetHourLimit,
	verificationTelegramDailyCap,
	verificationTokenTtlSec,
} from '../../libs/config';
import { Message } from '../../libs/enums/common.enum';
import { VerificationChannel, VerificationPurpose } from '../../libs/enums/verification.enum';
import { VerificationCodeSent, VerificationPassed } from '../../libs/dto/verification/verification';
import { OTP_SENDERS, OtpUndeliverableError } from './otp-sender';
import type { OtpSenders } from './otp-sender';
import { maskTarget, normalizeTarget } from './verification-target';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

interface VerificationCodeDoc {
	_id: unknown;
	codeHash: string;
	attempts: number;
}

/** The claims of a verification token (D-68). `typ` keeps it from ever passing for another kind of token. */
interface VerificationClaims {
	typ: 'verification';
	purpose: VerificationPurpose;
	channel: VerificationChannel;
	target: string;
	// RESET_PASSWORD: the member's memberTokenVersion when the code was checked. The reset raises it, so the token
	// works once
	sv?: number;
}

/**
 * Binds a code to one member (CHANGE_CHANNEL): the member's id goes into the code's HMAC, so a code asked for by one
 * account never works for another, even when both name the same phone number or email.
 */
export interface CodeOptions {
	now?: Date;
	subject?: string;
}

/** What a valid verification token proves: this target, on this channel, belongs to whoever holds the token. */
export interface VerifiedTarget {
	channel: VerificationChannel;
	target: string;
	/** see VerificationClaims.sv */
	sessionVersion?: number;
}

/** 429 with the status kept on the way to the client, like LoginThrottle (D-51). */
const tooManyRequests = (message: Message) =>
	new HttpException(
		HttpException.createBody(message, 'Too Many Requests', HttpStatus.TOO_MANY_REQUESTS),
		HttpStatus.TOO_MANY_REQUESTS,
	);

const unavailable = () =>
	new HttpException(
		HttpException.createBody(Message.VERIFICATION_UNAVAILABLE, 'Service Unavailable', HttpStatus.SERVICE_UNAVAILABLE),
		HttpStatus.SERVICE_UNAVAILABLE,
	);

/**
 * D-68: one-time codes sent to a phone number (in Telegram) or an email, for signup, password reset and changing the
 * verified channel.
 *
 * - Codes are 6 random digits (crypto.randomInt), live 5 minutes and allow 5 wrong tries. Only an HMAC keyed with the
 *   server secret is stored, bound to the purpose, channel and target, so a leaked database reveals no codes and a code
 *   never works for another purpose; a CHANGE_CHANNEL code is also bound to the member who asked for it. A right
 *   code is deleted at once: it works once.
 * - Sending is limited per target, per client address and, for paid Telegram codes, for the whole site per day. Every
 *   attempt to send counts, also one that fails, so failures can't be used to send for free.
 * - A right code turns into a short-lived signed token; the next step (signup) takes the target from the token, never
 *   from its own input.
 */
@Injectable()
export class VerificationService {
	private readonly logger = new Logger('VerificationService');

	constructor(
		@InjectModel('VerificationCode') private readonly codeModel: Model<VerificationCodeDoc>,
		@InjectModel('VerificationSend') private readonly sendModel: Model<Record<string, unknown>>,
		@InjectModel('Member') private readonly memberModel: Model<Record<string, unknown>>,
		@Inject(OTP_SENDERS) private readonly senders: OtpSenders,
		private readonly jwtService: JwtService,
	) {}

	public async requestCode(
		purpose: VerificationPurpose,
		channel: VerificationChannel,
		rawTarget: string,
		address: string,
		{ now = new Date(), subject }: CodeOptions = {},
	): Promise<VerificationCodeSent> {
		const target = normalizeTarget(channel, rawTarget);
		// record first, then count with this record included: of parallel requests none can see "nothing sent yet"
		const send = (await this.sendModel.create({ channel, target, purpose, address })) as { _id: unknown };
		try {
			await this.assertWithinLimits(channel, target, address, now);
		} catch (err) {
			await this.sendModel.deleteOne({ _id: send._id }).exec(); // refused before sending: not counted
			throw err;
		}

		const code = randomInt(0, 10 ** verificationCodeLength)
			.toString()
			.padStart(verificationCodeLength, '0');
		const key = { channel, target, purpose };
		await this.codeModel
			.updateOne(
				key,
				{
					$set: {
						codeHash: this.hashCode(purpose, channel, target, code, subject),
						attempts: 0,
						expiresAt: new Date(now.getTime() + verificationCodeTtlMs),
					},
				},
				{ upsert: true },
			)
			.exec();

		try {
			await this.senders[channel].send({ channel, target, code, purpose });
		} catch (err) {
			await this.codeModel.deleteOne(key).exec(); // a code nobody received must not stay valid
			if (err instanceof OtpUndeliverableError) throw new BadRequestException(Message.NOT_ON_TELEGRAM);
			this.logger.error(`Sending a ${channel} code failed: ${err instanceof Error ? err.message : String(err)}`);
			throw unavailable();
		}

		return {
			channel,
			maskedTarget: maskTarget(channel, target),
			resendAfterSec: verificationResendAfterMs / 1000,
			expiresInSec: verificationCodeTtlMs / 1000,
		};
	}

	/**
	 * Checks a code; when right, deletes it and returns a token for the next step. `sessionVersion` goes into the token
	 * (password reset: it makes the token single-use).
	 */
	public async verifyCode(
		purpose: VerificationPurpose,
		channel: VerificationChannel,
		rawTarget: string,
		code: string,
		{ now = new Date(), sessionVersion }: { now?: Date; sessionVersion?: number } = {},
	): Promise<VerificationPassed> {
		const verified = await this.checkCode(purpose, channel, rawTarget, code, { now });

		// the code proved the target is theirs, so telling them it already has an account reveals nothing
		if (purpose === VerificationPurpose.SIGNUP) await this.assertTargetFree(verified);

		const claims: VerificationClaims = {
			typ: 'verification',
			purpose,
			channel,
			target: verified.target,
			...(sessionVersion === undefined ? {} : { sv: sessionVersion }),
		};
		const verificationToken = await this.jwtService.signAsync(claims, {
			secret: this.tokenSecret(),
			expiresIn: verificationTokenTtlSec,
		});
		return { verificationToken, expiresInSec: verificationTokenTtlSec };
	}

	/**
	 * Checks a code and, when right, deletes it (single use) and returns the normalized target it proves. For a step that
	 * acts at once (CHANGE_CHANNEL) instead of handing out a token. A code bound to a `subject` needs the same subject.
	 */
	public async checkCode(
		purpose: VerificationPurpose,
		channel: VerificationChannel,
		rawTarget: string,
		code: string,
		{ now = new Date(), subject }: CodeOptions = {},
	): Promise<VerifiedTarget> {
		const target = normalizeTarget(channel, rawTarget);
		const key = { channel, target, purpose };

		// count the try before comparing, in one atomic step, so parallel guesses can't exceed the limit
		const doc = await this.codeModel
			.findOneAndUpdate(
				{ ...key, expiresAt: { $gt: now }, attempts: { $lt: verificationMaxAttempts } },
				{ $inc: { attempts: 1 } },
				{ new: true },
			)
			.lean<VerificationCodeDoc>()
			.exec();
		if (!doc) throw new BadRequestException(Message.VERIFICATION_CODE_INVALID);

		if (!this.sameHash(doc.codeHash, this.hashCode(purpose, channel, target, code, subject))) {
			if (doc.attempts >= verificationMaxAttempts) await this.codeModel.deleteOne({ _id: doc._id }).exec();
			throw new BadRequestException(Message.VERIFICATION_CODE_INVALID);
		}

		// single use: of two requests with the same right code, only the one that deletes it passes
		const { deletedCount } = await this.codeModel.deleteOne({ _id: doc._id, codeHash: doc.codeHash }).exec();
		if (deletedCount !== 1) throw new BadRequestException(Message.VERIFICATION_CODE_INVALID);

		return { channel, target };
	}

	/** The target a token proves, if the token is valid, unexpired and made for `purpose`; else VERIFICATION_TOKEN_INVALID. */
	public async readToken(token: string, purpose: VerificationPurpose): Promise<VerifiedTarget> {
		let claims: Partial<VerificationClaims>;
		try {
			claims = await this.jwtService.verifyAsync<VerificationClaims>(token, { secret: this.tokenSecret() });
		} catch {
			throw new BadRequestException(Message.VERIFICATION_TOKEN_INVALID);
		}
		const channelOk = Object.values(VerificationChannel).includes(claims.channel as VerificationChannel);
		const svOk = claims.sv === undefined || (Number.isInteger(claims.sv) && claims.sv >= 0);
		if (
			claims.typ !== 'verification' ||
			claims.purpose !== purpose ||
			!channelOk ||
			typeof claims.target !== 'string' ||
			!svOk
		) {
			throw new BadRequestException(Message.VERIFICATION_TOKEN_INVALID);
		}
		return {
			channel: claims.channel as VerificationChannel,
			target: claims.target,
			...(claims.sv === undefined ? {} : { sessionVersion: claims.sv }),
		};
	}

	/**
	 * CONFLICT TARGET_ALREADY_REGISTERED when a member already verified this phone number / email. Unverified values
	 * (members from before D-68) don't count: the person who proves the target gets it. `exceptMemberId`: the member's own
	 * value doesn't count (CHANGE_CHANNEL).
	 */
	public async assertTargetFree({ channel, target }: VerifiedTarget, exceptMemberId?: unknown): Promise<void> {
		const filter =
			channel === VerificationChannel.TELEGRAM
				? { memberPhone: target, memberPhoneVerifiedAt: { $exists: true } }
				: { memberEmail: target, memberEmailVerifiedAt: { $exists: true } };
		const others = exceptMemberId === undefined ? {} : { _id: { $ne: exceptMemberId } };
		if (await this.memberModel.exists({ ...filter, ...others }).exec()) {
			throw new ConflictException(Message.TARGET_ALREADY_REGISTERED);
		}
	}

	/** Counts include the caller's own send record, so each limit is "at most N", checked as "more than N". */
	private async assertWithinLimits(
		channel: VerificationChannel,
		target: string,
		address: string,
		now: Date,
	): Promise<void> {
		const since = (ms: number) => ({ $gt: new Date(now.getTime() - ms) });

		const justSent = await this.sendModel
			.countDocuments({ target, createdAt: since(verificationResendAfterMs) })
			.exec();
		if (justSent > 1) throw tooManyRequests(Message.VERIFICATION_RESEND_WAIT);

		const [targetHour, targetDay, addressHour] = await Promise.all([
			this.sendModel.countDocuments({ target, createdAt: since(HOUR_MS) }).exec(),
			this.sendModel.countDocuments({ target, createdAt: since(DAY_MS) }).exec(),
			this.sendModel.countDocuments({ address, createdAt: since(HOUR_MS) }).exec(),
		]);
		if (
			targetHour > verificationTargetHourLimit ||
			targetDay > verificationTargetDayLimit ||
			addressHour > verificationAddressHourLimit
		) {
			throw tooManyRequests(Message.TOO_MANY_VERIFICATION_REQUESTS);
		}

		if (channel === VerificationChannel.TELEGRAM) {
			const cap = verificationTelegramDailyCap();
			const sentToday = await this.sendModel.countDocuments({ channel, createdAt: since(DAY_MS) }).exec();
			if (sentToday > cap) {
				// an alert for the owner: either real growth (raise VERIFICATION_TELEGRAM_DAILY_CAP) or a bot
				this.logger.error(`Daily Telegram code cap reached (${cap}); Telegram codes are paused until it frees up`);
				throw unavailable();
			}
		}
	}

	private hashCode(
		purpose: VerificationPurpose,
		channel: VerificationChannel,
		target: string,
		code: string,
		subject?: string,
	): string {
		const bound = subject === undefined ? '' : `${subject}|`;
		return createHmac('sha256', this.secret('code'))
			.update(`${purpose}|${channel}|${target}|${bound}${code}`)
			.digest('hex');
	}

	private sameHash(stored: string, candidate: string): boolean {
		const a = Buffer.from(stored, 'hex');
		const b = Buffer.from(candidate, 'hex');
		return a.length === b.length && timingSafeEqual(a, b);
	}

	private tokenSecret(): string {
		return this.secret('token');
	}

	/** Derived from SECRET_TOKEN, a different one per use, so no key here can sign a login token (AuthModule). */
	private secret(use: 'code' | 'token'): string {
		const base = process.env.SECRET_TOKEN;
		if (!base) throw new Error('SECRET_TOKEN is not set');
		return createHmac('sha256', base).update(`verification:${use}`).digest('hex');
	}
}
