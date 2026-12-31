import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsOptional, IsString, MaxLength } from 'class-validator';

export class YearPictureDto {
  /** Up to five of the person's own album photographs, in the order chosen. */
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(5)
  @ArrayUnique()
  @IsString({ each: true })
  @MaxLength(512, { each: true })
  fileKeys!: string[];
}

export class ShareYearDto extends YearPictureDto {
  @IsOptional()
  @IsString()
  @MaxLength(2200)
  caption?: string;
}
