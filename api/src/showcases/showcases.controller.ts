import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { CurrentUser } from '../auth/current-user.decorator';
import { Public } from '../auth/public.decorator';
import {
  CreateShelfDto,
  CreateShowcaseDto,
  KeepShowcaseDto,
  UpdateShelfDto,
  UpdateShowcaseDto,
} from './dto/showcase.dto';
import { UUID_SHAPE } from '../safety/block-sql';
import { CirclesService } from './circles.service';
import { FeedService, type FeedScope } from './feed.service';
import { CommentsService } from './comments.service';
import { LikesService } from './likes.service';
import {
  COMMENT_REPORT_REASONS,
  SHOWCASE_REPORT_REASONS,
  ShowcaseReportsService,
  type CommentReportReason,
  type ShowcaseReportReason,
} from './showcase-reports.service';
import { ShelvesService } from './shelves.service';
import { ShowcasesService } from './showcases.service';

/**
 * The owner's own showcases.
 *
 * Reading somebody else's goes through GET /showcases/:id below; there is no
 * public feed route yet, and it is deliberately not bolted onto these — a feed
 * needs an unauthenticated read path and its own delivery decisions, which are
 * a separate piece of work.
 */
@Controller('me/showcases')
export class MyShowcasesController {
  constructor(private readonly showcases: ShowcasesService) {}

  @Get()
  async list(@CurrentUser('id') userId: string) {
    const data = await this.showcases.listMine(userId);
    return { data, total: data.length };
  }

  // Posting reads every chosen file and may encode a web copy for each, so this
  // is the expensive write in the module, not a cheap one.
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post()
  @HttpCode(200)
  create(@CurrentUser('id') userId: string, @Body() dto: CreateShowcaseDto) {
    return this.showcases.create(userId, dto);
  }

  @Patch(':id')
  update(
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateShowcaseDto,
  ) {
    return this.showcases.update(userId, id, dto);
  }

  @Post(':id/publish')
  @HttpCode(200)
  publish(@CurrentUser('id') userId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.showcases.setPublished(userId, id, true);
  }

  /** Takes it down without losing when it first went out. */
  @Delete(':id/publish')
  @HttpCode(200)
  unpublish(@CurrentUser('id') userId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.showcases.setPublished(userId, id, false);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@CurrentUser('id') userId: string, @Param('id', ParseUUIDPipe) id: string) {
    await this.showcases.remove(userId, id);
  }
}

/**
 * One showcase, as the signed-in reader may see it.
 *
 * Signed-in only, like /profiles/:handle and for the same reason: an
 * unauthenticated reader of a creative's work is a scraper as often as a
 * client. The one open-web read is PublicShowcasesController below, and it
 * answers only for a post its maker showed to everyone.
 */
@Controller('showcases')
export class ShowcasesController {
  constructor(private readonly showcases: ShowcasesService) {}

  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get(':id')
  one(@CurrentUser('id') viewerId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.showcases.one(viewerId, id);
  }
}

/**
 * One showcase for anybody, with no account: what virgo.ph/p/:id draws when
 * a post is shared, and the preview other apps make of it.
 *
 * The one open-web read of somebody's work, so it answers only for a post
 * its maker showed to everyone (ShowcasesService.publicOne), and everything
 * else — private, unposted, taken down, connections-only, a suspended maker,
 * or an id that is not an id at all — is the same 404.
 *
 * Throttled per caller like the other reads (an address when signed out). The
 * share page fetches it from its server and passes the visitor's
 * CF-Connecting-IP along, so each visitor has their own allowance rather than
 * the page sharing one.
 */
@Controller('public/showcases')
export class PublicShowcasesController {
  constructor(private readonly showcases: ShowcasesService) {}

  @Public()
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get(':id')
  // A post made private stops answering at once: nothing between here and
  // the reader may keep a copy.
  @Header('Cache-Control', 'no-store')
  one(
    @Param(
      'id',
      new ParseUUIDPipe({ exceptionFactory: () => new NotFoundException('Showcase not found') }),
    )
    id: string,
  ) {
    return this.showcases.publicOne(id);
  }
}

class MyShelvesQueryDto {
  /** A showcase to ask about: each shelf then says whether it holds it. */
  @IsOptional()
  @IsUUID('all')
  holding?: string;
}

/** The shelves somebody keeps other people's work on. */
@Controller('me/shelves')
export class MyShelvesController {
  constructor(private readonly shelves: ShelvesService) {}

  @Get()
  async list(@CurrentUser('id') userId: string, @Query() query: MyShelvesQueryDto) {
    const data = await this.shelves.list(userId, userId, query.holding);
    return { data, total: data.length };
  }

  @Post()
  @HttpCode(200)
  create(@CurrentUser('id') userId: string, @Body() dto: CreateShelfDto) {
    return this.shelves.create(userId, dto);
  }

  @Patch(':id')
  update(
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateShelfDto,
  ) {
    return this.shelves.update(userId, id, dto);
  }

  @Delete(':id')
  @HttpCode(200)
  remove(@CurrentUser('id') userId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.shelves.remove(userId, id);
  }

  @Get(':id/items')
  async entries(
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const data = await this.shelves.entries(userId, id);
    return { data, total: data.length };
  }

  @Post(':id/items')
  @HttpCode(200)
  keep(
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: KeepShowcaseDto,
  ) {
    return this.shelves.keep(userId, id, dto);
  }

  @Delete(':id/items/:showcaseId')
  @HttpCode(200)
  unkeep(
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('showcaseId', ParseUUIDPipe) showcaseId: string,
  ) {
    return this.shelves.unkeep(userId, id, showcaseId);
  }
}

/**
 * Everything you have kept, on any shelf, once each and newest first: the
 * "All kept" collection. Beside /me/shelves rather than under it, where
 * `kept` would read as a shelf id.
 */
@Controller('me/kept')
export class MyKeptController {
  constructor(private readonly shelves: ShelvesService) {}

  @Get()
  async list(@CurrentUser('id') userId: string) {
    const data = await this.shelves.allKept(userId);
    return { data, total: data.length };
  }
}

/** Somebody else's public shelves, read by id. */
@Controller('shelves')
export class ShelvesController {
  constructor(private readonly shelves: ShelvesService) {}

  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get(':id/items')
  async entries(
    @CurrentUser('id') viewerId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const data = await this.shelves.entries(viewerId, id);
    return { data, total: data.length };
  }
}

const SCOPES: readonly FeedScope[] = ['everyone', 'connections', 'near'];

/**
 * A moment as this API writes one, or undefined when it is not a moment.
 * Written again rather than passed along: what JavaScript will read as a
 * date and what Postgres will are not the same set, and the difference is a
 * 500.
 */
const asTime = (value: string | undefined): string | undefined => {
  const at = value === undefined ? NaN : Date.parse(value);
  return Number.isFinite(at) ? new Date(at).toISOString() : undefined;
};

class FeedLookDto {
  @IsUUID('all')
  id!: string;

  /** When the newest post of theirs that was seen went out. */
  @IsISO8601({ strict: true })
  @MaxLength(40)
  at!: string;
}

export class FeedSeenDto {
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => FeedLookDto)
  makers!: FeedLookDto[];
}

/**
 * The feed.
 *
 * Signed in. The open-web version needs media that is not behind a signed url,
 * which is a storage migration; the feed people scroll inside the app is not
 * waiting on it.
 */
@Controller('feed')
export class FeedController {
  constructor(
    private readonly feed: FeedService,
    private readonly circles: CirclesService,
  ) {}

  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @Get()
  page(
    @CurrentUser('id') viewerId: string,
    @Query('scope') scope?: string,
    @Query('kind') kind?: string,
    @Query('maker') maker?: string,
    @Query('since') since?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ) {
    // One person's posts, asked for by something that is no person's id, are
    // no posts. Ignoring it would answer with everybody's.
    if (maker !== undefined && !UUID_SHAPE.test(maker)) return { items: [], nextCursor: null };
    return this.feed.page(viewerId, {
      scope: SCOPES.includes(scope as FeedScope) ? (scope as FeedScope) : 'everyone',
      kind,
      makerId: maker,
      since: asTime(since),
      cursor,
      // A limit that is not a number is no limit at all, not a 400: the page
      // size is a hint, and refusing the whole feed over it helps nobody.
      limit: Number.isFinite(Number(limit)) ? Number(limit) : undefined,
    });
  }

  /** The faces along the top: connections who have posted, new posts first. */
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get('circles')
  async faces(@CurrentUser('id') viewerId: string) {
    return { data: await this.circles.list(viewerId) };
  }

  /** The kinds of work, each with the cover of its newest post. */
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get('kinds')
  async kinds(@CurrentUser('id') viewerId: string) {
    return { data: await this.feed.kinds(viewerId) };
  }

  /** How far down each connection's posts somebody has read. */
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @Post('seen')
  @HttpCode(204)
  async seen(@CurrentUser('id') viewerId: string, @Body() dto: FeedSeenDto) {
    await this.circles.seen(
      viewerId,
      dto.makers.flatMap(({ id, at }) => {
        const time = asTime(at);
        return time ? [{ id, at: time }] : [];
      }),
    );
  }
}

/**
 * Somebody's profile, in two halves: what they made and what they keep.
 *
 * By handle, because that is how a profile is addressed. Signed in, like
 * /profiles/:handle itself.
 */
@Controller('profiles/:handle')
export class ProfileWorkController {
  constructor(
    private readonly showcases: ShowcasesService,
    private readonly shelves: ShelvesService,
  ) {}

  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get('showcases')
  async work(
    @CurrentUser('id') viewerId: string,
    @Param('handle') handle: string,
    @Query('cursor') cursor?: string,
  ) {
    const { data, nextCursor } = await this.showcases.byHandle(viewerId, handle, { cursor });
    return { data, total: data.length, nextCursor };
  }

  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get('shelves')
  async taste(@CurrentUser('id') viewerId: string, @Param('handle') handle: string) {
    const data = await this.shelves.publicByHandle(viewerId, handle);
    return { data, total: data.length };
  }
}

/** Liking, on the showcase itself rather than under /me — it is about the post. */
@Controller('showcases/:id/like')
export class LikesController {
  constructor(private readonly likes: LikesService) {}

  // A tap, so a looser limit than posting: somebody going down a feed liking
  // things is normal use, not abuse.
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @Post()
  @HttpCode(200)
  like(@CurrentUser('id') userId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.likes.like(userId, id);
  }

  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @Delete()
  @HttpCode(200)
  unlike(@CurrentUser('id') userId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.likes.unlike(userId, id);
  }
}

export class ReportShowcaseDto {
  @IsIn(SHOWCASE_REPORT_REASONS)
  reason!: ShowcaseReportReason;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

/** Reporting a post. Its own route so a report can name the work, not the person. */
@Controller('showcases/:id/report')
export class ShowcaseReportsController {
  constructor(private readonly reports: ShowcaseReportsService) {}

  // Low, and per account: reporting is not something anybody does in volume,
  // and a flood of them is the thing the limit is for.
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post()
  @HttpCode(200)
  report(
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReportShowcaseDto,
  ) {
    return this.reports.report(userId, id, dto.reason, dto.note);
  }
}

export class ReportCommentDto {
  @IsIn(COMMENT_REPORT_REASONS)
  reason!: CommentReportReason;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

/** Reporting something said under a post, by what was said. */
@Controller('showcases/:id/comments/:commentId/report')
export class CommentReportsController {
  constructor(private readonly reports: ShowcaseReportsService) {}

  // As for a post.
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post()
  @HttpCode(200)
  report(
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('commentId', ParseUUIDPipe) commentId: string,
    @Body() dto: ReportCommentDto,
  ) {
    return this.reports.reportComment(userId, id, commentId, dto.reason, dto.note);
  }
}

export class AddCommentDto {
  @IsString()
  @MinLength(1)
  @MaxLength(1000)
  body!: string;

  /** The comment this answers, when it answers one. */
  @IsOptional()
  @IsUUID('all')
  parentId?: string;
}

/**
 * Whether the app asking draws answers under what they answer. One that does
 * not say so gets every comment in the order it was written.
 */
const inThreads = (view: string | undefined): boolean => view === 'threads';

/** The thread on a post. */
@Controller('showcases/:id/comments')
export class CommentsController {
  constructor(private readonly comments: CommentsService) {}

  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @Get()
  list(
    @CurrentUser('id') viewerId: string,
    @Param('id', ParseUUIDPipe) id: string,
    // A string, not validated as more: a cursor that does not decode is the
    // newest page, which is the safe answer.
    @Query('before') before?: string,
    @Query('view') view?: string,
  ) {
    return this.comments.list(viewerId, id, { before, threads: inThreads(view) });
  }

  // Tighter than reading: a comment is somebody else's notification.
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post()
  @HttpCode(200)
  async add(
    @CurrentUser('id') viewerId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AddCommentDto,
    @Query('view') view?: string,
  ) {
    // The newest page, with `earlier`; `data` is what an older app reads.
    return this.comments.add(viewerId, id, dto.body, {
      parentId: dto.parentId,
      threads: inThreads(view),
    });
  }

  @Delete(':commentId')
  @HttpCode(200)
  async remove(
    @CurrentUser('id') viewerId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('commentId', ParseUUIDPipe) commentId: string,
    @Query('view') view?: string,
  ) {
    return this.comments.remove(viewerId, id, commentId, { threads: inThreads(view) });
  }
}

/** Liking something said, as light as liking the post it was said on. */
@Controller('showcases/:id/comments/:commentId/like')
export class CommentLikesController {
  constructor(private readonly comments: CommentsService) {}

  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @Post()
  @HttpCode(200)
  like(
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('commentId', ParseUUIDPipe) commentId: string,
  ) {
    return this.comments.like(userId, id, commentId);
  }

  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @Delete()
  @HttpCode(200)
  unlike(
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('commentId', ParseUUIDPipe) commentId: string,
  ) {
    return this.comments.unlike(userId, id, commentId);
  }
}
