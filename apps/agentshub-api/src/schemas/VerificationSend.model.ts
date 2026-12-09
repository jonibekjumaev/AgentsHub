import { Schema } from 'mongoose';
import { VerificationChannel, VerificationPurpose } from '../libs/enums/verification.enum';

/**
 * D-68: one document per code the site tried to send, kept for a day. The sending limits count these: per target, per
 * client address and, for paid Telegram codes, for the whole site. Stored in MongoDB rather than in memory so the
 * limits hold across restarts and API instances.
 */
const VerificationSendSchema = new Schema(
	{
		channel: {
			type: String,
			enum: VerificationChannel,
			required: true,
		},

		target: {
			type: String,
			required: true,
		},

		purpose: {
			type: String,
			enum: VerificationPurpose,
			required: true,
		},

		// the client address as Express sees it (TRUST_PROXY behind a proxy, D-51)
		address: {
			type: String,
			required: true,
		},
	},
	{ timestamps: { createdAt: true, updatedAt: false }, collection: 'verificationSends' },
);

VerificationSendSchema.index({ target: 1, createdAt: -1 });
VerificationSendSchema.index({ address: 1, createdAt: -1 });
VerificationSendSchema.index({ channel: 1, createdAt: -1 });
VerificationSendSchema.index({ createdAt: 1 }, { expireAfterSeconds: 24 * 60 * 60 });

export default VerificationSendSchema;
