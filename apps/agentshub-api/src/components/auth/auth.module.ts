import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { JwtModule } from '@nestjs/jwt';
import { MongooseModule } from '@nestjs/mongoose';
import { AuthService } from './auth.service';
import MemberSchema from '../../schemas/Member.model';
import { requireJwtSecret } from '../../libs/jwt-secret';

@Module({
	imports: [
		HttpModule,
		MongooseModule.forFeature([{ name: 'Member', schema: MemberSchema }]), // member status check (B17)
		// read when the module is built, after .env is loaded; a missing or short key stops the API at start
		JwtModule.registerAsync({
			useFactory: () => ({ secret: requireJwtSecret(), signOptions: { expiresIn: '30d' } }),
		}),
	],
	providers: [AuthService],
	exports: [AuthService], // Step -2
})
export class AuthModule {}
