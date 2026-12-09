import { Schema } from 'mongoose';
import { VerificationChannel, VerificationPurpose } from '../libs/enums/verification.enum';

/**
 * D-68: the one live code for a channel, an address (`target`: an E.164 phone number or a lower-cased email) and a
 * purpose. A new request replaces the old code. Only an HMAC of the code is stored, never the code itself.
 * MongoDB deletes a document once `expiresAt` has passed (TTL index; it runs about once a minute, so the service also
 * checks `expiresAt` itself).
 */
const VerificationCodeSchema = new Schema(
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

		codeHash: {
			type: String,
			required: true,
		},

		// wrong codes so far (D-68: the code is thrown away after verificationMaxAttempts)
		attempts: {
			type: Number,
			default: 0,
		},

		expiresAt: {
			type: Date,
			required: true,
		},
	},
	{ timestamps: true, collection: 'verificationCodes' },
);

VerificationCodeSchema.index({ channel: 1, target: 1, purpose: 1 }, { unique: true });
VerificationCodeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default VerificationCodeSchema;
