import { Module } from '@nestjs/common';
import { StorageModule } from '../storage/storage.module';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { AlbumCoverService } from './album-cover.service';
import { AlbumRetentionService } from './album-retention.service';
import { AlbumsController } from './albums.controller';
import { AlbumsRepository } from './albums.repository';
import { AlbumsService } from './albums.service';
import { AlbumSectionsController } from './sections/album-sections.controller';
import { AlbumSectionsService } from './sections/album-sections.service';
import { AlbumShareController, PublicAlbumController } from './share/album-share.controller';
import { AlbumShareService } from './share/album-share.service';
import { PublicDownloadsController } from './share/public-downloads.controller';
import { ShareDownloadsService } from './share/share-downloads.service';
import { VisitsModule } from '../visits/visits.module';

@Module({
  imports: [WorkspacesModule, StorageModule, VisitsModule],
  controllers: [
    AlbumsController,
    AlbumSectionsController,
    AlbumShareController,
    PublicAlbumController,
    PublicDownloadsController,
  ],
  providers: [
    AlbumsService,
    AlbumsRepository,
    AlbumSectionsService,
    AlbumShareService,
    ShareDownloadsService,
    AlbumRetentionService,
    AlbumCoverService,
  ],
  // Public profiles showcase albums through the same share-link machinery.
  exports: [AlbumShareService],
})
export class AlbumsModule {}
