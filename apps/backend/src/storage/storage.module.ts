import { Module } from '@nestjs/common';
import { StorageService } from './storage.service';
import { StorageController } from './storage.controller';
import { PublicMediaController } from './public-media.controller';

@Module({
  controllers: [StorageController, PublicMediaController],
  providers: [StorageService],
  exports: [StorageService],
})
export class StorageModule {}
