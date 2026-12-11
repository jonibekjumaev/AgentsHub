import { Field, InputType } from '@nestjs/graphql';
import {
	IsBoolean,
	IsEnum,
	IsMongoId,
	IsNotEmpty,
	IsOptional,
	IsString,
	Length,
	Matches,
	MaxLength,
	ValidateIf,
} from 'class-validator';
import { MemberStatus } from '../../enums/member.enum';
import { Message } from '../../enums/common.enum';
import type { ObjectId } from '../../types/common';
import { memberDescMaxLength, memberNickMaxLength, memberNickMinLength, telegramUsernameRegex } from '../../config';

/**
 * The phone number and email are not here (D-68): they are verified identities now, changed only through a code sent
 * to the new one (VerificationModule). memberPhone / memberEmail in an update → GRAPHQL_VALIDATION_FAILED.
 */
@InputType()
export class MemberUpdate {
	@ValidateIf((o: MemberUpdate) => o.memberNick !== undefined) // reject null: the field is required
	@IsString()
	@Length(memberNickMinLength, memberNickMaxLength)
	@Field(() => String, { nullable: true })
	memberNick?: string;

	@IsOptional()
	@Length(3, 100)
	@Field(() => String, { nullable: true })
	memberFullName?: string;

	@ValidateIf((o: MemberUpdate) => o.memberImage !== undefined) // reject null; send '' to remove the image (D-15)
	@IsString()
	@Field(() => String, { nullable: true })
	memberImage?: string;

	@IsOptional()
	@Matches(telegramUsernameRegex, { message: Message.INVALID_TELEGRAM })
	@Field(() => String, { nullable: true })
	memberTelegram?: string;

	@IsOptional()
	@MaxLength(memberDescMaxLength) // D-35; null still clears it
	@Field(() => String, { nullable: true })
	memberDesc?: string;

	// D-42 private browsing. Reject null: the setting is a plain on/off
	@ValidateIf((o: MemberUpdate) => o.memberBrowsePrivately !== undefined)
	@IsBoolean()
	@Field(() => Boolean, { nullable: true })
	memberBrowsePrivately?: boolean;

	deletedAt?: Date;
}

/** Admins can't set a phone number or email either (D-68): an unverified one could take over the account. */
@InputType()
export class MemberUpdateByAdmin {
	@IsNotEmpty()
	@IsMongoId()
	@Field(() => String)
	_id!: ObjectId;

	@ValidateIf((o: MemberUpdateByAdmin) => o.memberStatus !== undefined) // reject null: a member always has a status
	@IsEnum(MemberStatus)
	@Field(() => MemberStatus, { nullable: true })
	memberStatus?: MemberStatus;

	@ValidateIf((o: MemberUpdateByAdmin) => o.memberNick !== undefined) // reject null: the field is required
	@IsString()
	@Length(memberNickMinLength, memberNickMaxLength)
	@Field(() => String, { nullable: true })
	memberNick?: string;

	@IsOptional()
	@Length(3, 100)
	@Field(() => String, { nullable: true })
	memberFullName?: string;

	@ValidateIf((o: MemberUpdateByAdmin) => o.memberImage !== undefined) // reject null; send '' to remove the image (D-15)
	@IsString()
	@Field(() => String, { nullable: true })
	memberImage?: string;

	@IsOptional()
	@Matches(telegramUsernameRegex, { message: Message.INVALID_TELEGRAM })
	@Field(() => String, { nullable: true })
	memberTelegram?: string;

	@IsOptional()
	@MaxLength(memberDescMaxLength) // D-35; null still clears it
	@Field(() => String, { nullable: true })
	memberDesc?: string;

	deletedAt?: Date;
}
