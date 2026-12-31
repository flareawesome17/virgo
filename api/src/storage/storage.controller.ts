import {
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../auth/current-user.decorator';
import {
  AttachToAlbumDto,
  ListFilesDto,
  ObjectKeyDto,
  ObjectKeysDto,
  WipeStorageDto,
  ZipSelectionDto,
} from './dto/storage.dto';
import { StorageService } from './storage.service';

/**
 * Object storage (Backblaze B2).
 *
 * Every route is authenticated by the global guard, and every object key is
 * scoped to `users/<callerId>/`. Keys are issued by the server on upload and
 * re-validated on read and delete.
 *
 * POST throughout rather than REST-shaped paths because object keys contain
 * slashes and do not survive being a path segment.
 *
 * Getting files in is UploadsController, which an upload worker serves too.
 */
@Controller('storage')
export class StorageController {
  constructor(private readonly storage: StorageService) {}

  @HttpCode(200)
  @Post('download-url')
  async createDownloadUrl(
    @CurrentUser('id') userId: string,
    @Body() dto: ObjectKeyDto,
  ) {
    const url = await this.storage.createDownloadUrl(userId, dto.key);
    return { url };
  }

  /** Objects this user has stored, optionally narrowed to one album. */
  @Get('files')
  list(@CurrentUser('id') userId: string, @Query() query: ListFilesDto) {
    return this.storage.listFiles(userId, {
      albumId: query.albumId,
      limit: query.limit,
      cursor: query.cursor,
      kind: query.kind,
      order: query.order,
      section: query.section,
      picked: query.picked,
    });
  }

  /** Objects uploaded before an album was chosen. */
  @Get('files/unassigned')
  listUnassigned(
    @CurrentUser('id') userId: string,
    @Query() query: ListFilesDto,
  ) {
    return this.storage
      .listUnassigned(userId, query.limit)
      .then((data) => ({ data, total: data.length }));
  }

  /** Storage split by album and media type. */
  @Get('breakdown')
  breakdown(@CurrentUser('id') userId: string) {
    return this.storage.breakdown(userId);
  }

  /** Files an already-uploaded object into one of the caller's albums. */
  @HttpCode(200)
  @Post('attach')
  attach(
    @CurrentUser('id') userId: string,
    @Body() dto: AttachToAlbumDto,
  ) {
    return this.storage.attachToAlbum(userId, dto.keys, dto.albumId);
  }

  /**
   * Deletes every object this user has stored. Irreversible.
   *
   * Rate-limited hard: there is no legitimate reason to call this repeatedly,
   * and it is the most destructive route in the API.
   */
  @Throttle({ default: { limit: 3, ttl: 3_600_000 } })
  @HttpCode(200)
  @Post('wipe')
  wipe(@CurrentUser('id') userId: string, @Body() _dto: WipeStorageDto) {
    // The profile cover goes with everything else, and comes off the profile
    // once its object is really gone. wipeAll does both, so account deletion
    // gets the same.
    return this.storage.wipeAll(userId);
  }

  @HttpCode(204)
  @Post('delete')
  async remove(
    @CurrentUser('id') userId: string,
    @Body() dto: ObjectKeyDto,
  ): Promise<void> {
    await this.assertNotCover(userId, [dto.key]);
    await this.storage.deleteObject(userId, dto.key);
  }

  /**
   * Deletes a selection. One request and one answer, rather than a client
   * firing two hundred deletes and reconciling two hundred results.
   *
   * Refused whole when the selection holds the profile cover, as it is when
   * it holds a file the caller may not delete: all or nothing, never half.
   */
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @HttpCode(200)
  @Post('delete-many')
  async removeMany(
    @CurrentUser('id') userId: string,
    @Body() dto: ObjectKeysDto,
  ) {
    await this.assertNotCover(userId, dto.keys);
    return this.storage.deleteMany(userId, dto.keys);
  }

  /**
   * Refuses to delete the photo the caller's profile is using as its cover.
   *
   * The app deletes a cover it uploaded when saving it is refused, and a
   * save whose answer was lost on the way back looks refused while having
   * landed. Deleting then leaves the profile pointing at an object that is
   * gone, on a page strangers see. Whatever users.cover_url names at this
   * moment is not the file list's to delete: taking a cover off is DELETE
   * /me/profile/cover, which deletes its object as well.
   *
   * Here, on the routes a client calls, and not in StorageService. The
   * server's own deletes each know which cover they mean — the one a save
   * replaced, a stray, an upload confirm could not use — and none of them is
   * the one in use.
   */
  private async assertNotCover(userId: string, keys: readonly string[]): Promise<void> {
    const cover = await this.storage.coverKeyOf(userId);
    if (cover && keys.includes(cover)) {
      throw new ConflictException({
        statusCode: 409,
        error: 'Conflict',
        code: 'COVER_IN_USE',
        message: 'That photo is your profile cover. Change or remove your cover first.',
      });
    }
  }

  /** Issues a ticket for downloading a selection as one zip. */
  @HttpCode(200)
  @Post('zip')
  zipTicket(
    @CurrentUser('id') userId: string,
    @Body() dto: ZipSelectionDto,
  ) {
    return this.storage.issueZipTicket(userId, dto.albumId, dto.keys);
  }

  /**
   * Adds up to 500 more files to a zip ticket this account was issued.
   *
   * A selection is sent 500 keys at a time, the cap every list of keys here
   * has — and a request body holds only about 800 of them anyway — so a
   * download of more than 500 failed outright with the validator's message.
   */
  @HttpCode(200)
  @Post('zip/:token/keys')
  extendZipTicket(
    @CurrentUser('id') userId: string,
    @Param('token') token: string,
    @Body() dto: ObjectKeysDto,
  ) {
    return this.storage.extendZipTicket(userId, token, dto.keys);
  }
}
