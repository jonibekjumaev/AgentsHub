import { alertMaxPerHour, alertRepeatWindowMs } from '../../libs/config';
import type { ClientErrorReport } from './client-error';
import { ClientErrorAlerts, formatClientError } from './client-error-alerts';

const report = (over: Partial<ClientErrorReport> = {}): ClientErrorReport => ({
	source: 'boundary',
	name: 'NotFoundError',
	message: "Failed to execute 'removeChild' on 'Node'",
	stack: '',
	path: '/uz/agents',
	translated: true,
	reloaded: false,
	buildId: 'b1',
	userAgent: 'Mozilla/5.0 Telegram-Android',
	...over,
});

describe('ClientErrorAlerts (D-73)', () => {
	const T0 = 50_000_000;

	it('sends each different error on its own', () => {
		const alerts = new ClientErrorAlerts();
		expect(alerts.messageFor(report(), T0)).toContain("NotFoundError: Failed to execute 'removeChild' on 'Node'");
		expect(alerts.messageFor(report({ path: '/uz/creators' }), T0)).toContain('Sahifa: /uz/creators');
		expect(alerts.messageFor(report({ name: 'TypeError', message: 'x is undefined' }), T0)).toContain('TypeError');
	});

	it('counts the same error within the window and puts the count on its next message', () => {
		const alerts = new ClientErrorAlerts();
		expect(alerts.messageFor(report(), T0)).not.toBeNull();
		expect(alerts.messageFor(report(), T0 + 1)).toBeNull();
		expect(alerts.messageFor(report(), T0 + 2)).toBeNull();
		const next = alerts.messageFor(report(), T0 + alertRepeatWindowMs);
		expect(next).toContain('yana 2 marta');
		expect(alerts.messageFor(report(), T0 + alertRepeatWindowMs + 1)).toBeNull();
	});

	it('sends at most the hourly number of messages', () => {
		const alerts = new ClientErrorAlerts();
		for (let i = 0; i < alertMaxPerHour; i++)
			expect(alerts.messageFor(report({ message: `e${i}` }), T0)).not.toBeNull();
		expect(alerts.messageFor(report({ message: 'one more' }), T0 + 1)).toBeNull();
		expect(alerts.messageFor(report({ message: 'next hour' }), T0 + 60 * 60 * 1000)).not.toBeNull();
	});

	it('writes the page, where it broke, translation and the browser', () => {
		expect(formatClientError(report(), 0)).toBe(
			[
				'🔴 AiHubs: saytda xato',
				"NotFoundError: Failed to execute 'removeChild' on 'Node'",
				'Sahifa: /uz/agents',
				'Qayerda: sahifa chizilayotganda',
				'Tarjima qilingan: ha',
				'Brauzer: Mozilla/5.0 Telegram-Android',
				'Batafsil: /opt/aihubs/data/logs/client-errors.log',
			].join('\n'),
		);
	});
});
