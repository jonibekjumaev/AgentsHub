import { AssistantLocale } from '../../libs/enums/assistant.enum';
import { AssistantCache } from './assistant-cache';
import type { AssistantReply } from './assistant-output';
import { ASSISTANT_PROMPT_VERSION } from './assistant-prompt';

const reply = (answer: string): AssistantReply => ({
	outOfScope: false,
	needsDetails: false,
	contactSupport: false,
	answer,
	picks: [],
	brief: null,
});

describe('AssistantCache (D-54, R5)', () => {
	it('keys by prompt version, site language, viewer, the normalized question and the previous one', () => {
		expect(AssistantCache.key('  Telegram   BOT ', AssistantLocale.UZ)).toBe(
			`${ASSISTANT_PROMPT_VERSION}|uz|guest|telegram bot|`,
		);
		expect(AssistantCache.key('telegram bot', AssistantLocale.EN)).not.toBe(
			AssistantCache.key('telegram bot', AssistantLocale.UZ),
		);
		// a buyer and a creator asking the same thing get answers written for them (D-60)
		expect(AssistantCache.key('bot', AssistantLocale.EN, undefined, 'buyer')).not.toBe(
			AssistantCache.key('bot', AssistantLocale.EN, undefined, 'creator'),
		);
		// the same follow-up after another question is another question
		expect(AssistantCache.key('a cheaper one?', AssistantLocale.EN, 'Instagram bot')).not.toBe(
			AssistantCache.key('a cheaper one?', AssistantLocale.EN, 'Booking bot'),
		);
		expect(AssistantCache.key('bot', AssistantLocale.EN, '  ')).toBe(AssistantCache.key('bot', AssistantLocale.EN));
	});

	it('answers until the entry expires', () => {
		const cache = new AssistantCache(1_000, 10);
		cache.set('k', reply('a'), 0);
		expect(cache.get('k', 999)).toEqual(reply('a'));
		expect(cache.get('k', 1_000)).toBeNull();
		expect(cache.get('missing', 0)).toBeNull();
	});

	it('drops the least recently used entry past its size', () => {
		const cache = new AssistantCache(60_000, 2);
		cache.set('a', reply('a'), 0);
		cache.set('b', reply('b'), 0);
		cache.get('a', 1); // a is now the most recent
		cache.set('c', reply('c'), 2);
		expect(cache.get('b', 3)).toBeNull();
		expect(cache.get('a', 3)).not.toBeNull();
		expect(cache.get('c', 3)).not.toBeNull();
	});
});
