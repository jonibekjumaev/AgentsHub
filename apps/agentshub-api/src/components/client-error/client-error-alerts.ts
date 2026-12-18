import { alertMaxPerHour, alertRepeatWindowMs, clientErrorMaxKeys } from '../../libs/config';
import type { ClientErrorReport } from './client-error';

/**
 * D-73: which client errors become a Telegram message. Each error is its own message; the same error (name,
 * message, page) again within the window is only counted, and the count rides on its next message, so one bug hit
 * by many visitors doesn't bury the others. At most `alertMaxPerHour` messages an hour.
 */
export class ClientErrorAlerts {
	private readonly seen = new Map<string, { sentAt: number; repeats: number }>();
	private hourStart = 0;
	private hourCount = 0;

	/** The message to send for this report, or null when it is a counted repeat (or the hour's messages are used). */
	public messageFor(report: ClientErrorReport, now: number = Date.now()): string | null {
		const key = `${report.name}|${report.message}|${report.path}`;
		const state = this.seen.get(key);
		if (state && now - state.sentAt < alertRepeatWindowMs) {
			state.repeats++;
			return null;
		}
		if (now - this.hourStart >= 60 * 60 * 1000) {
			this.hourStart = now;
			this.hourCount = 0;
		}
		if (this.hourCount >= alertMaxPerHour) return null;
		this.hourCount++;

		const repeats = state?.repeats ?? 0;
		this.seen.delete(key);
		this.seen.set(key, { sentAt: now, repeats: 0 });
		while (this.seen.size > clientErrorMaxKeys) this.seen.delete(this.seen.keys().next().value as string);
		return formatClientError(report, repeats);
	}
}

const SOURCE: Record<ClientErrorReport['source'], string> = {
	boundary: 'sahifa chizilayotganda',
	window: 'sahifa ishlayotganda',
	rejection: 'kutilmagan promise',
};

/** Plain text (no Markdown: the error text would need escaping), in the owner's language. */
export const formatClientError = (report: ClientErrorReport, repeats: number): string =>
	[
		'🔴 AiHubs: saytda xato',
		`${report.name}: ${report.message}`,
		`Sahifa: ${report.path || '-'}`,
		`Qayerda: ${SOURCE[report.source]}`,
		`Tarjima qilingan: ${report.translated ? 'ha' : "yo'q"}${report.reloaded ? ' · qayta yuklangan' : ''}`,
		`Brauzer: ${report.userAgent || '-'}`,
		repeats ? `Oldingi xabardan keyin yana ${repeats} marta takrorlangan` : '',
		'Batafsil: /opt/aihubs/data/logs/client-errors.log',
	]
		.filter(Boolean)
		.join('\n');
