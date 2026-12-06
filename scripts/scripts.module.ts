import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { ComponentsModule } from '../apps/agentshub-api/src/components/components.module';
import { DatabaseModule } from '../apps/agentshub-api/src/database/database.module';

/**
 * The API's services without GraphQL and the socket gateway, for `npm run seed` and `npm run create-admin`.
 * ConfigModule.forRoot() loads .env when this file is imported, so process.env is ready before bootstrap.
 * EventEmitterModule.forRoot() as in AppModule: the embedding queue (D-52) listens for product and brief changes.
 * The vectors of seeded data are made in the background; a script that exits first leaves them PENDING, and the
 * batch's reconcile job fills them in.
 */
@Module({
	imports: [ConfigModule.forRoot(), EventEmitterModule.forRoot(), DatabaseModule, ComponentsModule],
})
export class ScriptsModule {}
