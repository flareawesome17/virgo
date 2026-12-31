import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  Logger,
  Param,
  ParseUUIDPipe,
  Patch,
  PayloadTooLargeException,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Type } from 'class-transformer';
import {
  Allow,
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import type { Request, Response } from 'express';
import { CurrentUser } from '../auth/current-user.decorator';
import { clientGone } from '../storage/client-gone';
import { DownloadSlotsService, TOO_MANY_DOWNLOADS_MESSAGE } from '../storage/download-slots.service';
import { MAX_LOOKUP_KEYS, MAX_PASTE, PhotoEditsService } from './photo-edits.service';
import { FINDER_MODELS } from './finder/finder-models';
import { MAX_LOCAL_BYTES, PhotoFindService } from './finder/photo-find.service';

/** How long the editor waits for one of its account's other downloads to finish. */
const SOURCE_WAITS_MS = 25_000;

class PhotoKeyQuery {
  @IsString() @MaxLength(1024) key!: string;
}

class SavePhotoEditDto {
  @IsString() @MaxLength(1024) key!: string;
  @IsObject() recipe!: Record<string, unknown>;
}

class LookupPhotoEditsDto {
  @IsArray()
  @ArrayMaxSize(MAX_LOOKUP_KEYS)
  @IsString({ each: true })
  @MaxLength(1024, { each: true })
  keys!: string[];
}

class AddVersionDto {
  @IsString() @MaxLength(1024) key!: string;
  @IsString() @MaxLength(400) name!: string;
  @IsObject() recipe!: Record<string, unknown>;
}

class UpdateVersionDto {
  @IsOptional() @IsString() @MaxLength(400) name?: string;
  @IsOptional() @IsObject() recipe?: Record<string, unknown>;
}

class MatteQuery {
  @IsString() @MaxLength(1024) key!: string;
  @IsString() @MaxLength(16) model!: string;
}

class SaveMatteDto {
  @IsString() @MaxLength(1024) key!: string;
  @IsString() @MaxLength(16) model!: string;
  /** Base64 of a greyscale PNG; checked in the service. */
  @IsString() @MaxLength(98_400) png!: string;
}

class FindMatteDto {
  @IsString() @MaxLength(1024) key!: string;
  @IsIn(FINDER_MODELS) model!: string;
  /** An object's box: left, top, right, bottom, 0–1; checked in the service. */
  @IsOptional() @IsArray() @ArrayMinSize(4) @ArrayMaxSize(4) @IsNumber({}, { each: true }) box?: number[];
}

class FindLocalQuery {
  @IsIn(FINDER_MODELS) model!: string;
  /** An object's box as "left,top,right,bottom", 0–1. */
  @IsOptional() @IsString() @MaxLength(80) box?: string;
}

/** A request's body as bytes, at most `limit` of them. */
async function bodyBytes(request: Request, limit: number): Promise<Buffer> {
  if (Buffer.isBuffer(request.body)) return request.body;
  const parts: Buffer[] = [];
  let total = 0;
  for await (const chunk of request) {
    const part = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    total += part.length;
    if (total > limit) throw new PayloadTooLargeException('Send a smaller copy of the photo, 1024 pixels across.');
    parts.push(part);
  }
  return Buffer.concat(parts);
}

class SaveLensChoiceDto {
  @IsString() @MaxLength(200) camera!: string;
  /** The lens, or null to forget the camera's choice; checked in the service. */
  @Allow() lens!: string | null;
  /** For a zoom, the focal length it was set to; checked in the service. */
  @Allow() focal?: number | null;
}

class PasteItemDto {
  @IsString() @MaxLength(1024) key!: string;
  /** An object, or null to put the photo back; checked in the service. */
  @Allow() recipe!: Record<string, unknown> | null;
}

class PastePhotoEditsDto {
  @IsArray()
  @ArrayMaxSize(MAX_PASTE)
  @ValidateNested({ each: true })
  @Type(() => PasteItemDto)
  items!: PasteItemDto[];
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

  constructor(
    private readonly edits: PhotoEditsService,
    private readonly finding: PhotoFindService,
    private readonly slots: DownloadSlotsService,
  ) {}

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

  /** Many photos' edits at once; photos the caller cannot read are left out. */
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @HttpCode(200)
  @Post('lookup')
  lookup(@CurrentUser('id') userId: string, @Body() dto: LookupPhotoEditsDto) {
    return this.edits.lookup(userId, dto.keys);
  }

  /** Pastes edits onto many photos; each one is allowed or refused on its own. */
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @HttpCode(200)
  @Post('many')
  saveMany(@CurrentUser('id') userId: string, @Body() dto: PastePhotoEditsDto) {
    return this.edits.saveMany(userId, dto.items);
  }

  /**
   * The subject, sky, people or object a computer found on this photo, for the phone to draw
   * a Subject, Sky or Background mask with. `matte: null` until one has.
   */
  @Get('matte')
  async matte(@CurrentUser('id') userId: string, @Query() query: MatteQuery) {
    return { matte: await this.edits.matte(userId, query.key, query.model) };
  }

  /** Keeps what this computer's model found. Sent once per photo and model. */
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @HttpCode(200)
  @Post('matte')
  saveMatte(@CurrentUser('id') userId: string, @Body() dto: SaveMatteDto) {
    return this.edits.saveMatte(userId, dto.key, dto.model, dto.png);
  }

  /** Whether this server finds Subject, Sky, People and Object masks for phones. */
  @Get('finder')
  finder() {
    return this.finding.status();
  }

  /**
   * Finds a part of an album photo the caller may edit, and keeps it as a
   * computer's would be kept (boards 238–241). Takes a few seconds; one
   * photo at a time across the server.
   */
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @HttpCode(200)
  @Post('find')
  async find(@CurrentUser('id') userId: string, @Body() dto: FindMatteDto) {
    return { mattes: await this.finding.find(userId, dto.key, dto.model, dto.box) };
  }

  /**
   * Finds a part of a photo that is only on the caller's phone, sent as a
   * small JPEG (board 242). Nothing is kept: the mattes go back to the phone.
   */
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(200)
  @Post('find-local')
  async findLocal(@CurrentUser('id') _userId: string, @Query() query: FindLocalQuery, @Req() request: Request) {
    const box = query.box === undefined ? undefined : query.box.split(',').map(Number);
    const body = await bodyBytes(request, MAX_LOCAL_BYTES);
    return { mattes: await this.finding.findLocal(body, query.model, box) };
  }

  /** The lens this person chose for each camera whose photos name none. */
  @Get('lens-choices')
  async lensChoices(@CurrentUser('id') userId: string) {
    return { choices: await this.edits.lensChoices(userId) };
  }

  /** Keeps (or with `lens: null` forgets) the lens for one camera. */
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @HttpCode(200)
  @Post('lens-choices')
  async saveLensChoice(@CurrentUser('id') userId: string, @Body() dto: SaveLensChoiceDto) {
    return { choice: await this.edits.saveLensChoice(userId, dto.camera, dto.lens, dto.focal ?? null) };
  }

  @HttpCode(204)
  @Delete()
  async reset(@CurrentUser('id') userId: string, @Query() query: PhotoKeyQuery): Promise<void> {
    await this.edits.reset(userId, query.key);
  }

  /** A photo's saved versions. */
  @Get('versions')
  versions(@CurrentUser('id') userId: string, @Query() query: PhotoKeyQuery) {
    return this.edits.versions(userId, query.key);
  }

  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Post('versions')
  addVersion(@CurrentUser('id') userId: string, @Body() dto: AddVersionDto) {
    return this.edits.addVersion(userId, dto.key, dto.name, dto.recipe);
  }

  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Patch('versions/:id')
  updateVersion(
    @CurrentUser('id') userId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateVersionDto,
  ) {
    return this.edits.updateVersion(userId, id, dto);
  }

  @HttpCode(204)
  @Delete('versions/:id')
  async deleteVersion(
    @CurrentUser('id') userId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<void> {
    await this.edits.deleteVersion(userId, id);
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
    // Before storage is asked: moving on to the next photo while this one is
    // still opening is ordinary, and left its read open behind it.
    const gone = clientGone(res);
    const release = await this.slots.take(`user:${userId}`, { waitMs: SOURCE_WAITS_MS, signal: gone });
    if (gone.aborted) {
      release?.();
      return;
    }
    if (!release) throw new HttpException(TOO_MANY_DOWNLOADS_MESSAGE, HttpStatus.TOO_MANY_REQUESTS);
    gone.addEventListener('abort', release);
    let source: Awaited<ReturnType<PhotoEditsService['source']>>;
    try {
      source = await this.edits.source(userId, query.key, gone);
    } catch (err) {
      if (gone.aborted) return;
      throw err;
    }
    const { stream, contentType, size } = source;
    if (gone.aborted) {
      stream.destroy();
      return;
    }
    res.status(200);
    res.setHeader('Content-Type', contentType);
    if (size) res.setHeader('Content-Length', String(size));
    // Signed-in bytes: nothing between here and the app may keep a copy.
    res.setHeader('Cache-Control', 'private, no-store');
    stream.on('error', (err) => {
      this.logger.warn(`Reading ${query.key} for the editor failed: ${String(err)}`);
      res.destroy(err);
    });
    gone.addEventListener('abort', () => stream.destroy());
    stream.pipe(res);
  }
}
