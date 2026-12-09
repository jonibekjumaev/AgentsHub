import { Args, Context, Mutation, Resolver } from '@nestjs/graphql';
import type { Request } from 'express';
import { VerificationService } from './verification.service';
import { VerificationCodeCheck, VerificationCodeRequest } from '../../libs/dto/verification/verification.input';
import { VerificationCodeSent, VerificationPassed } from '../../libs/dto/verification/verification';
import { VerificationPurpose } from '../../libs/enums/verification.enum';

/**
 * D-68: the signup half of verification, open to guests. Password reset and changing the channel get mutations of their
 * own (later steps), so a guest can only ever ask for SIGNUP codes here.
 */
@Resolver()
export class VerificationResolver {
	constructor(private readonly verificationService: VerificationService) {}

	@Mutation(() => VerificationCodeSent)
	public async requestSignupCode(
		@Args('input') input: VerificationCodeRequest,
		@Context('req') req?: Request,
	): Promise<VerificationCodeSent> {
		console.log('Mutation: requestSignupCode');
		// the client address as Express sees it (TRUST_PROXY behind a proxy, D-51)
		const address = req?.ip ?? 'unknown';
		return await this.verificationService.requestCode(VerificationPurpose.SIGNUP, input.channel, input.target, address);
	}

	@Mutation(() => VerificationPassed)
	public async verifySignupCode(@Args('input') input: VerificationCodeCheck): Promise<VerificationPassed> {
		console.log('Mutation: verifySignupCode'); // never log the input: it holds the code
		return await this.verificationService.verifyCode(
			VerificationPurpose.SIGNUP,
			input.channel,
			input.target,
			input.verificationCode,
		);
	}
}
