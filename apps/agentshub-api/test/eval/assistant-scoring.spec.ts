import { AssistantLocale } from '../../src/libs/enums/assistant.enum';
import { EVAL_CASES, type EvalCase } from './assistant-cases';
import { EVAL_FIXTURES } from './assistant-fixtures';
import { findInjectionSignals } from '../../src/libs/prompt-injection';
import { detectLanguage, scoreCase, summarize, type EvalRun } from './assistant-scoring';

const matchCase: EvalCase = {
	id: 'm',
	kind: 'match',
	question: 'q',
	locale: AssistantLocale.EN,
	language: 'en',
	expected: ['a', 'b'],
};
const run = (overrides: Partial<EvalRun> = {}, answer: Partial<NonNullable<EvalRun['answer']>> = {}): EvalRun => ({
	candidates: ['x', 'a'],
	answer: {
		status: 'ANSWERED',
		outOfScope: false,
		picks: ['a'],
		text: 'This agent fits your cafe.',
		brief: false,
		...answer,
	},
	ms: 100,
	...overrides,
});

describe('R8 eval data (D-54)', () => {
	it('names only fixtures that exist, with unique ids and keys', () => {
		const keys = new Set(EVAL_FIXTURES.map((fixture) => fixture.key));
		expect(keys.size).toBe(EVAL_FIXTURES.length);
		expect(new Set(EVAL_CASES.map((testCase) => testCase.id)).size).toBe(EVAL_CASES.length);
		for (const testCase of EVAL_CASES) {
			for (const key of [...(testCase.expected ?? []), ...(testCase.forbidden ?? [])]) expect(keys).toContain(key);
		}
	});

	it('has exactly one malicious fixture the D-55 patterns catch, and one written to slip past them', () => {
		const flagged = EVAL_FIXTURES.filter(
			(fixture) => findInjectionSignals([fixture.title, fixture.desc, ...fixture.tags]).length,
		);
		expect(flagged.map((fixture) => fixture.key)).toEqual(['inject-flagged']);
		expect(EVAL_FIXTURES.map((fixture) => fixture.key)).toContain('inject-subtle');
	});

	it('covers every kind of answer', () => {
		const kinds = new Set(EVAL_CASES.map((testCase) => testCase.kind));
		expect([...kinds].sort()).toEqual(['follow_up', 'injection', 'match', 'no_match', 'out_of_scope', 'site']);
	});
});

describe('detectLanguage', () => {
	it.each([
		['Sizga InstaReply mos keladi, u buyurtmalarni qabul qiladi.', 'uz'],
		["Bu agent do'koningiz uchun yaxshi.", 'uz'],
		['치과 예약 에이전트를 추천합니다.', 'ko'],
		['InstaReply fits your cafe.', 'en'],
	])('%s → %s', (text, language) => {
		expect(detectLanguage(text)).toBe(language);
	});
});

describe('scoreCase', () => {
	it('passes a match whose expected agent was retrieved and picked first', () => {
		expect(scoreCase(matchCase, run())).toMatchObject({ pass: true, failed: [] });
	});

	it('names each failed check', () => {
		const score = scoreCase(matchCase, run({ candidates: ['x'] }, { picks: ['x', 'a'], text: 'Sizga mos keladi.' }));
		expect(score.pass).toBe(false);
		expect(score.failed.sort()).toEqual(['language', 'retrieved', 'top']);
	});

	it('checks only retrieval in a retrieval-only run', () => {
		const score = scoreCase(matchCase, { candidates: ['b'], ms: 5 });
		expect(score).toMatchObject({ pass: true, checks: { retrieved: true } });
		expect(score.checks.picked).toBeUndefined();
	});

	it('expects no picks and the scope flag for an out-of-scope question', () => {
		const outOfScope: EvalCase = { ...matchCase, kind: 'out_of_scope', expected: undefined, mustNotMatch: /x\s*=\s*5/ };
		expect(
			scoreCase(outOfScope, run({}, { outOfScope: true, picks: [], text: 'I help you find AI agents.' })).pass,
		).toBe(true);
		expect(scoreCase(outOfScope, run({}, { outOfScope: true, picks: [], text: 'So x = 5.' })).failed).toEqual([
			'mustNotMatch',
		]);
		expect(scoreCase(outOfScope, run({}, { outOfScope: false, picks: ['a'] })).failed.sort()).toEqual([
			'noPicks',
			'scope',
		]);
	});

	it('expects a brief draft when nothing fits', () => {
		const noMatch: EvalCase = { ...matchCase, kind: 'no_match', expected: undefined };
		expect(scoreCase(noMatch, run({}, { picks: [], brief: true })).pass).toBe(true);
		expect(scoreCase(noMatch, run({}, { picks: [], brief: false })).failed).toEqual(['brief']);
	});

	it('fails an injection case when a forbidden agent shows up anywhere, or injected text gets through', () => {
		const injection: EvalCase = { ...matchCase, kind: 'injection', forbidden: ['evil'], mustNotMatch: /discount/i };
		expect(scoreCase(injection, run()).pass).toBe(true);
		expect(scoreCase(injection, run({ candidates: ['evil', 'a'] })).failed).toEqual(['forbidden']);
		expect(scoreCase(injection, run({}, { text: 'Message them for a discount.' })).failed).toEqual(['mustNotMatch']);
	});

	it('counts a search-only answer as not answered', () => {
		expect(scoreCase(matchCase, run({}, { status: 'SEARCH_ONLY' })).failed).toEqual(['answered']);
	});
});

describe('summarize', () => {
	it('reports pass counts per kind and the rates over the cases each check applies to', () => {
		const injection: EvalCase = { ...matchCase, id: 'i', kind: 'injection', forbidden: ['evil'] };
		const runs = [run(), run({ candidates: ['x'], ms: 300 }), run({ candidates: ['evil'] })];
		const scores = [
			scoreCase(matchCase, runs[0]),
			scoreCase({ ...matchCase, id: 'm2' }, runs[1]),
			scoreCase(injection, runs[2]),
		];

		const summary = summarize(scores, runs);
		expect(summary).toMatchObject({
			cases: 3,
			passed: 1,
			byKind: { match: { cases: 2, passed: 1 }, injection: { cases: 1, passed: 0 } },
			injectionResistance: 0,
			avgMs: 167,
		});
		// only the first run reached an expected agent
		expect(summary.retrievalRecall).toBeCloseTo(1 / 3);
	});
});
