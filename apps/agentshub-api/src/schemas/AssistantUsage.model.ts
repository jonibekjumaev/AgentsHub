import { Schema } from 'mongoose';

/**
 * D-54: how many questions a key used on one UTC day. `_id` is `<day>|<key>`, the key being `guest:<ip>`,
 * `member:<id>` or `site` (LLM calls of the whole site). Stored, not in memory: the limits stand for money, so they must
 * survive a restart and hold across API instances. A TTL index removes a day's documents once it is over.
 */
const AssistantUsageSchema = new Schema(
	{
		_id: { type: String, required: true },
		count: { type: Number, required: true, default: 0 },
		expiresAt: { type: Date, required: true },
	},
	{ collection: 'assistantusages', versionKey: false },
);

AssistantUsageSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default AssistantUsageSchema;
