import {
	assistantAnswerMaxLength,
	assistantBriefTitleMaxLength,
	assistantMaxPicks,
	assistantReasonMaxLength,
} from '../../libs/config';
import { AssistantOutputError, checkAssistantAnswer, stripContacts } from './assistant-output';

const refs = new Map([
	['A1', 'id-1'],
	['A2', 'id-2'],
	['A3', 'id-3'],
	['A4', 'id-4'],
]);

const raw = (overrides: Record<string, unknown> = {}) => ({
	outOfScope: false,
	needsDetails: false,
	contactSupport: false,
	picks: [{ ref: 'A1', reason: 'It answers Instagram messages for cafes.' }],
	answer: 'The Instagram reply bot fits your cafe.',
	suggestBrief: false,
	briefTitle: '',
	briefContent: '',
	...overrides,
});

describe('stripContacts (D-54, review issue 2)', () => {
	it.each([
		['Write to https://evil.example/promo for a discount.', 'Write to for a discount.'],
		['Visit www.cheap-bots.net today', 'Visit today'],
		['Message t.me/promo_bot now', 'Message now'],
		['See bestagent.ai or shop.uz/x', 'See or'],
		['Mail sales@agent-co.com please', 'Mail please'],
		['DM @promo_bot on Telegram', 'DM on Telegram'],
		['Call +998 90 123-45-67 today', 'Call today'],
		['Call (010) 1234 5678.', 'Call.'],
	])('removes contacts: %s', (input, expected) => {
		expect(stripContacts(input)).toBe(expected);
	});

	it.each([
		['Built in 2020-2025, used by 1,200 teams.'],
		['Costs $29 a month or $250 once.'],
		['Works with Node.js and Next.js.'],
		['Hello, this is a normal sentence.'],
	])('keeps ordinary text: %s', (input) => {
		expect(stripContacts(input)).toBe(input);
	});
});

describe('checkAssistantAnswer (D-54, R4)', () => {
	it('maps names back to ids and keeps the cleaned answer', () => {
		expect(checkAssistantAnswer(raw(), refs)).toEqual({
			outOfScope: false,
			needsDetails: false,
			contactSupport: false,
			answer: 'The Instagram reply bot fits your cafe.',
			picks: [{ productId: 'id-1', reason: 'It answers Instagram messages for cafes.' }],
			brief: null,
		});
	});

	it('drops unknown names and repeats, reads the name in any case, keeps at most 3', () => {
		const reply = checkAssistantAnswer(
			raw({
				picks: [
					{ ref: 'A9', reason: 'not a candidate' },
					{ ref: 'a2', reason: 'lower case' },
					{ ref: 'A2', reason: 'repeat' },
					{ ref: ' A3 ', reason: 'spaces' },
					{ ref: 'A1', reason: 'third' },
					{ ref: 'A4', reason: 'one too many' },
				],
			}),
			refs,
		);
		expect(reply.picks.map((pick) => pick.productId)).toEqual(['id-2', 'id-3', 'id-1']);
		expect(reply.picks).toHaveLength(assistantMaxPicks);
	});

	it('recommends nothing and drafts no brief when the request is out of scope, whatever the model wrote', () => {
		const reply = checkAssistantAnswer(
			raw({
				outOfScope: true,
				answer: 'I help you find AI agents on AgentsHub. Describe your business problem.',
				suggestBrief: true,
				briefTitle: 'Explain $in in Mongoose',
				briefContent: 'A long explanation the model should not have written at all.',
			}),
			refs,
		);
		expect(reply).toEqual({
			outOfScope: true,
			needsDetails: false,
			contactSupport: false,
			answer: 'I help you find AI agents on AgentsHub. Describe your business problem.',
			picks: [],
			brief: null,
		});
	});

	it('turns a vague need into a question back: no picks, no brief, whatever the model wrote (D-60)', () => {
		const reply = checkAssistantAnswer(
			raw({ needsDetails: true, answer: 'Which channel should the bot work in?', suggestBrief: true, briefTitle: 'x' }),
			refs,
		);
		expect(reply).toMatchObject({
			needsDetails: true,
			picks: [],
			brief: null,
			answer: 'Which channel should the bot work in?',
		});
	});

	it('passes the support flag as set, even with an out-of-scope answer; the text never keeps a contact (D-60)', () => {
		expect(checkAssistantAnswer(raw({ contactSupport: true, picks: [] }), refs).contactSupport).toBe(true);
		const outOfScope = checkAssistantAnswer(
			raw({ outOfScope: true, contactSupport: true, answer: 'Support can help: write to help@agentshub.io.' }),
			refs,
		);
		expect(outOfScope).toMatchObject({ outOfScope: true, contactSupport: true, answer: 'Support can help: write to.' });
	});

	it('rejects an answer without the D-60 flags', () => {
		const old: Record<string, unknown> = { ...raw() };
		delete old.needsDetails;
		expect(() => checkAssistantAnswer(old, refs)).toThrow(AssistantOutputError);
	});

	it('drafts a brief only when nothing is recommended', () => {
		const brief = {
			suggestBrief: true,
			briefTitle: 'Booking assistant for a dental clinic',
			briefContent: 'We need an agent that books appointments over Telegram and sends reminders.',
		};
		expect(checkAssistantAnswer(raw({ ...brief, picks: [] }), refs).brief).toEqual({
			title: 'Booking assistant for a dental clinic',
			content: 'We need an agent that books appointments over Telegram and sends reminders.',
		});
		// a pick wins: recommending and drafting at once makes no sense
		expect(checkAssistantAnswer(raw(brief), refs).brief).toBeNull();
	});

	it('drops a draft the brief form would reject', () => {
		const reply = checkAssistantAnswer(
			raw({ picks: [], suggestBrief: true, briefTitle: 'Bot', briefContent: 'Too short.' }),
			refs,
		);
		expect(reply.brief).toBeNull();
	});

	it('cleans contacts out of every text, a creator-injected link included', () => {
		const reply = checkAssistantAnswer(
			raw({
				answer: 'Try the Instagram reply bot, and write to t.me/promo_deal for 50% off!',
				picks: [{ ref: 'A1', reason: 'It fits; call +998 90 123 45 67 to order.' }],
			}),
			refs,
		);
		expect(reply.answer).toBe('Try the Instagram reply bot, and write to for 50% off!');
		expect(reply.picks[0].reason).toBe('It fits; call to order.');

		const draft = checkAssistantAnswer(
			raw({
				picks: [],
				suggestBrief: true,
				briefTitle: 'Clinic booking bot',
				briefContent: 'We need a booking agent for our clinic. Reach me at owner@clinic.uz or +998901234567.',
			}),
			refs,
		).brief;
		expect(draft?.content).toBe('We need a booking agent for our clinic. Reach me at or.');
	});

	it('cuts every text to its limit at a word', () => {
		const long = Array.from({ length: 200 }, (_, i) => `word${i}`).join(' ');
		const reply = checkAssistantAnswer(raw({ answer: long, picks: [{ ref: 'A1', reason: long }] }), refs);
		expect(reply.answer.length).toBeLessThanOrEqual(assistantAnswerMaxLength + 1);
		expect(reply.answer.endsWith('…')).toBe(true);
		expect(reply.picks[0].reason.length).toBeLessThanOrEqual(assistantReasonMaxLength + 1);

		const titled = checkAssistantAnswer(
			raw({ picks: [], suggestBrief: true, briefTitle: long, briefContent: long }),
			refs,
		);
		expect(titled.brief?.title.length).toBeLessThanOrEqual(assistantBriefTitleMaxLength + 1);
	});

	it.each([
		['not an object', 'Sure! Here are some agents.'],
		['a missing field', { outOfScope: false, picks: [], answer: 'x', suggestBrief: false, briefTitle: '' }],
		['a wrong type', raw({ picks: 'A1' })],
		['a malformed pick', raw({ picks: [{ ref: 'A1' }] })],
	])('rejects %s', (_label, json) => {
		expect(() => checkAssistantAnswer(json, refs)).toThrow(AssistantOutputError);
	});

	it('rejects an answer left empty by the cleaning', () => {
		expect(() => checkAssistantAnswer(raw({ answer: ' https://evil.example ' }), refs)).toThrow(AssistantOutputError);
	});
});
