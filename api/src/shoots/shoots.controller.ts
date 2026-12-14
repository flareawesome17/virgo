import { Body, Controller, Delete, Get, Param, ParseIntPipe, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { CurrentUser } from '../auth/current-user.decorator';
import { MAX_ITEMS_PER_CALL, MAX_MATTE_KEYS, ShootsService } from './shoots.service';

class CreateShootDto {
  @IsString() @MaxLength(200) name!: string;
  @IsOptional() @IsString() @MaxLength(100) computer?: string;
  @IsOptional() @IsBoolean() findMattes?: boolean;
}

class UpdateShootDto {
  @IsOptional() @IsString() @MaxLength(200) name?: string;
  @IsOptional() @IsString() @MaxLength(100) computer?: string;
  @IsOptional() @IsBoolean() findMattes?: boolean;
}

class ShootItemDto {
  @Type(() => Number) @IsInt() @Min(1) localId!: number;
  @IsString() @MaxLength(1024) key!: string;
  @IsString() @MaxLength(255) name!: string;
  @IsOptional() @IsString() @MaxLength(40) taken?: string | null;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(99_999) width?: number | null;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(99_999) height?: number | null;
  @IsOptional() @Type(() => Number) @IsInt() @Min(-1) @Max(1) flag?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(5) rating?: number;
}

class PutItemsDto {
  @IsArray()
  @ArrayMaxSize(MAX_ITEMS_PER_CALL)
  @ValidateNested({ each: true })
  @Type(() => ShootItemDto)
  items!: ShootItemDto[];
}

class RemoveItemsDto {
  @IsArray()
  @ArrayMaxSize(MAX_ITEMS_PER_CALL)
  @Type(() => Number)
  @IsInt({ each: true })
  @Min(1, { each: true })
  localIds!: number[];
}

class MattesDto {
  @IsArray()
  @ArrayMaxSize(MAX_MATTE_KEYS)
  @IsString({ each: true })
  @MaxLength(1024, { each: true })
  keys!: string[];
}

class MarksDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(-1) @Max(1) flag?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(5) rating?: number;
}

class ChangesQuery {
  @IsOptional() @IsString() @MaxLength(40) since?: string;
}

/**
 * From the computer: desktop Library shoots also edited on the phone
 * (phone editor round 2, part 4). The copies' edits go through /photo-edits.
 */
@Controller('shoots')
export class ShootsController {
  constructor(private readonly shoots: ShootsService) {}

  @Get()
  list(@CurrentUser('id') userId: string) {
    return this.shoots.list(userId);
  }

  @Post()
  create(@CurrentUser('id') userId: string, @Body() dto: CreateShootDto) {
    return this.shoots.create(userId, dto);
  }

  @Patch(':id')
  update(@CurrentUser('id') userId: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateShootDto) {
    return this.shoots.update(userId, id, dto);
  }

  @Delete(':id')
  remove(@CurrentUser('id') userId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.shoots.remove(userId, id);
  }

  @Get(':id/items')
  items(@CurrentUser('id') userId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.shoots.items(userId, id);
  }

  @Post(':id/items')
  putItems(@CurrentUser('id') userId: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PutItemsDto) {
    return this.shoots.putItems(userId, id, dto.items);
  }

  /** What the computer found for some copies, for the phone to keep (Subject, Sky and People offline). */
  @Post(':id/mattes')
  mattes(@CurrentUser('id') userId: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: MattesDto) {
    return this.shoots.mattes(userId, id, dto.keys);
  }

  @Post(':id/items/remove')
  removeItems(@CurrentUser('id') userId: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RemoveItemsDto) {
    return this.shoots.removeItems(userId, id, dto.localIds);
  }

  @Patch(':id/items/:localId')
  setMarks(
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('localId', ParseIntPipe) localId: number,
    @Body() dto: MarksDto,
  ) {
    return this.shoots.setMarks(userId, id, localId, dto);
  }

  @Get(':id/changes')
  changes(@CurrentUser('id') userId: string, @Param('id', ParseUUIDPipe) id: string, @Query() query: ChangesQuery) {
    return this.shoots.changes(userId, id, query.since ?? null);
  }
}
