import { Logger } from '@nestjs/common';
import { TelegramAlert } from './telegram-alert';

describe('TelegramAlert (D-73)', () => {
	const env = { ...process.env };
	const fetchMock = jest.fn();

	beforeEach(() => {
		fetchMock.mockReset();
		global.fetch = fetchMock;
		jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
	});
	afterEach(() => {
		process.env = { ...env };
		jest.restoreAllMocks();
	});

	const withBot = () => {
		process.env.ALERT_TELEGRAM_BOT_TOKEN = '123:secret';
		process.env.ALERT_TELEGRAM_CHAT_ID = '42';
		return new TelegramAlert();
	};

	it('is off and sends nothing without a token and a chat id', async () => {
		delete process.env.ALERT_TELEGRAM_BOT_TOKEN;
		process.env.ALERT_TELEGRAM_CHAT_ID = '42';
		const alert = new TelegramAlert();
		expect(alert.enabled).toBe(false);
		expect(await alert.sendText('hi')).toBe(false);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('sends a text message to the chat', async () => {
		fetchMock.mockResolvedValue(new Response('{"ok":true}', { status: 200 }));
		expect(await withBot().sendText('hello')).toBe(true);
		const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
		expect(url).toBe('https://api.telegram.org/bot123:secret/sendMessage');
		expect(JSON.parse(init.body as string)).toMatchObject({ chat_id: '42', text: 'hello' });
	});

	it('sends a file with a caption', async () => {
		fetchMock.mockResolvedValue(new Response('{"ok":true}', { status: 200 }));
		expect(await withBot().sendDocument('day.txt', 'content', 'caption')).toBe(true);
		const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
		expect(url).toBe('https://api.telegram.org/bot123:secret/sendDocument');
		const form = init.body as FormData;
		expect(form.get('chat_id')).toBe('42');
		expect(form.get('caption')).toBe('caption');
		expect((form.get('document') as File).name).toBe('day.txt');
	});

	it('never throws, and never logs the token', async () => {
		const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
		fetchMock.mockResolvedValueOnce(new Response('{"description":"chat not found"}', { status: 400 }));
		fetchMock.mockRejectedValueOnce(new Error('network down'));
		const alert = withBot();
		expect(await alert.sendText('a')).toBe(false);
		expect(await alert.sendText('b')).toBe(false);
		const logged = error.mock.calls.map((call) => String(call[0])).join(' ');
		expect(logged).toContain('chat not found');
		expect(logged).toContain('network down');
		expect(logged).not.toContain('secret');
	});
});
