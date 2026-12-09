import { Schema } from 'mongoose';
import { MemberAuthType, MemberStatus, MemberType } from '../libs/enums/member.enum';

const MemberSchema = new Schema(
	{
		memberType: {
			type: String,
			enum: MemberType,
			default: MemberType.USER,
		},

		memberStatus: {
			type: String,
			enum: MemberStatus,
			default: MemberStatus.ACTIVE,
		},

		memberAuthType: {
			type: String,
			enum: MemberAuthType,
			default: MemberAuthType.PHONE,
		},

		// D-68: E.164. Required only for members who verified by Telegram; email members may have none. Unique among
		// verified numbers (index below), so an unverified number can never block its real owner. Private: only the
		// member themself and admins read it (MemberContactResolver)
		memberPhone: {
			type: String,
		},

		// D-68: when the phone number / email was proven by a code. Only a verified channel receives reset codes
		memberPhoneVerifiedAt: {
			type: Date,
		},

		memberEmailVerifiedAt: {
			type: Date,
		},

		// D-68: written into every access token (claim tv). Raising it ends every session issued before: a token whose
		// tv is lower is refused (AuthService.authenticate, the socket). Raised when the password changes or is reset
		memberTokenVersion: {
			type: Number,
			default: 0,
		},

		memberNick: {
			type: String,
			index: { unique: true, sparse: true },
			required: true,
		},

		memberPassword: {
			type: String,
			required: true,
			select: false,
		},

		memberFullName: {
			type: String,
		},

		memberImage: {
			type: String,
			default: '',
		},

		// D-68: the verified email of an email member (no longer a public contact, D-07 amended). Private like memberPhone
		memberEmail: {
			type: String,
			trim: true,
			lowercase: true,
		},

		// D-59: a Telegram username without '@' (replaced memberWhatsapp)
		memberTelegram: {
			type: String,
			trim: true,
		},

		memberDesc: {
			type: String,
		},

		// D-42: when true, this member's profile visits are not shown to the profile owner (only counted)
		memberBrowsePrivately: {
			type: Boolean,
			default: false,
		},

		memberProducts: {
			type: Number,
			default: 0,
		},

		memberBriefs: {
			type: Number,
			default: 0,
		},

		memberArticles: {
			type: Number,
			default: 0,
		},

		memberFollowers: {
			type: Number,
			default: 0,
		},

		memberFollowings: {
			type: Number,
			default: 0,
		},

		memberPoints: {
			type: Number,
			default: 0,
		},

		memberLikes: {
			type: Number,
			default: 0,
		},

		memberViews: {
			type: Number,
			default: 0,
		},

		memberComments: {
			type: Number,
			default: 0,
		},

		memberRank: {
			type: Number,
			default: 0,
		},

		// 1, 2, 3… among ranked ACTIVE creators, written by the nightly batch; missing = not ranked (Step 13a item 5)
		memberRankPosition: {
			type: Number,
		},

		memberWarnings: {
			type: Number,
			default: 0,
		},

		memberBlocks: {
			type: Number,
			default: 0,
		},

		deletedAt: {
			type: Date,
		},
	},
	{ timestamps: true, collection: 'members' },
);

// D-68: one account per verified phone number / email; unverified values (members from before D-68) don't count
MemberSchema.index(
	{ memberPhone: 1 },
	{ name: 'memberPhone_verified', unique: true, partialFilterExpression: { memberPhoneVerifiedAt: { $exists: true } } },
);
MemberSchema.index(
	{ memberEmail: 1 },
	{ name: 'memberEmail_verified', unique: true, partialFilterExpression: { memberEmailVerifiedAt: { $exists: true } } },
);

export default MemberSchema;
