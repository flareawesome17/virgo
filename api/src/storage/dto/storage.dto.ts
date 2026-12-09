import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  ALLOWED_CONTENT_TYPES,
  HANDOFF_MAX_FILES,
  MAX_UPLOAD_BYTES,
  MULTIPART_MAX_BYTES,
  MULTIPART_MAX_PARTS,
  MULTIPART_PART_BYTES,
  UPLOAD_SCOPES,
} from '../storage.config';
import { UPLOAD_CHECK_MAX_FILES } from '../upload-dedup';

/**
 * The largest modified time accepted, in epoch milliseconds: the year 2200.
 * A sanity bound for validation only; what is believed is narrower
 * (`sourceModifiedAt`), and anything past it is stored as unknown.
 */
const UPLOAD_LAST_MODIFIED_MAX = Date.UTC(2200, 0, 1);

export class CreateUploadUrlDto {
  @IsIn(ALLOWED_CONTENT_TYPES as unknown as string[], {
    message: 'Unsupported content type',
  })
  contentType!: string;

  @IsIn(UPLOAD_SCOPES as unknown as string[])
  scope!: (typeof UPLOAD_SCOPES)[number];

  /**
   * Required, not optional: the size is baked into the presigned signature, so
   * the client cannot exceed what it declares here.
   */
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_UPLOAD_BYTES)
  contentLength!: number;

  /**
   * The album this upload is for, when it is for one.
   *
   * An upload into someone else's album is stored against that album's
   * owner, so it has to fit in their storage, not the uploader's. Without the
   * album the ticket could only check the uploader — a collaborator on a full
   * free plan was refused room in an album whose owner had plenty, and one
   * with room could fill the owner's. Optional, because apps already
   * installed do not send it; they get the check they always had.
   */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  albumId?: string;
}

/** Begins a multipart upload: the same facts as a single PUT, up to a higher ceiling. */
export class StartMultipartDto {
  @IsIn(ALLOWED_CONTENT_TYPES as unknown as string[], {
    message: 'Unsupported content type',
  })
  contentType!: string;

  @IsIn(UPLOAD_SCOPES as unknown as string[])
  scope!: (typeof UPLOAD_SCOPES)[number];

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MULTIPART_MAX_BYTES)
  contentLength!: number;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  albumId?: string;
}

export class MultipartRefDto {
  @IsString()
  @MaxLength(1024)
  key!: string;

  @IsString()
  @MaxLength(1024)
  uploadId!: string;
}

export class PartUrlDto extends MultipartRefDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MULTIPART_MAX_PARTS)
  partNumber!: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MULTIPART_PART_BYTES)
  contentLength!: number;
}

export class CompletedPartDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MULTIPART_MAX_PARTS)
  partNumber!: number;

  @IsString()
  @MaxLength(256)
  etag!: string;
}

export class CompleteMultipartDto extends MultipartRefDto {
  @IsArray()
  @ArrayMaxSize(MULTIPART_MAX_PARTS)
  @ValidateNested({ each: true })
  @Type(() => CompletedPartDto)
  parts!: CompletedPartDto[];

  @IsOptional()
  @IsString()
  @MaxLength(64)
  albumId?: string;
}

export class ObjectKeyDto {
  @IsString()
  @MaxLength(1024)
  key!: string;
}

/** Save in the photo editor: `upload` takes the place of the album photo `key`. */
export class ReplacePhotoDto extends ObjectKeyDto {
  @IsString()
  @MaxLength(1024)
  upload!: string;
}

export class ConfirmUploadDto extends ObjectKeyDto {
  /** Links the stored object to an album so album screens can list it. */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  albumId?: string;

  /** Original device filename; optional for already-released clients. */
  @IsOptional()
  @IsString()
  @MaxLength(255)
  originalName?: string;

  /**
   * The file's own modified time, epoch milliseconds, as the device reports it
   * (File.lastModified). Recorded so a later re-upload of the same file can be
   * told from a different one of the same name and size (upload-dedup.ts).
   * Optional: the phone cannot report it, and installed apps do not send it.
   */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(UPLOAD_LAST_MODIFIED_MAX)
  lastModified?: number;
}

/** One file of a batch about to be uploaded, as the device describes it. */
export class UploadCheckFileDto {
  /** Cleaned to what confirm stores (no folder, no control characters) before comparing. */
  @IsString()
  @MaxLength(1024)
  name!: string;

  /**
   * Not held to the upload ceiling: a file too large to upload is refused by
   * the upload, and refusing the check over it would leave the rest of its
   * batch unchecked. It simply matches nothing.
   */
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  size!: number;

  /** Epoch milliseconds, when the device knows it. See ConfirmUploadDto.lastModified. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(UPLOAD_LAST_MODIFIED_MAX)
  lastModified?: number;
}

/**
 * Which of these files the album already holds. Asked once per batch, before
 * it starts; a larger drop asks in pieces of UPLOAD_CHECK_MAX_FILES.
 */
export class CheckUploadsDto {
  @IsString()
  @MaxLength(64)
  albumId!: string;

  @IsArray()
  @ArrayMaxSize(UPLOAD_CHECK_MAX_FILES)
  @ValidateNested({ each: true })
  @Type(() => UploadCheckFileDto)
  files!: UploadCheckFileDto[];
}

/** Several objects at once — deleting a selection. */
export class ObjectKeysDto {
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(500)
  @IsString({ each: true })
  @MaxLength(1024, { each: true })
  keys!: string[];
}

/**
 * A selection from one album, to download as a zip — its first 500 files.
 * A larger selection adds the rest to the ticket 500 at a time; see
 * StorageService.extendZipTicket.
 */
export class ZipSelectionDto extends ObjectKeysDto {
  @IsString()
  @MaxLength(64)
  albumId!: string;
}

export class AttachToAlbumDto {
  @IsArray()
  @ArrayMaxSize(500)
  @IsString({ each: true })
  @MaxLength(1024, { each: true })
  keys!: string[];

  @IsString()
  @MaxLength(64)
  albumId!: string;
}

/**
 * Wiping is irreversible, so the client has to say so explicitly. This is not
 * a security control — it stops a stray POST from emptying someone's bucket.
 */
export class WipeStorageDto {
  @IsIn(['DELETE'], { message: 'Confirmation text does not match' })
  confirm!: string;
}

export class ListFilesDto {
  @IsOptional()
  @IsString()
  @MaxLength(64)
  albumId?: string;

  @IsOptional()
  @IsIn(['image', 'video', 'audio', 'other'])
  kind?: 'image' | 'video' | 'audio' | 'other';

  /** By capture time. Newest first when omitted, which is what it always was. */
  @IsOptional()
  @IsIn(['newest', 'oldest'])
  order?: 'newest' | 'oldest';

  /** A section id, or `none` for files in no section. Needs `albumId`. */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  section?: string;

  /** `true` for only what the client picked. Needs `albumId`. */
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  picked?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(2048)
  cursor?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  // Accepted up to the legacy ceiling so existing unassigned-file clients do
  // not fail validation; paged album listings clamp this to 100 internally.
  @Max(500)
  limit?: number;
}

/** One file of a background-upload batch (docs/BACKGROUND_UPLOADS.md). */
export class HandoffFileDto {
  @IsIn(ALLOWED_CONTENT_TYPES as unknown as string[], {
    message: 'Unsupported content type',
  })
  contentType!: string;

  /** Signed into every URL, so no more than this can be sent. */
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MULTIPART_MAX_BYTES)
  contentLength!: number;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  originalName?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(UPLOAD_LAST_MODIFIED_MAX)
  lastModified?: number;
}

export class CreateHandoffsDto {
  /** Always an album: a background upload is only ever into one. */
  @IsString()
  @MaxLength(64)
  albumId!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(HANDOFF_MAX_FILES)
  @ValidateNested({ each: true })
  @Type(() => HandoffFileDto)
  files!: HandoffFileDto[];
}

/** Handed-over files by key, for finishing or cancelling them. */
export class HandoffKeysDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(HANDOFF_MAX_FILES)
  @ArrayUnique()
  @IsString({ each: true })
  @MaxLength(512, { each: true })
  keys!: string[];
}
