import { Module } from '@nestjs/common';
import { StorageModule } from '../storage/storage.module';
import { CirclesService } from './circles.service';
import { FeedService } from './feed.service';
import { CommentsService } from './comments.service';
import { LikesService } from './likes.service';
import { ShowcaseReportsService } from './showcase-reports.service';
import { ShelvesService } from './shelves.service';
import {
  FeedController,
  CommentLikesController,
  CommentReportsController,
  CommentsController,
  LikesController,
  ShowcaseReportsController,
  MyKeptController,
  MyShelvesController,
  MyShowcasesController,
  ProfileWorkController,
  PublicShowcasesController,
  ShelvesController,
  ShowcasesController,
} from './showcases.controller';
import { ShowcasesService } from './showcases.service';
import { ShowcaseMediaService } from './showcase-media.service';

/**
 * Showcases, and the shelves people keep them on.
 *
 * StorageModule for the URLs a piece renders from and the thumbnail one needs
 * before it can be posted. Nothing else: blocks and connections are read as SQL
 * fragments rather than through SafetyModule or FriendsModule, the way Discover
 * and Profiles already do, so this module does not pull half the app in behind
 * it and nothing imports it back.
 */
@Module({
  imports: [StorageModule],
  controllers: [
    MyShowcasesController,
    ShowcasesController,
    PublicShowcasesController,
    MyShelvesController,
    MyKeptController,
    ShelvesController,
    FeedController,
    ProfileWorkController,
    LikesController,
    ShowcaseReportsController,
    CommentsController,
    CommentLikesController,
    CommentReportsController,
  ],
  providers: [
    ShowcasesService,
    ShowcaseMediaService,
    ShelvesService,
    FeedService,
    CirclesService,
    LikesService,
    ShowcaseReportsService,
    CommentsService,
  ],
  exports: [ShowcasesService, ShowcaseMediaService, ShelvesService, FeedService, LikesService, ShowcaseReportsService, CommentsService],
})
export class ShowcasesModule {}
