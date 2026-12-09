import { Args, Context, Mutation, Query, Resolver } from '@nestjs/graphql';
import { MemberService } from './member.service';
import { LoginThrottle } from './login-throttle';
import {
	ChangePasswordInput,
	CreatorsInquiry,
	CRISearch,
	LoginInput,
	MemberInput,
	MembersInquiry,
	PasswordResetCheck,
	PasswordResetRequest,
	ResetPasswordInput,
} from '../../libs/dto/member/member.input';
import {
	PasswordResetRequested,
	VerificationCodeSent,
	VerificationPassed,
} from '../../libs/dto/verification/verification';
import { ChannelChangeCheck, ChannelChangeRequest } from '../../libs/dto/verification/verification.input';
import { CreatorFacets, CreatorStats, Member, Members } from '../../libs/dto/member/member';
import {
	BadRequestException,
	HttpException,
	InternalServerErrorException,
	UnauthorizedException,
	UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { AuthGuard } from '../auth/guards/auth.guard';
import { AuthMember } from '../auth/decorators/authMember.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { MemberType } from '../../libs/enums/member.enum';
import { RolesGuard } from '../auth/guards/roles.guard';
import { MemberUpdate, MemberUpdateByAdmin } from '../../libs/dto/member/member.update';
import { validUploadTargets, shapeInToMongoObjectId } from '../../libs/config';
import { removeUploads, saveUpload } from '../../libs/upload';
import { ObjectIdPipe } from '../../libs/pipes/object-id.pipe';
import { WithoutGuard } from '../auth/guards/without.guard';
import type { ObjectId } from '../../libs/types/common';
import { GraphQLUpload } from 'graphql-upload';
import { Message } from '../../libs/enums/common.enum';
import type { FileUpload } from 'graphql-upload';
import { ProfileVisitors } from '../../libs/dto/view/view';
import { OrdinaryInquiry } from '../../libs/dto/common.input';

@Resolver()
export class MemberResolver {
	constructor(
		private readonly memberService: MemberService,
		private readonly loginThrottle: LoginThrottle,
	) {}

	@Mutation(() => Member)
	public async signup(@Args('input') input: MemberInput): Promise<Member> {
		console.log('Mutation: signup');
		return await this.memberService.signup(input);
	}

	@Mutation(() => Member)
	public async login(@Args('input') input: LoginInput, @Context('req') req?: Request): Promise<Member> {
		console.log('Mutation: login');
		// D-51: the client address as Express sees it (behind a proxy, set TRUST_PROXY so this is the real client)
		const address = req?.ip ?? 'unknown';
		this.loginThrottle.assertAllowed(address, input.memberNick);
		try {
			const member = await this.memberService.login(input);
			this.loginThrottle.recordSuccess(address, input.memberNick);
			return member;
		} catch (err) {
			// only a wrong nick or password counts; a blocked member knew the password (D-33)
			if (err instanceof UnauthorizedException) this.loginThrottle.recordFailure(address, input.memberNick);
			throw err;
		}
	}

	/** The logged-in member with their own contacts (D-33), so the client never has to decode the token */
	@UseGuards(AuthGuard)
	@Query(() => Member)
	public async getMe(@AuthMember('_id') memberId: ObjectId): Promise<Member> {
		console.log('Query: getMe');
		return await this.memberService.getMe(memberId);
	}

	@UseGuards(AuthGuard)
	@Mutation(() => Member)
	public async updateMember(
		@Args('input') input: MemberUpdate,
		@AuthMember('_id') memberId: ObjectId,
	): Promise<Member> {
		console.log('Mutation: updateMember');
		return await this.memberService.updateMember(memberId, input);
	}

	/** D-68: returns the member with a fresh accessToken; every other session has ended. */
	@UseGuards(AuthGuard)
	@Mutation(() => Member)
	public async changePassword(
		@Args('input') input: ChangePasswordInput,
		@AuthMember('_id') memberId: ObjectId,
	): Promise<Member> {
		console.log('Mutation: changePassword'); // never log the input: it holds passwords
		return await this.memberService.changePassword(memberId, input);
	}

	/**
	 * D-68 "Forgot password", for guests: 1) a code to the nick's verified phone (Telegram) or email, 2) the code → a
	 * token, 3) the token + a new password → logged in, every other session ended.
	 */
	@Mutation(() => PasswordResetRequested)
	public requestPasswordReset(
		@Args('input') input: PasswordResetRequest,
		@Context('req') req?: Request,
	): PasswordResetRequested {
		console.log('Mutation: requestPasswordReset');
		return this.memberService.requestPasswordReset(input.memberNick, req?.ip ?? 'unknown');
	}

	@Mutation(() => VerificationPassed)
	public async verifyPasswordResetCode(@Args('input') input: PasswordResetCheck): Promise<VerificationPassed> {
		console.log('Mutation: verifyPasswordResetCode'); // never log the input: it holds the code
		return await this.memberService.verifyPasswordResetCode(input.memberNick, input.verificationCode);
	}

	@Mutation(() => Member)
	public async resetPassword(@Args('input') input: ResetPasswordInput): Promise<Member> {
		console.log('Mutation: resetPassword'); // never log the input: it holds the token and the password
		return await this.memberService.resetPassword(input.verificationToken, input.newPassword);
	}

	/**
	 * D-68 step 5: change (or add) the verified phone number (Telegram) or email. 1) current password + the new one → a
	 * code to it, 2) the code → the member with the new channel; sessions go on.
	 */
	@UseGuards(AuthGuard)
	@Mutation(() => VerificationCodeSent)
	public async requestChannelChangeCode(
		@Args('input') input: ChannelChangeRequest,
		@AuthMember('_id') memberId: ObjectId,
		@Context('req') req?: Request,
	): Promise<VerificationCodeSent> {
		console.log('Mutation: requestChannelChangeCode'); // never log the input: it holds the password
		return await this.memberService.requestChannelChange(memberId, input, req?.ip ?? 'unknown');
	}

	@UseGuards(AuthGuard)
	@Mutation(() => Member)
	public async changeVerifiedChannel(
		@Args('input') input: ChannelChangeCheck,
		@AuthMember('_id') memberId: ObjectId,
	): Promise<Member> {
		console.log('Mutation: changeVerifiedChannel'); // never log the input: it holds the code
		return await this.memberService.changeVerifiedChannel(memberId, input);
	}

	@UseGuards(WithoutGuard)
	@Query(() => Member)
	public async getMember(
		@Args('memberId', ObjectIdPipe) input: string,
		@AuthMember('_id') memberId: ObjectId,
		@AuthMember('memberType') memberType: MemberType,
	): Promise<Member> {
		console.log('Query: getMember');
		const targetId = shapeInToMongoObjectId(input);
		return await this.memberService.getMember(memberId, targetId, memberType);
	}

	/** D-42: who viewed my profile. Members with a public profile only (admins have none). */
	@Roles(MemberType.USER, MemberType.CREATOR)
	@UseGuards(RolesGuard)
	@Query(() => ProfileVisitors)
	public async getProfileVisitors(
		@Args('input') input: OrdinaryInquiry,
		@AuthMember('_id') memberId: ObjectId,
	): Promise<ProfileVisitors> {
		console.log('Query: getProfileVisitors');
		return await this.memberService.getProfileVisitors(memberId, input);
	}

	@UseGuards(WithoutGuard)
	@Query(() => Members)
	public async getCreators(
		@Args('input') input: CreatorsInquiry,
		@AuthMember('_id') memberId: ObjectId,
	): Promise<Members> {
		console.log('Query: getCreators');
		return await this.memberService.getCreators(memberId, input);
	}

	/** D-45: live counts for the /creators filters; the same search object as getCreators. */
	@UseGuards(WithoutGuard)
	@Query(() => CreatorFacets)
	public async getCreatorFacets(
		@Args('input') input: CRISearch,
		@AuthMember('_id') memberId: ObjectId,
	): Promise<CreatorFacets> {
		console.log('Query: getCreatorFacets');
		return await this.memberService.getCreatorFacets(memberId ?? null, input);
	}

	/** D-45: the /creators hero line ("N creators, M agents listed") and its 5 faces. */
	@UseGuards(WithoutGuard)
	@Query(() => CreatorStats)
	public async getCreatorStats(): Promise<CreatorStats> {
		console.log('Query: getCreatorStats');
		return await this.memberService.getCreatorStats();
	}

	@UseGuards(AuthGuard)
	@Mutation(() => Member)
	public async likeTargetMember(
		@Args('memberId', ObjectIdPipe) input: string,
		@AuthMember('_id') memberId: ObjectId,
	): Promise<Member> {
		console.log('Mutation: likeTargetMember');
		const likeRefId = shapeInToMongoObjectId(input);
		return await this.memberService.likeTargetMember(memberId, likeRefId);
	}

	/** ADMIN */
	//Authorization: Admin
	@Roles(MemberType.ADMIN)
	@UseGuards(RolesGuard)
	@Query(() => Members)
	public async getAllMembersByAdmin(@Args('input') input: MembersInquiry): Promise<Members> {
		console.log('Query: getAllMembersByAdmin');
		return await this.memberService.getAllMembersByAdmin(input);
	}

	@Roles(MemberType.ADMIN)
	@UseGuards(RolesGuard)
	@Mutation(() => Member)
	public async updateMemberByAdmin(@Args('input') input: MemberUpdateByAdmin): Promise<Member> {
		console.log('Mutation: updateMemberByAdmin');
		return await this.memberService.updateMemberByAdmin(input);
	}

	// IMAGE UPLOADER (member.resolver.ts): the saving rules and error codes live in libs/upload.ts

	@UseGuards(AuthGuard)
	@Mutation(() => String)
	public async imageUploader(
		@Args({ name: 'file', type: () => GraphQLUpload })
		file: FileUpload,
		@Args('target') target: string,
	): Promise<string> {
		console.log('Mutation: imageUploader');
		if (!validUploadTargets.includes(target)) throw new BadRequestException(Message.BAD_REQUEST);
		return await saveUpload(file, target);
	}

	@UseGuards(AuthGuard)
	@Mutation(() => [String])
	public async imagesUploader(
		@Args('files', { type: () => [GraphQLUpload] })
		files: Promise<FileUpload>[],
		@Args('target') target: string,
	): Promise<string[]> {
		console.log('Mutation: imagesUploader');
		if (!validUploadTargets.includes(target)) throw new BadRequestException(Message.BAD_REQUEST);

		// All-or-nothing: if any file fails, the files already saved by this request are removed
		// and the request fails with the first failing file's error.
		const settled = await Promise.allSettled(
			files.map(async (img, index) => {
				const upload = await img;
				return await saveUpload(upload, target, `(file ${index + 1}: ${upload.filename})`);
			}),
		);

		const failed = settled.find((res): res is PromiseRejectedResult => res.status === 'rejected');
		if (failed) {
			const saved = settled
				.filter((res): res is PromiseFulfilledResult<string> => res.status === 'fulfilled')
				.map((res) => res.value);
			await removeUploads(saved);
			if (failed.reason instanceof HttpException) throw failed.reason;
			throw new InternalServerErrorException(Message.UPLOAD_FAILED);
		}

		return settled.map((res) => (res as PromiseFulfilledResult<string>).value);
	}
}
