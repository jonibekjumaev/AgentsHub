import { Module } from '@nestjs/common';
import { TelegramAlert } from '../../libs/telegram-alert';
import { ClientErrorController } from './client-error.controller';

/** D-72: crash reports from the site's visitors, into the API log, a file and (D-73) the owner's Telegram. */
@Module({ controllers: [ClientErrorController], providers: [TelegramAlert] })
export class ClientErrorModule {}
