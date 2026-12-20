import { collectReferences, findOrphans, normalizeUploadPath, orphanMinAgeMs } from './orphan-uploads';

describe('orphan uploads (Step 13a item 9, D-36)', () => {
	const now = Date.UTC(2026, 9, 21);
	const old = now - orphanMinAgeMs;
	const file = (path: string, mtimeMs = old) => ({ path, mtimeMs, size: 10 });

	it('collects memberImage and articleImage, skipping empty values', () => {
		const references = collectReferences({
			members: [
				{ memberImage: 'uploads/member/a.png' },
				{ memberImage: '/uploads/member/b.png' },
				{ memberImage: '' },
				{},
			],
			boardArticles: [{ articleImage: 'uploads\\article\\d.png' }, { articleImage: null }],
			products: [],
		});
		expect([...references].sort()).toEqual(['uploads/article/d.png', 'uploads/member/a.png', 'uploads/member/b.png']);
	});

	it('collects every path in productImages, flattening across products (D-74)', () => {
		const references = collectReferences({
			members: [],
			boardArticles: [],
			products: [
				{ productImages: ['uploads/product/a.webp', 'uploads/product/b.webp'] },
				{ productImages: [] }, // no images uploaded
				{}, // a product saved before D-74's default backfilled it
			],
		});
		expect([...references].sort()).toEqual(['uploads/product/a.webp', 'uploads/product/b.webp']);
	});

	it('an orphan is unreferenced and at least 24 h old', () => {
		const references = new Set(['uploads/member/used.png']);
		const files = [
			file('uploads/member/used.png'),
			file('uploads/member/orphan.png'),
			file('uploads/member/fresh.png', old + 1), // younger than 24 h: its form may still be open
		];
		expect(findOrphans(files, references, now).map((f) => f.path)).toEqual(['uploads/member/orphan.png']);
	});

	it('only member, article and product folders are scanned; uploads/property (D-13) is never touched', () => {
		const files = [file('uploads/property/old.png'), file('uploads/other.png'), file('uploads/member/x.png')];
		expect(findOrphans(files, new Set(), now).map((f) => f.path)).toEqual(['uploads/member/x.png']);
	});

	it('cleans an old, unreferenced agent image but keeps one a product still points to (D-74)', () => {
		const references = new Set(['uploads/product/used.webp']);
		const files = [file('uploads/product/used.webp'), file('uploads/product/orphan.webp')];
		expect(findOrphans(files, references, now).map((f) => f.path)).toEqual(['uploads/product/orphan.webp']);
	});

	it('normalizes Windows separators and a leading slash', () => {
		expect(normalizeUploadPath('\\uploads\\member\\a.png')).toBe('uploads/member/a.png');
	});
});
