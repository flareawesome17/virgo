import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Logger,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Type } from 'class-transformer';
import {
  Allow,
  ArrayMaxSize,
  IsArray,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import type { Response } from 'express';
import { CurrentUser } from '../auth/current-user.decorator';
import { MAX_LOOKUP_KEYS, MAX_PASTE, PhotoEditsService } from './photo-edits.service';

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
