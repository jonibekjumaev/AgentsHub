import { Injectable, UnauthorizedException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import bcrypt from 'bcryptjs';
import { Member } from '../../libs/dto/member/member';
import { AuthPayload } from '../../libs/types/common';
import { JwtService } from '@nestjs/jwt';
import { isValidObjectId, Model } from 'mongoose';
import { shapeInToMongoObjectId } from '../../libs/config';
import { Message } from '../../libs/enums/common.enum';
import { MemberStatus } from '../../libs/enums/member.enum';
import { memberBlockedException } from '../../libs/errors';

/** A verified token's claims (S9) plus its session generation (D-68). */
export type VerifiedToken = AuthPayload & { tokenVersion: number };

@Injectable() //Step -1
export class AuthService {
	constructor(
		private jwtService: JwtService,
		@InjectModel('Member') private readonly memberModel: Model<Member>,
	) {}

	public async hashPassword(memberPassword: string): Promise<string> {
		const salt = await bcrypt.genSalt();
		return await bcrypt.hash(memberPassword, salt);
	}

	public async comparePassword(password: string, hashedPassword: string): Promise<boolean> {
		return await bcrypt.compare(password, hashedPassword);
	}

	/**
	 * Signs only `_id`, `memberType`, `memberNick` (S9) and the session generation `tv` (D-68). Never contact fields,
	 * phone or counters.
	 */
	public async createToken(member: Member): Promise<string> {
		const payload = {
			_id: String(member._id),
			memberType: member.memberType,
			memberNick: member.memberNick,
			tv: member.memberTokenVersion ?? 0,
		};

		return await this.jwtService.signAsync(payload);
	}

	/**
	 * Returns the three S9 claims and the session generation (D-68). Other claims are dropped. A token from before
	 * D-68 has no `tv` and counts as generation 0, so it lives until the member's first password change.
	 * Checks the signature only: whether the generation is still current is authenticate's job (it reads the DB).
	 */
	public async verifyToken(token: string): Promise<VerifiedToken> {
		const { _id, memberType, memberNick, tv } = await this.jwtService.verifyAsync<Record<string, unknown>>(token);
		const tokenVersion = tv === undefined ? 0 : tv;

		if (
			typeof _id !== 'string' ||
			!isValidObjectId(_id) ||
			typeof memberType !== 'string' ||
			typeof memberNick !== 'string' ||
			typeof tokenVersion !== 'number' ||
			!Number.isInteger(tokenVersion) ||
			tokenVersion < 0
		) {
			throw new UnauthorizedException(Message.NOT_AUTHENTICATED);
		}

		return {
			_id: shapeInToMongoObjectId(_id),
			memberType: memberType as AuthPayload['memberType'],
			memberNick,
			tokenVersion,
		};
	}

	/**
	 * The one authentication check for guards and contact visibility (B17): the token must be valid AND the member
	 * must be ACTIVE in the DB now. The returned claims come from the DB row, so a changed nick is current.
	 * Missing header → TOKEN_NOT_EXIST; invalid/expired token, a token from before the member's last password change
	 * (D-68), DELETE or missing member → NOT_AUTHENTICATED (401);
	 * BLOCK → BLOCKED_USER (403, extensions.reason MEMBER_BLOCKED, D-33). WithoutGuard catches these and treats the caller as a guest.
	 */
	public async authenticate(authorization: string | undefined): Promise<AuthPayload> {
		if (!authorization) throw new UnauthorizedException(Message.TOKEN_NOT_EXIST);

		let claims: VerifiedToken;
		try {
			claims = await this.verifyToken(authorization.split(' ')[1]);
		} catch {
			// jwt expired / invalid signature / malformed used to reach the client as INTERNAL_SERVER_ERROR
			throw new UnauthorizedException(Message.NOT_AUTHENTICATED);
		}

		const member = await this.memberModel
			.findById(claims._id)
			.select('memberStatus memberType memberNick memberTokenVersion')
			.lean<Pick<Member, '_id' | 'memberStatus' | 'memberType' | 'memberNick' | 'memberTokenVersion'>>()
			.exec();
		if (!member || member.memberStatus === MemberStatus.DELETE) {
			throw new UnauthorizedException(Message.NOT_AUTHENTICATED);
		}
		// D-68: a session from before the last password change has ended
		if ((member.memberTokenVersion ?? 0) !== claims.tokenVersion) {
			throw new UnauthorizedException(Message.NOT_AUTHENTICATED);
		}
		if (member.memberStatus === MemberStatus.BLOCK) throw memberBlockedException();

		return { _id: member._id, memberType: member.memberType, memberNick: member.memberNick };
	}
}
