import { Types } from 'mongoose';
import {
	corsOrigins,
	escapeRegex,
	excludeDeletedMember,
	excludeMemberSecrets,
	getUploadPath,
	lookupFavorite,
	lookupFollowerData,
	lookupFollowingData,
	lookupMember,
	lookupVisit,
	portFromEnv,
	shapeInToMongoObjectId,
	unwindKeepingItem,
	validUploadTargets,
} from './config';
import { MemberStatus } from './enums/member.enum';

describe('escapeRegex (S8)', () => {
	it('makes "(" a valid pattern that matches only itself', () => {
		const pattern = new RegExp(escapeRegex('('), 'i');

		expect(pattern.test('a (b')).toBe(true);
		expect(pattern.test('ab')).toBe(false);
	});

	it('matches "a.b" literally, not as "any character"', () => {
		const pattern = new RegExp(escapeRegex('a.b'), 'i');

		expect(pattern.test('A.B')).toBe(true);
		expect(pattern.test('axb')).toBe(false);
	});

	it('escapes every regex metacharacter', () => {
		const text = '.*+?^${}()|[]\\';

		expect(new RegExp(`^${escapeRegex(text)}$`).test(text)).toBe(true);
	});
});

describe('getUploadPath (S2)', () => {
	it('returns uploads/<target>/<name> for every allowed target', () => {
		for (const target of validUploadTargets) {
			expect(getUploadPath(target, 'abc.png')).toBe(`uploads/${target}/abc.png`);
		}
	});

	it('rejects a target outside the whitelist', () => {
		expect(getUploadPath('../../tmp', 'abc.png')).toBeNull();
		expect(getUploadPath('property', 'abc.png')).toBeNull();
		expect(getUploadPath('product', 'abc.png')).toBeNull(); // D-61: agents have no images
	});

	it('rejects a file name that leaves the target folder', () => {
		expect(getUploadPath('member', '../../../evil.png')).toBeNull();
	});
});

describe('shapeInToMongoObjectId', () => {
	it('converts a string id and returns an ObjectId unchanged', () => {
		const id = new Types.ObjectId();

		expect(shapeInToMongoObjectId(id.toHexString()).equals(id)).toBe(true);
		expect(shapeInToMongoObjectId(id)).toBe(id);
	});
});

describe('member lookups (D-38, S16)', () => {
	it.each([
		['lookupMember', lookupMember],
		['lookupFollowingData', lookupFollowingData],
		['lookupFollowerData', lookupFollowerData],
		['lookupFavorite', lookupFavorite],
		['lookupVisit', lookupVisit],
	])('%s never joins a DELETE member and never returns the password hash', (_name, lookup) => {
		expect(lookup.$lookup.from).toBe('members');
		expect(lookup.$lookup.pipeline).toEqual([excludeDeletedMember, excludeMemberSecrets]);
		expect(excludeDeletedMember).toEqual({ $match: { memberStatus: { $ne: MemberStatus.DELETE } } });
	});

	it('unwindKeepingItem keeps the item when its member is missing (a plain $unwind would drop it)', () => {
		expect(unwindKeepingItem('$memberData')).toEqual({
			$unwind: { path: '$memberData', preserveNullAndEmptyArrays: true },
		});
	});
});

describe('corsOrigins (D-62)', () => {
	it('allows only the listed origins, trimmed and without a trailing slash', () => {
		expect(corsOrigins(' https://aihubs.uz/ , https://www.aihubs.uz', true)).toEqual([
			'https://aihubs.uz',
			'https://www.aihubs.uz',
		]);
	});

	it('allows any origin in development when nothing is set', () => {
		expect(corsOrigins(undefined, false)).toBe(true);
		expect(corsOrigins(' , ', false)).toBe(true);
	});

	it('refuses to start in production without origins, instead of opening the API to every site', () => {
		expect(() => corsOrigins(undefined, true)).toThrow('CORS_ORIGINS is required in production');
		expect(() => corsOrigins('', true)).toThrow('CORS_ORIGINS is required in production');
	});

	it('rejects an entry that is not a bare origin', () => {
		expect(() => corsOrigins('aihubs.uz', true)).toThrow('not an origin');
		expect(() => corsOrigins('https://aihubs.uz/app', false)).toThrow('not an origin');
		expect(() => corsOrigins('*', false)).toThrow('not an origin');
	});
});

describe('portFromEnv (B26)', () => {
	it('takes a port number, trimmed', () => {
		expect(portFromEnv('3005', 3000)).toBe(3005);
		expect(portFromEnv(' 3008 ', 3000)).toBe(3008);
	});

	it('falls back when the value is missing, empty, blank or not a port', () => {
		expect(portFromEnv(undefined, 3000)).toBe(3000);
		expect(portFromEnv('', 3000)).toBe(3000);
		expect(portFromEnv('   ', 3008)).toBe(3008);
		expect(portFromEnv('abc', 3000)).toBe(3000);
		expect(portFromEnv('0', 3000)).toBe(3000);
		expect(portFromEnv('70000', 3000)).toBe(3000);
		expect(portFromEnv('30.5', 3000)).toBe(3000);
	});
});
