import { Schema } from 'mongoose';

/**
 * D-73: one question to the AI assistant and its answer, for the owner's daily file (the batch sends it to
 * Telegram). Kept `assistantLogTtlDays` (30) days: the TTL index on `expiresAt` drops it then. `day` is the
 * Tashkent calendar day the question was asked on; `address` is the client address as Express saw it.
 */
const AssistantLogSchema = new Schema(
	{
		day: { type: String, required: true },
		channel: { type: String, enum: ['TEXT', 'VOICE'], required: true },
		address: { type: String, required: true },
		memberId: { type: Schema.Types.ObjectId, default: null },
		memberNick: { type: String, default: null },
		locale: { type: String, default: null },
		question: { type: String, required: true },
		status: { type: String, required: true },
		answer: { type: String, default: '' },
		picks: { type: [String], default: [] },
		briefTitle: { type: String, default: null },
		expiresAt: { type: Date, required: true },
	},
	{ collection: 'assistantlogs', timestamps: { createdAt: true, updatedAt: false }, versionKey: false },
);

AssistantLogSchema.index({ day: 1, createdAt: 1 });
AssistantLogSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default AssistantLogSchema;
