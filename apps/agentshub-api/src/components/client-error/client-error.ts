import {
	clientErrorFieldMax,
	clientErrorLimit,
	clientErrorMaxKeys,
	clientErrorMessageMax,
	clientErrorSiteLimitPerHour,
	clientErrorStackMax,
	clientErrorWindowMs,
} from '../../libs/config';

/** Where in the client the error was caught. */
export const CLIENT_ERROR_SOURCES = ['boundary', 'window', 'rejection'] as const;
export type ClientErrorSource = (typeof CLIENT_ERROR_SOURCES)[number];

/** D-72: one crash report from the site, as it is logged. Nothing in it names the member. */
export type ClientErrorReport = {
	source: ClientErrorSource;
	name: string;
	message: string;
	stack: string;
	/** The page path only: the query and hash may hold codes or tokens. */
	path: string;
	/** The page was machine-translated (the translator marks <html>), the known React crash (facebook/react#11538). */
	translated: boolean;
	/** Set when the client reloaded the page once for a missing chunk after a deploy. */
	reloaded: boolean;
	buildId: string;
	userAgent: string;
};

const text = (value: unknown, max: number): string => (typeof value === 'string' ? value.slice(0, max) : '');

/** The path of a URL or path, without query and hash; '' for anything else. */
const pathOf = (value: unknown): string => {
	const raw = text(value, 2000);
	const path = raw.replace(/^https?:\/\/[^/]+/i, '').split(/[?#]/)[0];
	return path.startsWith('/') ? path.slice(0, clientErrorFieldMax) : '';
};

/**
 * Reads a report from an untrusted body: known fields only, each cut to its limit, so the log line has a bounded
 * size and shape. A body without a message is no report (null).
 */
export const sanitizeClientError = (body: unknown, userAgent: unknown): ClientErrorReport | null => {
	if (!body || typeof body !== 'object') return null;
	const input = body as Record<string, unknown>;
	const message = text(input.message, clientErrorMessageMax).trim();
	if (!message) return null;
	const source = CLIENT_ERROR_SOURCES.includes(input.source as ClientErrorSource)
		? (input.source as ClientErrorSource)
		: 'window';
	return {
		source,
		name: text(input.name, 100) || 'Error',
		message,
		stack: text(input.stack, clientErrorStackMax),
		path: pathOf(input.path),
		translated: input.translated === true,
		reloaded: input.reloaded === true,
		buildId: text(input.buildId, 100),
		userAgent: text(userAgent, clientErrorFieldMax),
	};
};

/**
 * D-72: bounds how many reports are logged, per client address in a sliding window and for the whole site per
 * hour. In memory, per API instance, like the login throttle (D-51).
 */
export class ClientErrorThrottle {
	private readonly byAddress = new Map<string, number[]>();
	private hourStart = 0;
	private hourCount = 0;

	/** Counts the report and says whether it may be logged. */
	public allow(address: string, now: number = Date.now()): boolean {
		if (now - this.hourStart >= 60 * 60 * 1000) {
			this.hourStart = now;
			this.hourCount = 0;
		}
		if (this.hourCount >= clientErrorSiteLimitPerHour) return false;

		const recent = (this.byAddress.get(address) ?? []).filter((time) => now - time < clientErrorWindowMs);
		if (recent.length >= clientErrorLimit) {
			this.byAddress.set(address, recent);
			return false;
		}
		recent.push(now);
		// re-insert so Map order is "least recently reported first" for the size bound below
		this.byAddress.delete(address);
		this.byAddress.set(address, recent);
		while (this.byAddress.size > clientErrorMaxKeys) {
			this.byAddress.delete(this.byAddress.keys().next().value as string);
		}
		this.hourCount++;
		return true;
	}
}
