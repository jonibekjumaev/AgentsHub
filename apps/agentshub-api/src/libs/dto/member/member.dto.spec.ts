import { Types } from 'mongoose';
import { invalidFields, validationErrors, without } from '../../../../test/utils/validate-dto';
import { Message } from '../../enums/common.enum';
import { MemberStatus, MemberType } from '../../enums/member.enum';
import {
	ChangePasswordInput,
	CreatorsInquiry,
	CRISearch,
	LoginInput,
	MemberInput,
	MembersInquiry,
	PasswordResetRequest,
} from './member.input';
import { MemberUpdate, MemberUpdateByAdmin } from './member.update';

const signup = { memberNick: 'alice', memberPassword: 'longenough', memberType: 'USER', verificationToken: 'a.b.c' };
const adminUpdate = { _id: new Types.ObjectId().toHexString() };

const validTelegrams = ['JumaevJonibek', 'seed_nova', 'abcde', 'a1234', `a${'b'.repeat(31)}`];
const invalidTelegrams = [
	'@JumaevJonibek', // stored without @
	'abcd', // 4 characters
	`a${'b'.repeat(32)}`, // 33 characters
	'1abcde', // starts with a digit
	'_abcde', // starts with an underscore
	'jumaev.jonibek',
	'jumaev jonibek',
	'https://t.me/JumaevJonibek',
	'+998901234567',
	'',
];
describe('MemberInput, signup', () => {
	it('accepts a valid USER and CREATOR signup', async () => {
		expect(await invalidFields(MemberInput, signup)).toEqual([]);
		expect(await invalidFields(MemberInput, { ...signup, memberType: MemberType.CREATOR })).toEqual([]);
	});

	describe('memberType (D-14)', () => {
		it('rejects ADMIN', async () => {
			expect(await invalidFields(MemberInput, { ...signup, memberType: MemberType.ADMIN })).toEqual(['memberType']);
		});

		it('is required', async () => {
			expect(await invalidFields(MemberInput, without(signup, 'memberType'))).toEqual(['memberType']);
		});
	});

	describe('memberPassword, new password (D-26)', () => {
		const passwordErrors = async (memberPassword: string) =>
			(await validationErrors(MemberInput, { ...signup, memberPassword })).memberPassword;

		it.each([
			['8 characters', 'a'.repeat(8)],
			['a passphrase with spaces', 'correct horse battery staple'],
			['72 ASCII bytes', 'a'.repeat(72)],
			['36 Cyrillic letters (72 bytes)', 'ж'.repeat(36)],
			['18 emoji (72 bytes)', '😀'.repeat(18)],
			['8 emoji (8 characters, 32 bytes)', '😀'.repeat(8)],
		])('accepts %s', async (_label, password) => {
			expect(await passwordErrors(password)).toBeUndefined();
		});

		it.each([
			['7 characters', 'a'.repeat(7)],
			['an empty string', ''],
			['7 emoji (7 characters, 28 bytes)', '😀'.repeat(7)],
		])('rejects %s as too short', async (_label, password) => {
			expect(await passwordErrors(password)).toContain(Message.PASSWORD_TOO_SHORT);
		});

		it.each([
			['73 ASCII bytes', 'a'.repeat(73)],
			['37 Cyrillic letters (74 bytes)', 'ж'.repeat(37)],
			['19 emoji (76 bytes)', '😀'.repeat(19)],
		])('rejects %s as too long', async (_label, password) => {
			expect(await passwordErrors(password)).toEqual([Message.PASSWORD_TOO_LONG]);
		});
	});

	// D-68: the phone number or email comes from the token (its format is checked when the code is requested,
	// verification-target.spec.ts); memberPhone is no longer a signup field
	it('verificationToken is required', async () => {
		expect(await invalidFields(MemberInput, without(signup, 'verificationToken'))).toEqual(['verificationToken']);
		expect(await invalidFields(MemberInput, { ...signup, verificationToken: '' })).toEqual(['verificationToken']);
	});

	it('memberNick must be 3–20 characters (D-70)', async () => {
		expect(await invalidFields(MemberInput, { ...signup, memberNick: 'ab' })).toEqual(['memberNick']);
		expect(await invalidFields(MemberInput, { ...signup, memberNick: 'abc' })).toEqual([]);
		expect(await invalidFields(MemberInput, { ...signup, memberNick: 'a'.repeat(20) })).toEqual([]);
		expect(await invalidFields(MemberInput, { ...signup, memberNick: 'a'.repeat(21) })).toEqual(['memberNick']);
	});

	it('login, reset and both updates take the same 3–20 nick, so a 20-character member can log in (D-70)', async () => {
		const nick = 'jonibek_jumaev_aihub'; // 20
		expect(await invalidFields(LoginInput, { memberNick: nick, memberPassword: 'x' })).toEqual([]);
		expect(await invalidFields(PasswordResetRequest, { memberNick: nick })).toEqual([]);
		expect(await invalidFields(MemberUpdate, { memberNick: nick })).toEqual([]);
		expect(await invalidFields(MemberUpdateByAdmin, { _id: '507f1f77bcf86cd799439011', memberNick: nick })).toEqual([]);
		expect(await invalidFields(LoginInput, { memberNick: `${nick}x`, memberPassword: 'x' })).toEqual(['memberNick']);
		expect(await invalidFields(PasswordResetRequest, { memberNick: `${nick}x` })).toEqual(['memberNick']);
		expect(await invalidFields(MemberUpdate, { memberNick: `${nick}x` })).toEqual(['memberNick']);
		expect(
			await invalidFields(MemberUpdateByAdmin, { _id: '507f1f77bcf86cd799439011', memberNick: `${nick}x` }),
		).toEqual(['memberNick']);
	});
});

describe('existing passwords are only checked for non-empty (D-26)', () => {
	it.each(['a', 'abcde', 'a'.repeat(13), 'a'.repeat(200)])('login accepts a %p-length password', async (password) => {
		expect(await invalidFields(LoginInput, { memberNick: 'alice', memberPassword: password })).toEqual([]);
	});

	it('login rejects an empty password', async () => {
		expect(await invalidFields(LoginInput, { memberNick: 'alice', memberPassword: '' })).toEqual(['memberPassword']);
	});

	it('changePassword checks only non-empty for the current password, and D-26 for the new one', async () => {
		const valid = { currentPassword: 'abc', newPassword: 'a'.repeat(8) };

		expect(await invalidFields(ChangePasswordInput, valid)).toEqual([]);
		expect(await invalidFields(ChangePasswordInput, { ...valid, currentPassword: '' })).toEqual(['currentPassword']);
		expect(
			(await validationErrors(ChangePasswordInput, { ...valid, newPassword: 'a'.repeat(7) })).newPassword,
		).toContain(Message.PASSWORD_TOO_SHORT);
		expect(
			(await validationErrors(ChangePasswordInput, { ...valid, newPassword: 'a'.repeat(73) })).newPassword,
		).toEqual([Message.PASSWORD_TOO_LONG]);
	});
});

describe.each([
	['MemberUpdate', MemberUpdate, {}],
	['MemberUpdateByAdmin', MemberUpdateByAdmin, adminUpdate],
])('%s', (_name, cls, base) => {
	it('accepts an update with every field left out', async () => {
		expect(await invalidFields(cls, base)).toEqual([]);
	});

	it.each(['memberNick', 'memberImage'])('rejects null for the required field %s (B11, B2)', async (field) => {
		expect(await invalidFields(cls, { ...base, [field]: null })).toEqual([field]);
	});

	it.each(['memberFullName', 'memberDesc', 'memberTelegram'])(
		'accepts null for the clearable field %s',
		async (field) => {
			expect(await invalidFields(cls, { ...base, [field]: null })).toEqual([]);
		},
	);

	it('memberDesc is at most 500 characters (D-35)', async () => {
		expect(await invalidFields(cls, { ...base, memberDesc: 'a'.repeat(500) })).toEqual([]);
		expect(await invalidFields(cls, { ...base, memberDesc: 'a'.repeat(501) })).toEqual(['memberDesc']);
	});

	it("accepts '' for memberImage: no image (D-15)", async () => {
		expect(await invalidFields(cls, { ...base, memberImage: '' })).toEqual([]);
	});

	it.each(validTelegrams)('accepts the Telegram username %p (D-59)', async (memberTelegram) => {
		expect(await invalidFields(cls, { ...base, memberTelegram })).toEqual([]);
	});

	it.each(invalidTelegrams)('rejects the Telegram username %p with INVALID_TELEGRAM', async (memberTelegram) => {
		const errors = await validationErrors(cls, { ...base, memberTelegram });

		expect(Object.keys(errors)).toEqual(['memberTelegram']);
		expect(errors.memberTelegram).toContain(Message.INVALID_TELEGRAM);
	});
});

describe('MemberUpdate.memberBrowsePrivately (D-42)', () => {
	it('accepts true and false', async () => {
		expect(await invalidFields(MemberUpdate, { memberBrowsePrivately: true })).toEqual([]);
		expect(await invalidFields(MemberUpdate, { memberBrowsePrivately: false })).toEqual([]);
	});

	it('rejects null and non-booleans: the setting is a plain on/off', async () => {
		expect(await invalidFields(MemberUpdate, { memberBrowsePrivately: null })).toEqual(['memberBrowsePrivately']);
		expect(await invalidFields(MemberUpdate, { memberBrowsePrivately: 'yes' })).toEqual(['memberBrowsePrivately']);
	});
});

describe('MemberUpdateByAdmin only', () => {
	it('rejects a malformed _id (B18)', async () => {
		expect(await invalidFields(MemberUpdateByAdmin, { _id: 'abc' })).toEqual(['_id']);
	});

	it('rejects null and unknown values for memberStatus (B11)', async () => {
		expect(await invalidFields(MemberUpdateByAdmin, { ...adminUpdate, memberStatus: null })).toEqual(['memberStatus']);
		expect(await invalidFields(MemberUpdateByAdmin, { ...adminUpdate, memberStatus: 'GONE' })).toEqual([
			'memberStatus',
		]);
		expect(await invalidFields(MemberUpdateByAdmin, { ...adminUpdate, memberStatus: MemberStatus.BLOCK })).toEqual([]);
	});
});

describe('nested search inputs are validated (B16)', () => {
	const inquiry = { page: 1, limit: 10 };

	it.each([
		['CreatorsInquiry', CreatorsInquiry],
		['MembersInquiry', MembersInquiry],
	])('%s rejects a 101-character search.text and accepts 100', async (_name, cls) => {
		expect(await invalidFields(cls, { ...inquiry, search: { text: 'a'.repeat(101) } })).toEqual(['search.text']);
		expect(await invalidFields(cls, { ...inquiry, search: { text: 'a'.repeat(100) } })).toEqual([]);
	});

	it('rejects page and limit below 1, and an unknown sort', async () => {
		const fields = await invalidFields(CreatorsInquiry, { page: 0, limit: 0, sort: 'memberPassword', search: {} });

		expect(fields).toEqual(['limit', 'page', 'sort']);
	});

	it.each(['memberFollowers', 'creatorProducts', 'creatorName'])(
		'CreatorsInquiry accepts the D-45 sort %s',
		async (sort) => {
			expect(await invalidFields(CreatorsInquiry, { ...inquiry, sort, search: {} })).toEqual([]);
		},
	);

	it('CRISearch checks the D-45 filters (also the getCreatorFacets input)', async () => {
		expect(
			await invalidFields(CRISearch, {
				categoryList: ['SALES', 'EDUCATION'],
				withAgentsOnly: true,
				followingOnly: false,
			}),
		).toEqual([]);
		expect(
			await invalidFields(CRISearch, { categoryList: ['REAL_ESTATE'], withAgentsOnly: 'yes', followingOnly: 1 }),
		).toEqual(['categoryList', 'followingOnly', 'withAgentsOnly']);
	});
});
