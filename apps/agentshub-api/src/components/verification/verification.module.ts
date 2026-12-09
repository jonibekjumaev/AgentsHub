import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { MongooseModule } from '@nestjs/mongoose';
import VerificationCodeSchema from '../../schemas/VerificationCode.model';
import VerificationSendSchema from '../../schemas/VerificationSend.model';
import MemberSchema from '../../schemas/Member.model';
import { OTP_SENDERS } from './otp-sender';
import { createOtpSenders } from './otp-sender.factory';
import { VerificationResolver } from './verification.resolver';
import { VerificationService } from './verification.service';

/** D-68: verification codes. Exports the service: signup and password reset read its tokens. */
@Module({
	imports: [
		MongooseModule.forFeature([
			{ name: 'VerificationCode', schema: VerificationCodeSchema },
			{ name: 'VerificationSend', schema: VerificationSendSchema },
			{ name: 'Member', schema: MemberSchema }, // is a phone number / email already taken (assertTargetFree)
		]),
		JwtModule.register({}), // VerificationService signs with its own derived secret, never AuthModule's
	],
	providers: [
		VerificationService,
		VerificationResolver,
		{ provide: OTP_SENDERS, useFactory: () => createOtpSenders() },
	],
	exports: [VerificationService],
})
export class VerificationModule {}
