import {
	assistantHistoryAnswerMaxLength,
	assistantHistoryMaxTurns,
	assistantQuestionMaxLength,
} from '../../libs/config';
import { AssistantHistoryTurn } from '../../libs/dto/assistant/assistant-history.input';
import { AssistantInput } from '../../libs/dto/assistant/assistant.input';
import { invalidFields } from '../../../test/utils/validate-dto';
import { assistantSearchText, conversationOf, historyKey } from './assistant-history';

const turn = (question: string, answer = '') => ({ question, answer });

describe('conversationOf (D-71)', () => {
	it('keeps the last turns only, trimmed and cut, and drops turns without a question', () => {
		const many = Array.from({ length: assistantHistoryMaxTurns + 2 }, (_, i) => turn(` q${i} `, ` a${i} `));
		const kept = conversationOf({ history: many });
		expect(kept).toHaveLength(assistantHistoryMaxTurns);
		expect(kept[0]).toEqual(turn('q2', 'a2'));
		expect(kept.at(-1)).toEqual(turn(`q${assistantHistoryMaxTurns + 1}`, `a${assistantHistoryMaxTurns + 1}`));

		const long = conversationOf({ history: [turn('x'.repeat(900), 'y'.repeat(900)), turn('   ', 'lost')] });
		expect(long).toEqual([turn('x'.repeat(assistantQuestionMaxLength), 'y'.repeat(assistantHistoryAnswerMaxLength))]);
	});

	it('reads an old client: the previous question becomes a turn without an answer; history wins over it', () => {
		expect(conversationOf({ previousQuestion: ' Instagram bot ' })).toEqual([turn('Instagram bot')]);
		expect(conversationOf({ previousQuestion: '  ' })).toEqual([]);
		expect(conversationOf({})).toEqual([]);
		expect(conversationOf({ previousQuestion: 'old', history: [turn('new', 'a')] })).toEqual([turn('new', 'a')]);
		expect(conversationOf({ previousQuestion: 'old', history: [] })).toEqual([turn('old')]);
	});
});

describe('assistantSearchText (D-71)', () => {
	it('searches the last two questions with this one, never the answers', () => {
		const history = [turn('first need', 'x'), turn('second', 'Which channel?'), turn('third', 'Nothing found')];
		expect(assistantSearchText('aytdimku', history)).toBe('second\nthird\naytdimku');
		expect(assistantSearchText('bot', [])).toBe('bot');
	});
});

describe('historyKey (D-71)', () => {
	it('is empty without history and the same for the same words in another case or spacing', () => {
		expect(historyKey([])).toBe('');
		expect(historyKey([turn('Instagram  BOT', 'Which Channel?')])).toBe(
			historyKey([turn('instagram bot', 'which channel?')]),
		);
		expect(historyKey([turn('a', 'b')])).not.toBe(historyKey([turn('a', 'c')]));
		expect(historyKey([turn('a', 'b')])).toHaveLength(32);
	});
});

describe('AssistantInput.history (D-71)', () => {
	it(`takes at most ${assistantHistoryMaxTurns} turns, each within its limits`, async () => {
		const ok = { question: 'bot', history: Array.from({ length: assistantHistoryMaxTurns }, () => turn('q', 'a')) };
		expect(await invalidFields(AssistantInput, ok)).toEqual([]);
		expect(await invalidFields(AssistantInput, { ...ok, history: [...ok.history, turn('q', 'a')] })).toEqual([
			'history',
		]);
		expect(
			await invalidFields(AssistantInput, {
				question: 'bot',
				history: [turn('q', 'a'.repeat(assistantHistoryAnswerMaxLength + 1))],
			}),
		).toEqual(['history.0.answer']);
		expect(await invalidFields(AssistantInput, { question: 'bot', history: [{ question: 'q' }] })).toEqual([
			'history.0.answer',
		]);
		expect(await invalidFields(AssistantHistoryTurn, turn('q'.repeat(assistantQuestionMaxLength + 1), ''))).toEqual([
			'question',
		]);
	});
});
