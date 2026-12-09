import { Module } from '@nestjs/common';
import { StorageModule } from '../storage/storage.module';
import { PhotoEditsController } from './photo-edits.controller';
import { PhotoEditsService } from './photo-edits.service';

/** The photo editor's saved edits. See migrations/128_photo_edits.sql. */
@Module({
  imports: [StorageModule],
  controllers: [PhotoEditsController],
  providers: [PhotoEditsService],
})
export class PhotoEditsModule {}
