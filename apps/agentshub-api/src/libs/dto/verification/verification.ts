import { Field, Int, ObjectType } from '@nestjs/graphql';
import { VerificationChannel } from '../../enums/verification.enum';

/** D-68: a code is on its way. The client shows where (masked) and counts down to "Send again". */
@ObjectType()
export class VerificationCodeSent {
	@Field(() => VerificationChannel)
	channel!: VerificationChannel;

	// "+99890***12", "j***@gmail.com"
	@Field(() => String)
	maskedTarget!: string;

	@Field(() => Int)
	resendAfterSec!: number;

	@Field(() => Int)
	expiresInSec!: number;
}

/** D-68: the code was right. The next step (signup) sends this token instead of the phone number or email. */
@ObjectType()
export class VerificationPassed {
	@Field(() => String)
	verificationToken!: string;

	@Field(() => Int)
	expiresInSec!: number;
}

/**
 * D-68: "Forgot password", step 1. The same answer whether or not the nick exists or has a verified phone / email
 * (like login, D-27): the client says a code was sent if the account can receive one, and starts the countdown.
 */
@ObjectType()
export class PasswordResetRequested {
	@Field(() => Int)
	resendAfterSec!: number;

	@Field(() => Int)
	expiresInSec!: number;
}
