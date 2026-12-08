import { Module } from '@nestjs/common';
import { PhotoPresetsController } from './photo-presets.controller';
import { PhotoPresetsService } from './photo-presets.service';

/** The photo editor's presets. See migrations/129_photo_presets.sql. */
@Module({
  controllers: [PhotoPresetsController],
  providers: [PhotoPresetsService],
})
export class PhotoPresetsModule {}
