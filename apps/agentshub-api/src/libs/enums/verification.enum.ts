import { registerEnumType } from '@nestjs/graphql';

/** D-68: where a member receives a verification code. The member picks one at signup. */
export enum VerificationChannel {
	TELEGRAM = 'TELEGRAM', // the code arrives in the Telegram app of the phone number (Telegram Gateway)
	EMAIL = 'EMAIL',
}
registerEnumType(VerificationChannel, {
	name: 'VerificationChannel',
});

/**
 * D-68: what a code is for. A code (and the token it turns into) works for its own purpose only, so a signup code can
 * never reset a password. Not a GraphQL type: each purpose has its own mutations.
 */
export enum VerificationPurpose {
	SIGNUP = 'SIGNUP',
	RESET_PASSWORD = 'RESET_PASSWORD',
	CHANGE_CHANNEL = 'CHANGE_CHANNEL',
}
