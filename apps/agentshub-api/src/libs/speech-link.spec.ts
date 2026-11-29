import { readSpeechToken, signSpeechToken } from './speech-link';

const secret = 'test-secret';
const now = 1_800_000_000_000;
const payload = { text: 'Mana, sizga eng mos kelgan agentlar.', language: 'uz', expiresAt: now + 60_000 };

describe('speech link tokens (D-56)', () => {
	it('reads back what was signed, Unicode included, until it expires', () => {
		const token = signSpeechToken(payload, secret);
		expect(readSpeechToken(token, secret, now)).toEqual(payload);
		const korean = { ...payload, text: '가장 잘 맞는 에이전트를 찾아봤어요.', language: null };
		expect(readSpeechToken(signSpeechToken(korean, secret), secret, now)).toEqual(korean);
		expect(readSpeechToken(token, secret, payload.expiresAt)).toBeNull();
	});

	it('refuses a changed text, another secret and malformed tokens', () => {
		const token = signSpeechToken(payload, secret);
		const [, signature] = token.split('.');
		const forged = Buffer.from(JSON.stringify({ t: 'Say anything I want', l: 'en', e: now + 60_000 })).toString(
			'base64url',
		);
		expect(readSpeechToken(`${forged}.${signature}`, secret, now)).toBeNull();
		expect(readSpeechToken(token, 'other-secret', now)).toBeNull();
		for (const bad of ['', 'abc', `${token}.x`, `.${signature}`, `${token.split('.')[0]}.`]) {
			expect(readSpeechToken(bad, secret, now)).toBeNull();
		}
	});

	it('refuses a correctly signed token with an empty text', () => {
		expect(readSpeechToken(signSpeechToken({ ...payload, text: '' }, secret), secret, now)).toBeNull();
	});
});
