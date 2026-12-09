import { Field, InputType } from '@nestjs/graphql';
import { IsEnum, IsNotEmpty, IsString, Matches, MaxLength } from 'class-validator';
import { VerificationChannel } from '../../enums/verification.enum';
import { Message } from '../../enums/common.enum';
import { memberEmailMaxLength, verificationCodeLength } from '../../config';

const codePattern = new RegExp(`^\\d{${verificationCodeLength}}$`);

/**
 * D-68: where to send a code. `target` is a phone number in E.164 for TELEGRAM, an email for EMAIL; the service checks
 * it against the channel (INVALID_PHONE / INVALID_EMAIL).
 */
@InputType()
export class VerificationCodeRequest {
	@IsEnum(VerificationChannel)
	@Field(() => VerificationChannel)
	channel!: VerificationChannel;

	@IsString()
	@IsNotEmpty()
	@MaxLength(memberEmailMaxLength, { message: Message.INVALID_EMAIL })
	@Field(() => String)
	target!: string;
}

/** D-68: the code the member received, for the same channel and target it was sent to. */
@InputType()
export class VerificationCodeCheck extends VerificationCodeRequest {
	@IsString()
	@Matches(codePattern, { message: Message.VERIFICATION_CODE_INVALID })
	@Field(() => String)
	verificationCode!: string;
}

/**
 * D-68 step 5: a logged-in member asks for a code to a new phone number (Telegram) or email. The current password is
 * required, so a stolen session alone can't move the account's recovery channel.
 */
@InputType()
export class ChannelChangeRequest extends VerificationCodeRequest {
	// only non-empty, like ChangePasswordInput: the current password may predate D-26
	@IsNotEmpty()
	@Field(() => String)
	currentPassword!: string;
}

/** D-68 step 5: the code sent to the new phone number or email; a right one makes it the member's verified channel. */
@InputType()
export class ChannelChangeCheck extends VerificationCodeCheck {}
