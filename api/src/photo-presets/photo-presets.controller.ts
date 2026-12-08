import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { CurrentUser } from '../auth/current-user.decorator';
import { MAX_IMPORT, PhotoPresetsService } from './photo-presets.service';

class PresetDto {
  @IsString() @MaxLength(400) name!: string;
  @IsString() @MaxLength(400) group!: string;
  @IsObject() settings!: Record<string, unknown>;
  @IsOptional() @IsObject() source?: Record<string, unknown>;
}

class ImportPresetsDto {
  @IsArray()
  @ArrayMaxSize(MAX_IMPORT)
  @ValidateNested({ each: true })
  @Type(() => PresetDto)
  presets!: PresetDto[];
}

class UpdatePresetDto {
  @IsOptional() @IsString() @MaxLength(400) name?: string;
  @IsOptional() @IsString() @MaxLength(400) group?: string;
  @IsOptional() @IsObject() settings?: Record<string, unknown>;
}

class DeletePresetsDto {
  @IsArray() @ArrayMaxSize(MAX_IMPORT * 2) @IsUUID('all', { each: true }) ids!: string[];
}

/** The photo editor's presets. See migrations/129_photo_presets.sql. */
@Controller('photo-presets')
export class PhotoPresetsController {
  constructor(private readonly presets: PhotoPresetsService) {}

  @Get()
  list(@CurrentUser('id') userId: string) {
    return this.presets.list(userId);
  }

  @HttpCode(201)
  @Post()
  create(@CurrentUser('id') userId: string, @Body() dto: PresetDto) {
    return this.presets.create(userId, dto);
  }

  /** A pack of presets read from Lightroom files on the person's computer. */
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @HttpCode(201)
  @Post('import')
  import(@CurrentUser('id') userId: string, @Body() dto: ImportPresetsDto) {
    return this.presets.createMany(userId, dto.presets);
  }

  /** Several at once, as deleting a group does. */
  @HttpCode(200)
  @Post('delete')
  removeMany(@CurrentUser('id') userId: string, @Body() dto: DeletePresetsDto) {
    return this.presets.remove(userId, dto.ids);
  }

  @Patch(':id')
  update(
    @CurrentUser('id') userId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdatePresetDto,
  ) {
    return this.presets.update(userId, id, dto);
  }

  @HttpCode(204)
  @Delete(':id')
  async remove(
    @CurrentUser('id') userId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<void> {
    await this.presets.remove(userId, [id]);
  }
}
