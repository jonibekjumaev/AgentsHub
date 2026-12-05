import { Field, InputType } from '@nestjs/graphql';
import {
	IsBoolean,
	IsEmail,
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
import { e164PhoneRegex, memberDescMaxLength, memberEmailMaxLength, telegramUsernameRegex } from '../../config';

@InputType()
export class MemberUpdate {
	@ValidateIf((o: MemberUpdate) => o.memberPhone !== undefined) // reject null: the field is required (B11)
	@IsString()
	@Matches(e164PhoneRegex, { message: Message.INVALID_PHONE }) // E.164 (D-25)
	@Field(() => String, { nullable: true })
	memberPhone?: string;

	@ValidateIf((o: MemberUpdate) => o.memberNick !== undefined) // reject null: the field is required
	@IsString()
	@Length(3, 12)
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

	// Returned only to logged-in members (D-07, D-23). Send null to remove the contact.
	@IsOptional()
	@IsEmail({}, { message: Message.INVALID_EMAIL })
	@MaxLength(memberEmailMaxLength, { message: Message.INVALID_EMAIL })
	@Field(() => String, { nullable: true })
	memberEmail?: string;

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

	@ValidateIf((o: MemberUpdateByAdmin) => o.memberPhone !== undefined) // reject null: the field is required (B11)
	@IsString()
	@Matches(e164PhoneRegex, { message: Message.INVALID_PHONE }) // E.164 (D-25)
	@Field(() => String, { nullable: true })
	memberPhone?: string;

	@ValidateIf((o: MemberUpdateByAdmin) => o.memberNick !== undefined) // reject null: the field is required
	@IsString()
	@Length(3, 12)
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

	// Returned only to logged-in members (D-07, D-23). Send null to remove the contact.
	@IsOptional()
	@IsEmail({}, { message: Message.INVALID_EMAIL })
	@MaxLength(memberEmailMaxLength, { message: Message.INVALID_EMAIL })
	@Field(() => String, { nullable: true })
	memberEmail?: string;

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
