import { Context, Parent, ResolveField, Resolver } from '@nestjs/graphql';
import type { Request } from 'express';
import { AuthService } from '../auth/auth.service';
import { Member } from '../../libs/dto/member/member';
import type { AuthPayload } from '../../libs/types/common';
import { MemberType } from '../../libs/enums/member.enum';

/**
 * Field visibility (D-07, D-23, D-42, D-68): the only place that decides whether `memberTelegram` (signed-in
 * members), `memberPhone` / `memberEmail` (the member themself and admins: verified identities that reset codes go
 * to, D-68) and `memberBrowsePrivately` (the member themself) are returned. GraphQL runs these field
 * resolvers for every `Member` in a response (findOne, list `$facet`, `$lookup` memberData), so queries and
 * services don't hide the fields themselves.
 */
@Resolver(() => Member)
export class MemberContactResolver {
	/** One token + status check per request, shared by every Member field in the response */
	private readonly viewers = new WeakMap<Request, Promise<AuthPayload | null>>();

	constructor(private readonly authService: AuthService) {}

	@ResolveField(() => String, { nullable: true })
	public async memberPhone(@Parent() member: Member, @Context('req') req: Request): Promise<string | null> {
		return (await this.isSelfOrAdmin(member, req)) ? (member.memberPhone ?? null) : null;
	}

	@ResolveField(() => String, { nullable: true })
	public async memberEmail(@Parent() member: Member, @Context('req') req: Request): Promise<string | null> {
		return (await this.isSelfOrAdmin(member, req)) ? (member.memberEmail ?? null) : null;
	}

	/** D-68: whether memberPhone was proven with a code. Only for the member and admins, like the number itself. */
	@ResolveField(() => Boolean, { nullable: true })
	public async memberPhoneVerified(@Parent() member: Member, @Context('req') req: Request): Promise<boolean | null> {
		return (await this.isSelfOrAdmin(member, req)) ? !!(member.memberPhone && member.memberPhoneVerifiedAt) : null;
	}

	/** D-68: whether memberEmail was proven with a code. Only for the member and admins. */
	@ResolveField(() => Boolean, { nullable: true })
	public async memberEmailVerified(@Parent() member: Member, @Context('req') req: Request): Promise<boolean | null> {
		return (await this.isSelfOrAdmin(member, req)) ? !!(member.memberEmail && member.memberEmailVerifiedAt) : null;
	}

	@ResolveField(() => String, { nullable: true })
	public async memberTelegram(@Parent() member: Member, @Context('req') req: Request): Promise<string | null> {
		return (await this.getViewer(req)) ? (member.memberTelegram ?? null) : null;
	}

	/** A personal setting: other members (and guests) get null, so nobody can tell who browses privately */
	@ResolveField(() => Boolean, { nullable: true })
	public async memberBrowsePrivately(@Parent() member: Member, @Context('req') req: Request): Promise<boolean | null> {
		const viewer = await this.getViewer(req);
		if (!viewer || String(viewer._id) !== String(member._id)) return null;
		return member.memberBrowsePrivately ?? false;
	}

	private async isSelfOrAdmin(member: Member, req: Request): Promise<boolean> {
		const viewer = await this.getViewer(req);
		return !!viewer && (viewer.memberType === MemberType.ADMIN || String(viewer._id) === String(member._id));
	}

	/** Reads the Authorization header, never `req.body.authMember`: unguarded operations leave that client-controlled */
	private getViewer(req: Request): Promise<AuthPayload | null> {
		let viewer = this.viewers.get(req);
		if (!viewer) {
			viewer = this.verifyViewer(req);
			this.viewers.set(req, viewer);
		}
		return viewer;
	}

	/**
	 * Missing, invalid or expired token → guest (null), never an error.
	 * A valid token counts only if the member is ACTIVE in the DB now (D-23, same rule as chat S4):
	 * blocked, deleted or missing members get null like guests. Uses the guards' check (B17).
	 */
	private async verifyViewer(req: Request): Promise<AuthPayload | null> {
		let viewer: AuthPayload | null = null;

		if (req.headers.authorization) {
			try {
				viewer = await this.authService.authenticate(req.headers.authorization);
			} catch {
				viewer = null;
			}
		}

		console.info(`--- Contact visibility [D-07]: ${viewer ? viewer.memberNick : 'guest'} ---`);
		return viewer;
	}
}
