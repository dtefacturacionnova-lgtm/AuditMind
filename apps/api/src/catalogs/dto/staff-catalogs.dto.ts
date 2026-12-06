import { IsString, IsOptional, IsInt, Min, MaxLength, Matches, MinLength } from 'class-validator';
import { StrictBoolean } from '../../common/validators/strict-boolean.decorator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateJobPositionDto {
  @ApiProperty({ example: 'Supervisor(a) de Auditoría' })
  @IsString() @MinLength(2) @MaxLength(80)
  name: string;

  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0)
  sortOrder?: number;
}

export class UpdateJobPositionDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MinLength(2) @MaxLength(80)
  name?: string;

  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0)
  sortOrder?: number;

  @ApiPropertyOptional() @IsOptional() @StrictBoolean()
  active?: boolean;
}

export class CreateCostCenterDto {
  @ApiProperty({ example: 'AUD-EXT', description: 'Código corto y estable (letras, números, guion).' })
  @IsString() @MaxLength(20) @Matches(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, { message: 'El código solo admite letras, números, punto, guion y guion bajo.' })
  code: string;

  @ApiProperty({ example: 'Auditoría Externa' })
  @IsString() @MinLength(2) @MaxLength(80)
  name: string;

  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0)
  sortOrder?: number;
}

export class UpdateCostCenterDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(20) @Matches(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, { message: 'El código solo admite letras, números, punto, guion y guion bajo.' })
  code?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @MinLength(2) @MaxLength(80)
  name?: string;

  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0)
  sortOrder?: number;

  @ApiPropertyOptional() @IsOptional() @StrictBoolean()
  active?: boolean;
}

/** Cargo y centro de costo VIGENTES de una persona. `null` los quita; omitir el campo lo deja como está. */
export class UpdateUserAssignmentDto {
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsString()
  jobPositionId?: string | null;

  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsString()
  costCenterId?: string | null;
}
