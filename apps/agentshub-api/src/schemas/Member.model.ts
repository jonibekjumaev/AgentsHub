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

		memberPhone: {
			type: String,
			index: { unique: true, sparse: true },
			required: true,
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

		// Contact info: returned only to logged-in members (D-07)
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

export default MemberSchema;
