import { Module } from '@nestjs/common';
import { MemberResolver } from './member.resolver';
import { MemberContactResolver } from './member-contact.resolver';
import { MemberService } from './member.service';
import { LoginThrottle } from './login-throttle';
import { MongooseModule } from '@nestjs/mongoose';
import MemberSchema from '../../schemas/Member.model';
import { AuthModule } from '../auth/auth.module';
import { ViewModule } from '../view/view.module';
import { LikeModule } from '../like/like.module';
import FollowSchema from '../../schemas/Follow.model';
import { VerificationModule } from '../verification/verification.module';
import { SocketModule } from '../../socket/socket.module';

@Module({
	imports: [
		MongooseModule.forFeature([
			{
				name: 'Member',
				schema: MemberSchema,
			},
		]),
		MongooseModule.forFeature([
			{
				name: 'Follow',
				schema: FollowSchema,
			},
		]),
		AuthModule,
		ViewModule,
		LikeModule,
		VerificationModule, // D-68: signup reads the verification token
		SocketModule, // D-68: a password change closes the member's open sockets
	], //Step -3
	providers: [MemberResolver, MemberContactResolver, MemberService, LoginThrottle],
	exports: [MemberService],
})
export class MemberModule {}
