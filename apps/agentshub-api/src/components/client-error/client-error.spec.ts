import { Logger } from '@nestjs/common';
import {
	clientErrorLimit,
	clientErrorMessageMax,
	clientErrorSiteLimitPerHour,
	clientErrorStackMax,
	clientErrorWindowMs,
} from '../../libs/config';
import { ClientErrorThrottle, sanitizeClientError } from './client-error';
import type { TelegramAlert } from '../../libs/telegram-alert';
import { ClientErrorFile } from './client-error-file';
import { ClientErrorController } from './client-error.controller';

describe('sanitizeClientError (D-72)', () => {
	it('keeps the known fields, cut to their limits, and the path without query or hash', () => {
		const report = sanitizeClientError(
			{
				source: 'boundary',
				name: 'NotFoundError',
				message: 'x'.repeat(clientErrorMessageMax + 50),
				stack: 's'.repeat(clientErrorStackMax + 50),
				path: 'https://aihubs.uz/uz/reset?code=123456#top',
				translated: true,
				reloaded: false,
				buildId: 'abc',
				memberId: 'should-not-pass',
				token: 'secret',
			},
			'Mozilla/5.0 Telegram',
		);
		expect(report).toEqual({
			source: 'boundary',
			name: 'NotFoundError',
			message: 'x'.repeat(clientErrorMessageMax),
			stack: 's'.repeat(clientErrorStackMax),
			path: '/uz/reset',
			translated: true,
			reloaded: false,
			buildId: 'abc',
			userAgent: 'Mozilla/5.0 Telegram',
		});
	});

	it('is no report without a message, or for a body that is not an object', () => {
		expect(sanitizeClientError({ message: '   ' }, 'ua')).toBeNull();
		expect(sanitizeClientError('boom', 'ua')).toBeNull();
		expect(sanitizeClientError(null, 'ua')).toBeNull();
	});

	it('defaults an unknown source and name, takes only true for the flags and drops a path that is not a path', () => {
		expect(
			sanitizeClientError({ message: 'm', source: 'evil', translated: 'yes', path: 'javascript:alert(1)' }, undefined),
		).toMatchObject({ source: 'window', name: 'Error', translated: false, reloaded: false, path: '', userAgent: '' });
	});
});

describe('ClientErrorThrottle (D-72)', () => {
	const T0 = 10_000_000;

	it('lets an address report up to the limit in the window, then again once the oldest report leaves it', () => {
		const throttle = new ClientErrorThrottle();
		for (let i = 0; i < clientErrorLimit; i++) expect(throttle.allow('ip', T0 + i)).toBe(true);
		expect(throttle.allow('ip', T0 + clientErrorLimit)).toBe(false);
		expect(throttle.allow('other', T0 + clientErrorLimit)).toBe(true);
		expect(throttle.allow('ip', T0 + clientErrorWindowMs)).toBe(true);
	});

	it('caps the whole site per hour', () => {
		const throttle = new ClientErrorThrottle();
		for (let i = 0; i < clientErrorSiteLimitPerHour; i++) throttle.allow(`ip${i}`, T0);
		expect(throttle.allow('new', T0 + 1)).toBe(false);
		expect(throttle.allow('new', T0 + 60 * 60 * 1000)).toBe(true);
	});
});

const telegramOff = { enabled: false, sendText: jest.fn() } as unknown as TelegramAlert;

describe('ClientErrorController (D-72)', () => {
	afterEach(() => jest.restoreAllMocks());

	it('logs one JSON line under CLIENT_ERROR, without the address', () => {
		const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
		new ClientErrorController(telegramOff).report({ message: 'boom', source: 'window' }, 'ua', {
			ip: '1.2.3.4',
		} as never);
		expect(warn).toHaveBeenCalledTimes(1);
		const line = warn.mock.calls[0][0] as string;
		expect(JSON.parse(line)).toMatchObject({ message: 'boom', source: 'window', userAgent: 'ua' });
		expect(line).not.toContain('1.2.3.4');
	});

	it('also writes the report, with its time, to CLIENT_ERROR_LOG_FILE when it is set', () => {
		jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
		const append = jest.spyOn(ClientErrorFile.prototype, 'append').mockResolvedValue(undefined);
		process.env.CLIENT_ERROR_LOG_FILE = '/tmp/client-errors.log';
		try {
			new ClientErrorController(telegramOff).report({ message: 'boom' }, 'ua', { ip: 'ip' } as never);
		} finally {
			delete process.env.CLIENT_ERROR_LOG_FILE;
		}
		expect(append).toHaveBeenCalledTimes(1);
		const line = JSON.parse(append.mock.calls[0][0]) as { time: string };
		expect(line).toMatchObject({ message: 'boom', userAgent: 'ua' });
		expect(new Date(line.time).toString()).not.toBe('Invalid Date');

		append.mockClear();
		new ClientErrorController(telegramOff).report({ message: 'boom' }, 'ua', { ip: 'ip' } as never);
		expect(append).not.toHaveBeenCalled();
	});

	it('logs nothing for an empty body or past the limit', () => {
		const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
		const controller = new ClientErrorController(telegramOff);
		controller.report({}, 'ua', { ip: 'ip' } as never);
		for (let i = 0; i < clientErrorLimit + 5; i++) controller.report({ message: 'm' }, 'ua', { ip: 'ip' } as never);
		expect(warn).toHaveBeenCalledTimes(clientErrorLimit);
	});
});
