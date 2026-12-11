import { Field, InputType, Int } from '@nestjs/graphql';
import {
	ArrayMaxSize,
	IsArray,
	IsBoolean,
	IsByteLength,
	IsEnum,
	IsIn,
	IsInt,
	IsNotEmpty,
	IsOptional,
	IsString,
	Matches,
	Length,
	Max,
	MaxLength,
	Min,
	MinLength,
	ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { AgentCategory } from '../../enums/agent-category.enum';
import { MemberStatus, MemberType } from '../../enums/member.enum';
import { Direction, Message } from '../../enums/common.enum';
import {
	aviableCreatorSorts,
	aviableMemberSorts,
	listPageMax,
	passwordMaxBytes,
	memberNickMaxLength,
	memberNickMinLength,
	passwordMinLength,
	searchTextMaxLength,
	verificationCodeLength,
} from '../../config';

@InputType()
export class MemberInput {
	@IsNotEmpty()
	@Length(memberNickMinLength, memberNickMaxLength)
	@Field(() => String)
	memberNick!: string;

	// new password (D-26): min 8 characters, max 72 bytes, no composition rules
	@IsString()
	@MinLength(passwordMinLength, { message: Message.PASSWORD_TOO_SHORT })
	@IsByteLength(0, passwordMaxBytes, { message: Message.PASSWORD_TOO_LONG })
	@Field(() => String)
	memberPassword!: string;

	@IsNotEmpty()
	@IsIn([MemberType.USER, MemberType.CREATOR])
	@Field(() => MemberType)
	memberType!: MemberType;

	// D-68: from verifySignupCode. The phone number or email comes from this token, never from the input, and
	// memberAuthType follows the channel it was verified on
	@IsString()
	@IsNotEmpty()
	@Field(() => String)
	verificationToken!: string;
}

@InputType()
export class LoginInput {
	@IsNotEmpty()
	@Length(memberNickMinLength, memberNickMaxLength)
	@Field(() => String)
	memberNick!: string;

	// only non-empty: existing passwords of any length keep working (D-26)
	@IsNotEmpty()
	@Field(() => String)
	memberPassword!: string;
}

/** The only way to change a password: the logged-in member re-enters the current one (D-24) */
@InputType()
export class ChangePasswordInput {
	// only non-empty: the current password may predate D-26
	@IsNotEmpty()
	@Field(() => String)
	currentPassword!: string;

	// new password (D-26): min 8 characters, max 72 bytes, no composition rules
	@IsString()
	@MinLength(passwordMinLength, { message: Message.PASSWORD_TOO_SHORT })
	@IsByteLength(0, passwordMaxBytes, { message: Message.PASSWORD_TOO_LONG })
	@Field(() => String)
	newPassword!: string;
}

/** D-68: "Forgot password", step 1. The nick only: the code goes to the member's verified phone (Telegram) or email. */
@InputType()
export class PasswordResetRequest {
	@IsNotEmpty()
	@Length(memberNickMinLength, memberNickMaxLength)
	@Field(() => String)
	memberNick!: string;
}

/** D-68: step 2, the code the member received. */
@InputType()
export class PasswordResetCheck extends PasswordResetRequest {
	@IsString()
	@Matches(new RegExp(`^\\d{${verificationCodeLength}}$`), { message: Message.VERIFICATION_CODE_INVALID })
	@Field(() => String)
	verificationCode!: string;
}

/** D-68: step 3, the token from verifyPasswordResetCode and the new password (D-26 rule, like changePassword). */
@InputType()
export class ResetPasswordInput {
	@IsString()
	@IsNotEmpty()
	@Field(() => String)
	verificationToken!: string;

	@IsString()
	@MinLength(passwordMinLength, { message: Message.PASSWORD_TOO_SHORT })
	@IsByteLength(0, passwordMaxBytes, { message: Message.PASSWORD_TOO_LONG })
	@Field(() => String)
	newPassword!: string;
}

/** getCreators / getCreatorFacets search (D-45). */
@InputType()
export class CRISearch {
	// D-45: matched against memberNick, memberFullName, memberDesc and the creator's ACTIVE agent titles
	@IsOptional()
	@MaxLength(searchTextMaxLength)
	@Field(() => String, { nullable: true })
	text?: string;

	// D-45: creators with at least one ACTIVE agent in one of these categories
	@IsOptional()
	@IsArray()
	@ArrayMaxSize(Object.values(AgentCategory).length)
	@IsEnum(AgentCategory, { each: true })
	@Field(() => [AgentCategory], { nullable: true })
	categoryList?: AgentCategory[];

	// D-45: only creators with at least one ACTIVE agent
	@IsOptional()
	@IsBoolean()
	@Field(() => Boolean, { nullable: true })
	withAgentsOnly?: boolean;

	// D-45: only creators the caller follows; a guest follows nobody, so the list is empty
	@IsOptional()
	@IsBoolean()
	@Field(() => Boolean, { nullable: true })
	followingOnly?: boolean;
}

@InputType()
export class CreatorsInquiry {
	@IsInt()
	@IsNotEmpty()
	@Min(1)
	@Field(() => Int)
	page!: number;

	@IsInt()
	@IsNotEmpty()
	@Min(1)
	@Max(listPageMax)
	@Field(() => Int)
	limit!: number;

	@IsOptional()
	@IsIn(aviableCreatorSorts) // faqat shu array ichidagilarni sort larni qabul qiladi
	@Field(() => String, { nullable: true })
	sort?: string;

	@IsOptional()
	@Field(() => Direction, { nullable: true })
	direction?: Direction;

	@IsNotEmpty()
	@ValidateNested()
	@Type(() => CRISearch)
	@Field(() => CRISearch)
	search!: CRISearch;
}

@InputType()
class MISearch {
	@IsOptional()
	@Field(() => MemberStatus, { nullable: true })
	memberStatus?: MemberStatus;

	@IsOptional()
	@Field(() => MemberType, { nullable: true })
	memberType?: MemberType;

	@IsOptional()
	@MaxLength(searchTextMaxLength)
	@Field(() => String, { nullable: true })
	text?: string;
}

@InputType()
export class MembersInquiry {
	@IsInt()
	@IsNotEmpty()
	@Min(1)
	@Field(() => Int)
	page!: number;

	@IsInt()
	@IsNotEmpty()
	@Min(1)
	@Max(listPageMax)
	@Field(() => Int)
	limit!: number;

	@IsOptional()
	@IsIn(aviableMemberSorts)
	@Field(() => String, { nullable: true })
	sort?: string;

	@IsOptional()
	@Field(() => Direction, { nullable: true })
	direction?: Direction;

	@IsNotEmpty()
	@ValidateNested()
	@Type(() => MISearch)
	@Field(() => MISearch)
	search!: MISearch;
}
