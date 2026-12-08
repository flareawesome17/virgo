import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Logger,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { IsObject, IsString, MaxLength } from 'class-validator';
import type { Response } from 'express';
import { CurrentUser } from '../auth/current-user.decorator';
import { PhotoEditsService } from './photo-edits.service';

class PhotoKeyQuery {
  @IsString() @MaxLength(1024) key!: string;
}

class SavePhotoEditDto {
  @IsString() @MaxLength(1024) key!: string;
  @IsObject() recipe!: Record<string, unknown>;
}

/**
 * The photo editor's routes.
 *
 * Keys go in the query or the body, never the path: an object key is
 * `users/<id>/albums/<file>.jpg`, slashes and all.
 */
@Controller('photo-edits')
export class PhotoEditsController {
  private readonly logger = new Logger(PhotoEditsController.name);

  constructor(private readonly edits: PhotoEditsService) {}

  @Get()
  get(@CurrentUser('id') userId: string, @Query() query: PhotoKeyQuery) {
    return this.edits.get(userId, query.key);
  }

  /**
   * Saves the whole recipe. The editor sends one a moment after the last
   * change, so dragging a slider is one request, not a hundred.
   */
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @HttpCode(200)
  @Post()
  save(@CurrentUser('id') userId: string, @Body() dto: SavePhotoEditDto) {
    return this.edits.save(userId, dto.key, dto.recipe);
  }

  @HttpCode(204)
  @Delete()
  async reset(@CurrentUser('id') userId: string, @Query() query: PhotoKeyQuery): Promise<void> {
    await this.edits.reset(userId, query.key);
  }

  /**
   * The original, through this server, for an editor whose page storage
   * will not let read pixels. See PhotoEditsService.source.
   */
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('source')
  async source(
    @CurrentUser('id') userId: string,
    @Query() query: PhotoKeyQuery,
    @Res() res: Response,
  ): Promise<void> {
    const { stream, contentType, size } = await this.edits.source(userId, query.key);
    res.status(200);
    res.setHeader('Content-Type', contentType);
    if (size) res.setHeader('Content-Length', String(size));
    // Signed-in bytes: nothing between here and the app may keep a copy.
    res.setHeader('Cache-Control', 'private, no-store');
    stream.on('error', (err) => {
      this.logger.warn(`Reading ${query.key} for the editor failed: ${String(err)}`);
      res.destroy(err);
    });
    res.on('close', () => stream.destroy());
    stream.pipe(res);
  }
}
