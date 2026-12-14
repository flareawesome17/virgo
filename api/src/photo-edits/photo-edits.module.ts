import { Module } from '@nestjs/common';
import { StorageModule } from '../storage/storage.module';
import { PhotoEditsController } from './photo-edits.controller';
import { PhotoEditsService } from './photo-edits.service';
import { MaskFinderService } from './finder/mask-finder.service';
import { PhotoFindService } from './finder/photo-find.service';

/** The photo editor's saved edits. See migrations/128_photo_edits.sql. */
@Module({
  imports: [StorageModule],
  controllers: [PhotoEditsController],
  providers: [PhotoEditsService, MaskFinderService, PhotoFindService],
})
export class PhotoEditsModule {}
