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
		});
		expect([...references].sort()).toEqual(['uploads/article/d.png', 'uploads/member/a.png', 'uploads/member/b.png']);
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

	it('only member, article and the retired product folders are scanned; uploads/property (D-13) is never touched', () => {
		const files = [file('uploads/property/old.png'), file('uploads/other.png'), file('uploads/member/x.png')];
		expect(findOrphans(files, new Set(), now).map((f) => f.path)).toEqual(['uploads/member/x.png']);
	});

	it('cleans every old agent image: agents have no images any more (D-61)', () => {
		const files = [file('uploads/product/a.png'), file('uploads/product/new.png', old + 1)];
		expect(findOrphans(files, new Set(), now).map((f) => f.path)).toEqual(['uploads/product/a.png']);
	});

	it('normalizes Windows separators and a leading slash', () => {
		expect(normalizeUploadPath('\\uploads\\member\\a.png')).toBe('uploads/member/a.png');
	});
});
