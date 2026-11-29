import { createHmac, timingSafeEqual } from 'crypto';

/** What a speech link may say: only texts the server wrote, so the endpoint cannot be used to voice anything else. */
export type SpeechPayload = { text: string; language: string | null; expiresAt: number };

const sign = (body: string, secret: string): string =>
	createHmac('sha256', `${secret}:assistant-speech`).update(body).digest('base64url');

/**
 * D-56: a stateless, signed speech link token: base64url(JSON payload) + "." + HMAC-SHA256. The secret is the API's
 * SECRET_TOKEN with its own purpose suffix, so a token here can never pass as anything else (and the reverse).
 */
export const signSpeechToken = (payload: SpeechPayload, secret: string): string => {
	const body = Buffer.from(JSON.stringify({ t: payload.text, l: payload.language, e: payload.expiresAt })).toString(
		'base64url',
	);
	return `${body}.${sign(body, secret)}`;
};

/** The payload of a valid, unexpired token; null for anything else (forged, cut, expired, malformed). */
export const readSpeechToken = (token: string, secret: string, now: number = Date.now()): SpeechPayload | null => {
	const [body, signature, extra] = token.split('.');
	if (!body || !signature || extra !== undefined) return null;
	const expected = Buffer.from(sign(body, secret));
	const given = Buffer.from(signature);
	if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
	try {
		const raw = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as {
			t?: unknown;
			l?: unknown;
			e?: unknown;
		};
		if (typeof raw.t !== 'string' || !raw.t || typeof raw.e !== 'number') return null;
		if (raw.e <= now) return null;
		return { text: raw.t, language: typeof raw.l === 'string' ? raw.l : null, expiresAt: raw.e };
	} catch {
		return null;
	}
};
