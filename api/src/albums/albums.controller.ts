import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../auth/current-user.decorator';
import { AlbumCoverService } from './album-cover.service';
import { AlbumRetentionService } from './album-retention.service';
import { AlbumsService } from './albums.service';
import { CreateAlbumDto, ListAlbumsDto, UpdateAlbumDto } from './dto/album.dto';

@Controller('albums')
export class AlbumsController {
  constructor(
    private readonly albums: AlbumsService,
    private readonly retention: AlbumRetentionService,
    private readonly covers: AlbumCoverService,
  ) {}

  /**
   * What the retention settings are about to remove, and when.
   *
   * Declared before `:id` so "retention" is not read as an album id.
   *
   * Worth showing rather than only echoing the setting back: automatic
   * deletion that cannot be seen coming is unnerving, and this is the
   * difference between a policy and something you can check.
   */
  @Get('retention')
  async retentionSchedule(@CurrentUser('id') userId: string) {
    const data = await this.retention.upcoming(userId);
    return { data, total: data.length };
  }

  /**
   * The owner's Recently deleted albums: what they deleted in the last 30
   * days, with when each goes for good. Declared before `:id` too.
   */
  @Get('deleted')
  async deleted(@CurrentUser('id') userId: string) {
    const data = await this.albums.deleted(userId);
    return { data, total: data.length };
  }

  /** Brings one back from Recently deleted, with everything that was in it. */
  @Post(':id/restore')
  restore(@CurrentUser('id') userId: string, @Param('id') id: string) {
    return this.albums.restore(userId, id);
  }

  @Get()
  async list(@CurrentUser('id') userId: string, @Query() query: ListAlbumsDto) {
    const filters = {
      workspace_id: query.workspace_id,
      status: query.status,
      search: query.search,
    };
    const [data, total] = await Promise.all([
      this.albums.list(userId, { ...query, filters }),
      this.albums.count(userId, filters),
    ]);
    return { data, total };
  }

  /**
   * Its cover, large enough to fill a phone's screen. `cover` is null when the
   * album has no photograph to be one.
   */
  @Get(':id/cover')
  async cover(@CurrentUser('id') userId: string, @Param('id') id: string) {
    return { cover: await this.covers.cover(userId, id) };
  }

  @Get(':id')
  get(@CurrentUser('id') userId: string, @Param('id') id: string) {
    return this.albums.get(userId, id);
  }

  @Post()
  create(@CurrentUser('id') userId: string, @Body() dto: CreateAlbumDto) {
    return this.albums.create(userId, { ...dto });
  }

  @Patch(':id')
  update(
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
    @Body() dto: UpdateAlbumDto,
  ) {
    return this.albums.update(userId, id, { ...dto });
  }

  /**
   * Moves it to Recently deleted. No body: apps from before this send a
   * password or a code, and without a DTO here it is not even read. Throttled
   * less tightly than a workspace delete, since clearing out a few albums in a
   * row is ordinary.
   */
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(204)
  @Delete(':id')
  async remove(
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
  ): Promise<void> {
    await this.albums.remove(userId, id);
  }
}
