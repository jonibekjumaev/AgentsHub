import {
	BadRequestException,
	ConflictException,
	Injectable,
	InternalServerErrorException,
	NotFoundException,
	OnApplicationBootstrap,
	UnauthorizedException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { HydratedDocument, Model, PipelineStage } from 'mongoose';
import { CreatorFacets, CreatorStats, Member, Members } from '../../libs/dto/member/member';
import {
	ChangePasswordInput,
	CreatorsInquiry,
	CRISearch,
	LoginInput,
	MemberInput,
	MembersInquiry,
} from '../../libs/dto/member/member.input';
import { MemberAuthType, MemberStatus, MemberType } from '../../libs/enums/member.enum';
import { VerificationChannel, VerificationPurpose } from '../../libs/enums/verification.enum';
import { VerificationService } from '../verification/verification.service';
import { MemberPublisher } from '../../socket/member.publisher';
import {
	PasswordResetRequested,
	VerificationCodeSent,
	VerificationPassed,
} from '../../libs/dto/verification/verification';
import { ChannelChangeCheck, ChannelChangeRequest } from '../../libs/dto/verification/verification.input';
import type { VerifiedTarget } from '../verification/verification.service';
import { normalizeTarget } from '../verification/verification-target';
import { AgentCategory } from '../../libs/enums/agent-category.enum';
import { ProductStatus } from '../../libs/enums/product.enum';
import { Direction, Message } from '../../libs/enums/common.enum';
import { AuthService } from '../auth/auth.service';
import { MemberUpdate, MemberUpdateByAdmin } from '../../libs/dto/member/member.update';
import { ViewService } from '../view/view.service';
import { ProfileVisitors } from '../../libs/dto/view/view';
import { OrdinaryInquiry } from '../../libs/dto/common.input';
import { ViewGroup } from '../../libs/enums/view.enum';
import { T } from '../../libs/types/common';
import type { ObjectId, StatisticModifier } from '../../libs/types/common';
import { LikeInput } from '../../libs/dto/like/like.input';
import { LikeGroup } from '../../libs/enums/like.enum';
import { LikeService, withMeLiked } from '../like/like.service';
import { Follower, Following, MeFollowed } from '../../libs/dto/follow/follow';
import {
	dummyPasswordHash,
	escapeRegex,
	excludeMemberSecrets,
	lookupAuthMemberFollowed,
	lookupAuthMemberLiked,
	shapeInToMongoObjectId,
	verificationCodeTtlMs,
	verificationResendAfterMs,
} from '../../libs/config';
import { describeDbError, isDuplicateKeyError } from '../../libs/utils';
import { memberBlockedException } from '../../libs/errors';

type ResettableMember = Pick<
	Member,
	| '_id'
	| 'memberAuthType'
	| 'memberPhone'
	| 'memberPhoneVerifiedAt'
	| 'memberEmail'
	| 'memberEmailVerifiedAt'
	| 'memberTokenVersion'
>;

/** D-68: where reset codes go: the verified channel of the member's signup, else the other verified one; none → null. */
export const resetTarget = (member: ResettableMember): VerifiedTarget | null => {
	const phone =
		member.memberPhone && member.memberPhoneVerifiedAt
			? { channel: VerificationChannel.TELEGRAM, target: member.memberPhone }
			: null;
	const email =
		member.memberEmail && member.memberEmailVerifiedAt
			? { channel: VerificationChannel.EMAIL, target: member.memberEmail }
			: null;
	return member.memberAuthType === MemberAuthType.EMAIL ? (email ?? phone) : (phone ?? email);
};

/** The member who verified this phone number / email (unverified values never count, D-68). */
const verifiedTargetFilter = (channel: VerificationChannel, target: string) =>
	channel === VerificationChannel.TELEGRAM
		? { memberPhone: target, memberPhoneVerifiedAt: { $exists: true } }
		: { memberEmail: target, memberEmailVerifiedAt: { $exists: true } };

/** The member's own verified value on this channel, if any (D-68). */
const verifiedValue = (member: ResettableMember, channel: VerificationChannel): string | undefined =>
	channel === VerificationChannel.TELEGRAM
		? member.memberPhoneVerifiedAt
			? member.memberPhone
			: undefined
		: member.memberEmailVerifiedAt
			? member.memberEmail
			: undefined;

/** A verified identity on `channel`, as stored on the member; memberAuthType follows the channel. */
const identityFor = ({ channel, target }: VerifiedTarget, now: Date) =>
	channel === VerificationChannel.TELEGRAM
		? { memberAuthType: MemberAuthType.TELEGRAM, memberPhone: target, memberPhoneVerifiedAt: now }
		: { memberAuthType: MemberAuthType.EMAIL, memberEmail: target, memberEmailVerifiedAt: now };

/** What a new account needs besides its verified phone number or email (D-68). */
export type NewAccount = Pick<MemberInput, 'memberNick' | 'memberPassword' | 'memberType'>;

@Injectable()
export class MemberService implements OnApplicationBootstrap {
	constructor(
		@InjectModel('Member') private readonly memberModel: Model<Member>,
		@InjectModel('Follow') private readonly followModel: Model<Follower | Following>,
		private authService: AuthService,
		private viewService: ViewService,
		private likeService: LikeService,
		private verificationService: VerificationService,
		private publisher: MemberPublisher,
	) {}

	/**
	 * D-68: before D-68 every phone number was unique (index memberPhone_1), verified or not. Now only verified numbers
	 * are (memberPhone_verified), so the old index goes, or an unverified number would block its real owner.
	 */
	public async onApplicationBootstrap(): Promise<void> {
		try {
			await this.memberModel.collection.dropIndex('memberPhone_1');
			console.log('MemberService: dropped the pre-D-68 index memberPhone_1');
		} catch {
			// already gone (or the collection doesn't exist yet): nothing to do
		}
	}

	/** D-68: the phone number or email comes from the verification token, never from the input. */
	public async signup(input: MemberInput): Promise<Member> {
		const verified = await this.verificationService.readToken(input.verificationToken, VerificationPurpose.SIGNUP);
		const { memberNick, memberPassword, memberType } = input;
		return await this.createMember({ memberNick, memberPassword, memberType }, verified);
	}

	/**
	 * Creates a member whose phone number or email is already verified: signup above, and the trusted scripts (seed,
	 * create-admin) that set it from their own config. memberAuthType follows the channel.
	 */
	public async createMember(account: NewAccount, verified: VerifiedTarget, now: Date = new Date()): Promise<Member> {
		await this.verificationService.assertTargetFree(verified);
		const identity = identityFor(verified, now);
		const memberPassword = await this.authService.hashPassword(account.memberPassword);

		try {
			const newMember = await this.memberModel.create({ ...account, memberPassword, ...identity });
			const result: Member = newMember.toObject();
			delete result.memberPassword; // the hash never leaves the service (S14)
			result.accessToken = await this.authService.createToken(result);

			return result;
		} catch (err) {
			console.log('Error: Service.model', describeDbError(err));
			if (isDuplicateKeyError(err)) throw new ConflictException(Message.USED_MEMBER_NICK_OR_PHONE);
			throw new BadRequestException(Message.USED_MEMBER_NICK_OR_PHONE);
		}
	}

	public async login(input: LoginInput): Promise<Member> {
		const { memberNick, memberPassword } = input;

		const response = await this.memberModel.findOne({ memberNick: memberNick }).select('+memberPassword').exec();

		// D-27: one message for every failed login, and always one bcrypt compare, so neither the response nor its
		// timing tells whether the nick exists. BLOCK is revealed only to someone who knows the password
		const storedHash = response && response.memberStatus !== MemberStatus.DELETE ? response.memberPassword : undefined;
		const isMatch = await this.authService.comparePassword(memberPassword, storedHash || dummyPasswordHash);
		if (!response || !storedHash || !isMatch) throw new UnauthorizedException(Message.INVALID_CREDENTIALS);
		if (response.memberStatus === MemberStatus.BLOCK) throw memberBlockedException(); // D-33 reason

		const result: Member = response.toObject();
		delete result.memberPassword; // loaded only for the check above; the hash never leaves the service (S14)
		result.accessToken = await this.authService.createToken(result);

		return result;
	}

	public async updateMember(memberId: ObjectId, input: MemberUpdate): Promise<Member> {
		// findOneAndUpdate, not findByIdAndUpdate: an object passed as the id loses memberStatus (B10)
		let result: HydratedDocument<Member> | null;
		try {
			result = await this.memberModel
				.findOneAndUpdate({ _id: memberId, memberStatus: MemberStatus.ACTIVE }, { $set: input }, { new: true })
				.exec();
		} catch (err) {
			if (isDuplicateKeyError(err)) throw new ConflictException(Message.USED_MEMBER_NICK_OR_PHONE); // B15
			throw err;
		}

		if (!result) throw new UnauthorizedException(Message.NOT_AUTHENTICATED);

		const updatedMember: Member = result.toObject();
		updatedMember.accessToken = await this.authService.createToken(updatedMember);
		return updatedMember;
	}

	/** D-24: the only way to change a password. Existing tokens stay valid (no revocation in the MVP). */
	/**
	 * D-24, D-68: needs the current password. Every session from before ends (memberTokenVersion + 1, open sockets
	 * closed), so whoever knew the old password is out; this session continues with the returned token.
	 */
	public async changePassword(memberId: ObjectId, input: ChangePasswordInput): Promise<Member> {
		const { currentPassword, newPassword } = input;
		if (newPassword === currentPassword) throw new BadRequestException(Message.SAME_PASSWORD);

		// the guards accept any valid token, so a blocked or deleted member is treated as not logged in (D-23)
		const search = { _id: memberId, memberStatus: MemberStatus.ACTIVE };
		const member = await this.memberModel.findOne(search).select('+memberPassword').exec();
		if (!member) throw new UnauthorizedException(Message.NOT_AUTHENTICATED);

		const isMatch =
			!!member.memberPassword && (await this.authService.comparePassword(currentPassword, member.memberPassword));
		if (!isMatch) throw new BadRequestException(Message.WRONG_PASSWORD);

		const memberPassword = await this.authService.hashPassword(newPassword);
		return await this.replacePassword(search, memberPassword);
	}

	/**
	 * D-68 "Forgot password", step 1. Answers at once and the same way whether or not the nick exists, is ACTIVE or has
	 * a verified channel (D-27: nothing tells a stranger which nicks exist, not even the time it takes); the code is sent
	 * in the background. Sending limits still apply there, so a bot gains nothing: a refused send is only logged.
	 */
	public requestPasswordReset(memberNick: string, address: string): PasswordResetRequested {
		void this.sendResetCode(memberNick, address).catch((err: unknown) => {
			// the member sees "code sent"; a limit, "not on Telegram" or a provider error only shows here
			console.log('Password reset code not sent:', err instanceof Error ? err.message : err);
		});
		return { resendAfterSec: verificationResendAfterMs / 1000, expiresInSec: verificationCodeTtlMs / 1000 };
	}

	/** The background half of requestPasswordReset; resolves to false when there was nobody to send to. */
	public async sendResetCode(memberNick: string, address: string): Promise<boolean> {
		const member = await this.findResettable(memberNick);
		const target = member && resetTarget(member);
		if (!target) return false;
		await this.verificationService.requestCode(
			VerificationPurpose.RESET_PASSWORD,
			target.channel,
			target.target,
			address,
		);
		return true;
	}

	/**
	 * Step 2: the code → a 15-minute token for step 3. An unknown nick fails exactly like a wrong code. The token holds
	 * the member's current session generation, so it works once: the reset raises it.
	 */
	public async verifyPasswordResetCode(memberNick: string, code: string): Promise<VerificationPassed> {
		const member = await this.findResettable(memberNick);
		const target = member && resetTarget(member);
		if (!member || !target) throw new BadRequestException(Message.VERIFICATION_CODE_INVALID);
		return await this.verificationService.verifyCode(
			VerificationPurpose.RESET_PASSWORD,
			target.channel,
			target.target,
			code,
			{ sessionVersion: member.memberTokenVersion ?? 0 },
		);
	}

	/**
	 * Step 3: the new password. Ends every session like changePassword (D-68 step 3) and returns the member with a
	 * token, so the member is logged in. A used, expired or forged token → VERIFICATION_TOKEN_INVALID.
	 */
	public async resetPassword(verificationToken: string, newPassword: string): Promise<Member> {
		const { channel, target, sessionVersion } = await this.verificationService.readToken(
			verificationToken,
			VerificationPurpose.RESET_PASSWORD,
		);
		if (sessionVersion === undefined) throw new BadRequestException(Message.VERIFICATION_TOKEN_INVALID);

		const search = {
			...verifiedTargetFilter(channel, target),
			memberStatus: MemberStatus.ACTIVE,
			memberTokenVersion: sessionVersion === 0 ? { $in: [0, null] } : sessionVersion,
		};
		const memberPassword = await this.authService.hashPassword(newPassword);
		return await this.replacePassword(
			search,
			memberPassword,
			() => new BadRequestException(Message.VERIFICATION_TOKEN_INVALID),
		);
	}

	/**
	 * D-68 step 5, 1/2: a code to a new phone number (Telegram) or email. Needs the current password, so a stolen session
	 * alone can't move the channel that password resets go to. The code is bound to this member (`subject`): another
	 * account can't use it. Whether another member already verified the target is checked only after the code, like at
	 * signup, so this step tells nobody which numbers or emails have accounts.
	 */
	public async requestChannelChange(
		memberId: ObjectId,
		input: ChannelChangeRequest,
		address: string,
	): Promise<VerificationCodeSent> {
		const { channel, currentPassword } = input;
		const member = await this.memberModel
			.findOne({ _id: memberId, memberStatus: MemberStatus.ACTIVE })
			.select('+memberPassword')
			.lean<ResettableMember & Pick<Member, 'memberPassword'>>()
			.exec();
		if (!member) throw new UnauthorizedException(Message.NOT_AUTHENTICATED);

		const isMatch =
			!!member.memberPassword && (await this.authService.comparePassword(currentPassword, member.memberPassword));
		if (!isMatch) throw new BadRequestException(Message.WRONG_PASSWORD);

		const target = normalizeTarget(channel, input.target);
		if (verifiedValue(member, channel) === target) throw new BadRequestException(Message.CHANNEL_UNCHANGED);

		return await this.verificationService.requestCode(VerificationPurpose.CHANGE_CHANNEL, channel, target, address, {
			subject: String(memberId),
		});
	}

	/**
	 * D-68 step 5, 2/2: the right code makes the new phone number or email the member's verified one and the channel
	 * reset codes go to (memberAuthType). The other channel stays as it is. Sessions go on: the token holds no contacts
	 * and nothing secret changed.
	 */
	public async changeVerifiedChannel(memberId: ObjectId, input: ChannelChangeCheck): Promise<Member> {
		const verified = await this.verificationService.checkCode(
			VerificationPurpose.CHANGE_CHANNEL,
			input.channel,
			input.target,
			input.verificationCode,
			{ subject: String(memberId) },
		);
		await this.verificationService.assertTargetFree(verified, memberId);

		let updated: Member | null;
		try {
			updated = await this.memberModel
				.findOneAndUpdate(
					{ _id: memberId, memberStatus: MemberStatus.ACTIVE },
					{ $set: identityFor(verified, new Date()) },
					{ new: true },
				)
				.lean<Member>()
				.exec();
		} catch (err) {
			// another member verified the same target in between (partial unique index, D-68 step 2)
			if (isDuplicateKeyError(err)) throw new ConflictException(Message.TARGET_ALREADY_REGISTERED);
			throw err;
		}
		if (!updated) throw new UnauthorizedException(Message.NOT_AUTHENTICATED);
		return updated;
	}

	/** An ACTIVE member by nick, with what a reset needs. Blocked and deleted members can't reset (D-23). */
	private async findResettable(memberNick: string): Promise<ResettableMember | null> {
		return await this.memberModel
			.findOne({ memberNick, memberStatus: MemberStatus.ACTIVE })
			.select('memberAuthType memberPhone memberPhoneVerifiedAt memberEmail memberEmailVerifiedAt memberTokenVersion')
			.lean<ResettableMember>()
			.exec();
	}

	/**
	 * Stores a new password hash and ends every session (D-68): memberTokenVersion + 1 in the same update, open sockets
	 * closed. Returns the member with a token of the new generation. Shared by changePassword and password reset.
	 */
	public async replacePassword(
		search: Record<string, unknown>,
		memberPassword: string,
		notMatched: () => Error = () => new InternalServerErrorException(Message.UPDATE_FAILED),
	): Promise<Member> {
		const updated = await this.memberModel
			.findOneAndUpdate(search, { $set: { memberPassword }, $inc: { memberTokenVersion: 1 } }, { new: true })
			.lean<Member>()
			.exec();
		if (!updated) throw notMatched();

		this.endSockets(updated._id);
		delete updated.memberPassword; // the hash never leaves the service (S14)
		updated.accessToken = await this.authService.createToken(updated);
		return updated;
	}

	/** Closing sockets is best effort: the token check refuses them anyway, so a failure here must not fail the change */
	private endSockets(memberId: ObjectId): void {
		try {
			this.publisher.endSessions(memberId);
		} catch (err) {
			console.log('Error: MemberPublisher', err instanceof Error ? err.message : err);
		}
	}

	/**
	 * The caller's own member (D-33). AuthGuard already rejected blocked / deleted members (B17); the ACTIVE filter only
	 * covers a status change between the guard and this read. No view, meLiked or meFollowed: those are for other
	 * profiles. Contacts come from MemberContactResolver like everywhere else (D-23): the caller is ACTIVE, so they're set.
	 */
	public async getMe(memberId: ObjectId): Promise<Member> {
		const member = await this.memberModel.findOne({ _id: memberId, memberStatus: MemberStatus.ACTIVE }).lean().exec();
		if (!member) throw new UnauthorizedException(Message.NOT_AUTHENTICATED);
		return member;
	}

	/**
	 * The author shown on a product, brief or article page (D-38): the public member, or null when the author was
	 * deleted, so the page still opens and shows "Deleted member" instead of failing with getMember's NOT_FOUND.
	 * No view, like or follow data: the caller is not visiting the profile.
	 */
	public async getAuthorData(authorId: ObjectId): Promise<Member | null> {
		return await this.memberModel
			.findOne({ _id: authorId, memberStatus: { $in: [MemberStatus.ACTIVE, MemberStatus.BLOCK] } })
			.lean<Member>()
			.exec();
	}

	/**
	 * D-46: the ids of members (not deleted) whose nick or full name contains the text, for the community search by
	 * author. Only the ids: the article search adds them as one `memberId: { $in }` branch.
	 */
	public async findMemberIdsByName(text: string): Promise<ObjectId[]> {
		const pattern = new RegExp(escapeRegex(text), 'i');
		const members = await this.memberModel
			.find({ memberStatus: { $ne: MemberStatus.DELETE }, $or: [{ memberNick: pattern }, { memberFullName: pattern }] })
			.select('_id')
			.lean<Array<{ _id: ObjectId }>>()
			.exec();
		return members.map((member) => member._id);
	}

	public async getMember(
		memberId: ObjectId | null,
		targetId: ObjectId,
		viewerType: MemberType | null = null,
	): Promise<Member> {
		const search = {
			_id: targetId,
			memberStatus: {
				$in: [MemberStatus.ACTIVE, MemberStatus.BLOCK],
			},
		};

		const targetMember = await this.memberModel.findOne(search).lean().exec();
		if (!targetMember) throw new NotFoundException(Message.NO_DATA_FOUND);

		// if (targetMember.memberStatus === MemberStatus.BLOCK) throw new InternalServerErrorException(Message.BLOCKED_USER);
		if (memberId) {
			// record view, increase View (own profile views don't count, D-22; admins' never do, D-42)
			const isOwnProfile = memberId.equals(targetId);
			const viewInput = { memberId: memberId, viewRefId: targetId, viewGroup: ViewGroup.MEMBER };
			const newView = isOwnProfile ? false : await this.viewService.recordView(viewInput, viewerType);
			if (newView) {
				await this.memberModel.findOneAndUpdate(search, { $inc: { memberViews: 1 } }, { new: true }).exec();
				targetMember.memberViews++;
			}

			//meliked
			const likeInput: LikeInput = { memberId: memberId, likeRefId: targetId, likeGroup: LikeGroup.MEMBER };
			targetMember.meLiked = await this.likeService.checkLikeExistence(likeInput);

			//meFollowed
			targetMember.meFollowed = await this.checkSubscription(memberId, targetId);
		}
		return targetMember;
	}

	/** D-42: who opened my profile lately (private browsers only counted). */
	public async getProfileVisitors(memberId: ObjectId, input: OrdinaryInquiry): Promise<ProfileVisitors> {
		return await this.viewService.getProfileVisitors(memberId, input);
	}

	private async checkSubscription(followerId: ObjectId, followingId: ObjectId): Promise<MeFollowed[]> {
		const result = await this.followModel.findOne({ followingId: followingId, followerId: followerId }).exec();
		return result ? [{ followerId: followerId, followingId: followingId, myFollowing: true }] : [];
	}

	/**
	 * D-45: the /creators list. Each creator comes with their ACTIVE agents counted from the products collection
	 * (memberProducts also counts PAUSED ones, D-16), the categories they build in, their 2 best-ranked agents, and
	 * whether the caller follows them. Filters: text, categoryList, withAgentsOnly, followingOnly.
	 */
	public async getCreators(memberId: ObjectId | null, input: CreatorsInquiry): Promise<Members> {
		const { search } = input;
		// A guest follows nobody: nothing to look up.
		if (search.followingOnly && !memberId) return { list: [], metaCounter: [] };

		const result = await this.memberModel
			.aggregate([
				...this.creatorBaseStages(memberId, search.text),
				{ $match: this.creatorFilterMatch(search) },
				...this.creatorSortStages(input.sort, input.direction),
				{ $unset: ['_followed'] },
				{
					$facet: {
						list: [
							{ $skip: (input.page - 1) * input.limit },
							{ $limit: input.limit },
							lookupAuthMemberLiked(memberId as ObjectId),
						],
						metaCounter: [{ $count: 'total' }],
					},
				},
			])
			.exec();
		if (!result.length) throw new InternalServerErrorException(Message.NO_DATA_FOUND);
		return result[0] as Members;
	}

	/**
	 * D-45: live counts for the /creators filters, with the same rules as getCreators. Each group ignores its own
	 * filter: the category counts use every filter but categoryList (a creator counts once per category they build
	 * in), `withoutAgents` is how many creators the "with agents" switch hides, `following` how many the caller follows.
	 */
	public async getCreatorFacets(memberId: ObjectId | null, search: CRISearch): Promise<CreatorFacets> {
		const forCategories = this.creatorFilterMatch({ ...search, categoryList: undefined });
		const forWithout = this.creatorFilterMatch({ ...search, withAgentsOnly: undefined });
		const forFollowing = this.creatorFilterMatch({ ...search, followingOnly: undefined });
		const guestFollowing = search.followingOnly && !memberId;

		const result = await this.memberModel
			.aggregate<{
				categories: { _id: string; count: number }[];
				all: { n: number }[];
				withoutAgents: { n: number }[];
				following: { n: number }[];
			}>([
				...this.creatorBaseStages(memberId, search.text),
				{
					$facet: {
						categories: [
							{ $match: forCategories },
							{ $unwind: '$memberCategories' },
							{ $group: { _id: '$memberCategories', count: { $sum: 1 } } },
						],
						// "All": a creator in two categories is one creator, so not the sum of the category counts
						all: [{ $match: forCategories }, { $count: 'n' }],
						withoutAgents: search.withAgentsOnly
							? [{ $match: { ...forWithout, memberActiveProducts: 0 } }, { $count: 'n' }]
							: [{ $match: { _never: true } }, { $count: 'n' }],
						following: [{ $match: { ...forFollowing, _followed: true } }, { $count: 'n' }],
					},
				},
			])
			.exec();
		const counts = result[0] ?? { categories: [], all: [], withoutAgents: [], following: [] };
		const countOf = (value: string) => counts.categories.find((row) => row._id === value)?.count ?? 0;

		return {
			// The guest asked for "only followed": nobody, so every category is 0.
			categories: Object.values(AgentCategory).map((value) => ({ value, count: guestFollowing ? 0 : countOf(value) })),
			all: guestFollowing ? 0 : (counts.all[0]?.n ?? 0),
			withoutAgents: guestFollowing ? 0 : (counts.withoutAgents[0]?.n ?? 0),
			following: counts.following[0]?.n ?? 0,
		};
	}

	/**
	 * D-45: the /creators hero, site-wide (no filters): ACTIVE creators, their ACTIVE agents (the number /agents
	 * shows), and the 5 best-ranked creators with at least one agent.
	 */
	public async getCreatorStats(): Promise<CreatorStats> {
		const result = await this.memberModel
			.aggregate<{ creators: { n: number }[]; agents: { n: number }[]; faces: Member[] }>([
				...this.creatorBaseStages(null),
				{ $unset: ['_followed'] },
				{
					$facet: {
						creators: [{ $count: 'n' }],
						agents: [{ $group: { _id: null, n: { $sum: '$memberActiveProducts' } } }],
						faces: [
							{ $match: { memberActiveProducts: { $gt: 0 } } },
							{ $sort: { memberRank: -1, _id: -1 } },
							{ $limit: 5 },
							{ $unset: ['memberTopProducts'] },
						],
					},
				},
			])
			.exec();
		const stats = result[0];
		return {
			creators: stats?.creators[0]?.n ?? 0,
			agents: stats?.agents[0]?.n ?? 0,
			faces: stats?.faces ?? [],
		};
	}

	/**
	 * D-45: ACTIVE creators with their ACTIVE agents joined (count, categories best-ranked first, top 2), the text
	 * search over the member and agent fields, and `_followed` for the caller (false for guests).
	 */
	private creatorBaseStages(memberId: ObjectId | null, text?: string): PipelineStage[] {
		const stages: PipelineStage[] = [
			{ $match: { memberType: MemberType.CREATOR, memberStatus: MemberStatus.ACTIVE } },
			excludeMemberSecrets,
			{
				$lookup: {
					from: 'products',
					let: { creatorId: '$_id' },
					pipeline: [
						{ $match: { $expr: { $eq: ['$memberId', '$$creatorId'] }, productStatus: ProductStatus.ACTIVE } },
						{ $sort: { productRank: -1, productLikes: -1, createdAt: -1 } },
						{
							$project: {
								_id: 1,
								productTitle: 1,
								productCategory: 1,
								productPricing: 1,
								productPrice: 1,
								productCurrency: 1,
							},
						},
					],
					as: '_products',
				},
			},
			{
				$addFields: {
					memberActiveProducts: { $size: '$_products' },
					memberTopProducts: { $slice: ['$_products', 2] },
					// unique, in agent order: the best-ranked agent's category first
					memberCategories: {
						$reduce: {
							input: '$_products.productCategory',
							initialValue: [],
							in: { $cond: [{ $in: ['$$this', '$$value'] }, '$$value', { $concatArrays: ['$$value', ['$$this']] }] },
						},
					},
				},
			},
		];
		if (text) {
			const pattern = new RegExp(escapeRegex(text), 'i');
			stages.push({
				$match: {
					$or: [
						{ memberNick: pattern },
						{ memberFullName: pattern },
						{ memberDesc: pattern },
						{ '_products.productTitle': pattern },
					],
				},
			});
		}
		stages.push({ $unset: ['_products'] });
		if (memberId) {
			stages.push(lookupAuthMemberFollowed({ followerId: memberId, followingId: '$_id' }));
			stages.push({ $addFields: { _followed: { $gt: [{ $size: '$meFollowed' }, 0] } } });
		} else {
			stages.push({ $addFields: { _followed: false } });
		}
		return stages;
	}

	/** D-45: the filters after creatorBaseStages. Empty lists and false mean "no filter". */
	private creatorFilterMatch(search: CRISearch): T {
		const match: T = {};
		if (search.categoryList?.length) match.memberCategories = { $in: search.categoryList };
		if (search.withAgentsOnly) match.memberActiveProducts = { $gt: 0 };
		if (search.followingOnly) match._followed = true;
		return match;
	}

	/**
	 * D-45 sorts, newest _id breaking ties so pages stay stable. creatorProducts sorts by ACTIVE agents, creatorName by
	 * memberFullName (memberNick without one), case-insensitive; the counters break their own ties by memberRank.
	 */
	private creatorSortStages(sort: string = 'createdAt', direction: Direction = Direction.DESC): PipelineStage[] {
		if (sort === 'creatorName') {
			const name = { $ifNull: ['$memberFullName', ''] };
			return [
				{ $addFields: { _name: { $toLower: { $cond: [{ $gt: [{ $strLenCP: name }, 0] }, name, '$memberNick'] } } } },
				{ $sort: { _name: direction, _id: -1 } },
				{ $unset: ['_name'] },
			];
		}
		const field = sort === 'creatorProducts' ? 'memberActiveProducts' : sort;
		const tieByRank = ['memberActiveProducts', 'memberFollowers', 'memberProducts'].includes(field);
		return [{ $sort: { [field]: direction, ...(tieByRank ? { memberRank: Direction.DESC } : {}), _id: -1 } }];
	}

	public async likeTargetMember(memberId: ObjectId, likeRefId: ObjectId): Promise<Member> {
		if (memberId.equals(likeRefId)) throw new BadRequestException(Message.NOT_ALLOWED_REQUEST); // D-22
		const target = await this.memberModel.findOne({ _id: likeRefId, memberStatus: MemberStatus.ACTIVE }).exec();
		if (!target) throw new NotFoundException(Message.NO_DATA_FOUND);

		const input: LikeInput = {
			memberId: memberId,
			likeRefId: likeRefId,
			likeGroup: LikeGroup.MEMBER,
		};

		//LIKE TOGGLE
		const modifier: number = await this.likeService.toggleLike(input);
		const result = await this.memberStatsEditor({ _id: likeRefId, targetKey: 'memberLikes', modifier: modifier });

		if (!result) throw new InternalServerErrorException(Message.SOMETHING_WENT_WRONG);
		return withMeLiked(result, input, modifier);
	}

	public async getAllMembersByAdmin(input: MembersInquiry): Promise<Members> {
		const { memberStatus, memberType, text } = input.search;
		const match: T = {};
		const sort: T = { [input?.sort ?? 'createdAt']: input?.direction ?? Direction.DESC };

		if (memberStatus) match.memberStatus = memberStatus;
		if (memberType) match.memberType = memberType;
		if (text) match.memberNick = { $regex: new RegExp(escapeRegex(text), 'i') };

		const result = await this.memberModel
			.aggregate([
				{ $match: match },
				excludeMemberSecrets,
				{ $sort: sort },
				{
					$facet: {
						list: [{ $skip: (input.page - 1) * input.limit }, { $limit: input.limit }],
						metaCounter: [{ $count: 'total' }],
					},
				},
			])
			.exec();

		if (!result.length) throw new InternalServerErrorException(Message.NO_DATA_FOUND);

		return result[0] as Members;
	}

	public async updateMemberByAdmin(input: MemberUpdateByAdmin): Promise<Member> {
		let result: HydratedDocument<Member> | null;
		try {
			result = await this.memberModel.findOneAndUpdate({ _id: input._id }, { $set: input }, { new: true }).exec();
		} catch (err) {
			if (isDuplicateKeyError(err)) throw new ConflictException(Message.USED_MEMBER_NICK_OR_PHONE); // B15
			throw err;
		}
		if (!result) throw new NotFoundException(Message.UPDATE_FAILED);

		// a deleted member leaves every follow list, and the other side's counter drops (D-39)
		if (input.memberStatus === MemberStatus.DELETE) {
			await this.removeAllFollowsOf(shapeInToMongoObjectId(input._id));
		}

		const updateMember: Member = result.toObject();
		return updateMember;
	}

	/**
	 * D-39 / D-40: removes every follow of a member who must not be in the social graph (deleted, or an admin), both directions, and moves the counters of the members on the
	 * other side (their memberFollowers / memberFollowings drop by 1 per removed follow). The deleted member's own
	 * counters go to 0. Each follow is removed with its own findOneAndDelete and its counter moves only when that call
	 * removed it, so a concurrent unsubscribe can't lower a counter twice. Re-runnable: a second call finds nothing.
	 */
	public async removeAllFollowsOf(memberId: ObjectId): Promise<{ followers: number; followings: number }> {
		const follows = await this.followModel
			.find({ $or: [{ followingId: memberId }, { followerId: memberId }] })
			.select('_id followerId followingId')
			.lean<Array<{ _id: ObjectId; followerId: ObjectId; followingId: ObjectId }>>()
			.exec();

		let followers = 0;
		let followings = 0;
		for (const follow of follows) {
			const removed = await this.followModel.findOneAndDelete({ _id: follow._id }).exec();
			if (!removed) continue;
			if (memberId.equals(follow.followingId)) {
				// someone followed the deleted member: that someone follows one member less
				await this.memberModel.updateOne({ _id: follow.followerId }, { $inc: { memberFollowings: -1 } }).exec();
				followers += 1;
			} else {
				// the deleted member followed someone: that someone has one follower less
				await this.memberModel.updateOne({ _id: follow.followingId }, { $inc: { memberFollowers: -1 } }).exec();
				followings += 1;
			}
		}

		await this.memberModel.updateOne({ _id: memberId }, { $set: { memberFollowers: 0, memberFollowings: 0 } }).exec();
		return { followers, followings };
	}

	public async memberStatsEditor(input: StatisticModifier): Promise<Member> {
		const { _id, targetKey, modifier } = input;
		const result = await this.memberModel
			.findByIdAndUpdate(
				_id,
				{
					$inc: { [targetKey]: modifier },
				},
				{ new: true },
			)
			.exec();
		if (!result) throw new InternalServerErrorException(Message.UPDATE_FAILED);
		return result;
	}

	/**
	 * Visibility of one member profile, the same rule as getMember: ACTIVE and BLOCK for everyone, DELETE for nobody.
	 * Child records (e.g. comments on the member) follow the same rule (D-16 principle).
	 */
	public isMemberVisible(member: Pick<Member, 'memberStatus'>): boolean {
		return member.memberStatus === MemberStatus.ACTIVE || member.memberStatus === MemberStatus.BLOCK;
	}
}
