import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AuditType, PbcItemPriority } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, IsArray, IsEnum, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength, ValidateNested,
} from 'class-validator';
import { StrictBoolean } from '../../common/validators/strict-boolean.decorator';
import { PBC_TEMPLATE_LIMITS, PBC_TEXT_LIMITS } from '../pbc-limits';

/**
 * DTOs de las plantillas de requerimientos de la organización (docs/requerimientos-f2-diseno.md, §6.1 y §6.3).
 * La validación de forma vive aquí; la limpieza del texto (`cleanText`: control, bidi, NFC, recorte) y la regla «título con contenido» las aplica el servicio,
 * porque un título de puros espacios pasa `@MinLength(1)` y solo se detecta después de limpiar.
 */

/** Ítem de una plantilla: como `CreateItemDto` pero sin fecha; el plazo es relativo a la fecha del paquete (`dueOffsetDays`). */
export class TemplateItemDto {
  @ApiPropertyOptional({ description: 'Solo en `PUT items`: id de un ítem EXISTENTE de esta misma plantilla (se actualiza). Sin id = ítem nuevo.' })
  @IsOptional()
  @IsString()
  @MaxLength(PBC_TEXT_LIMITS.itemId)
  id?: string;

  @ApiProperty({ maxLength: PBC_TEXT_LIMITS.title })
  @IsString()
  @MinLength(1)
  @MaxLength(PBC_TEXT_LIMITS.title)
  title: string;

  @ApiPropertyOptional({ maxLength: PBC_TEXT_LIMITS.description })
  @IsOptional()
  @IsString()
  @MaxLength(PBC_TEXT_LIMITS.description)
  description?: string;

  @ApiPropertyOptional({ maxLength: PBC_TEXT_LIMITS.section })
  @IsOptional()
  @IsString()
  @MaxLength(PBC_TEXT_LIMITS.section)
  section?: string;

  @ApiPropertyOptional({ maxLength: PBC_TEXT_LIMITS.code })
  @IsOptional()
  @IsString()
  @MaxLength(PBC_TEXT_LIMITS.code)
  code?: string;

  @ApiPropertyOptional({ enum: PbcItemPriority, default: PbcItemPriority.MEDIUM })
  @IsOptional()
  @IsEnum(PbcItemPriority)
  priority?: PbcItemPriority;

  @ApiPropertyOptional({ description: 'Días respecto de la fecha del paquete (negativo = antes). Sin valor = la fecha del paquete.', minimum: -365, maximum: 365 })
  @IsOptional()
  @IsInt()
  @Min(PBC_TEMPLATE_LIMITS.minDueOffsetDays)
  @Max(PBC_TEMPLATE_LIMITS.maxDueOffsetDays)
  dueOffsetDays?: number | null;
}

/** Metadatos de la plantilla (los comparten alta y modificación). */
class PbcTemplateMetaDto {
  @ApiPropertyOptional({ maxLength: PBC_TEXT_LIMITS.templateDescription })
  @IsOptional()
  @IsString()
  @MaxLength(PBC_TEXT_LIMITS.templateDescription)
  description?: string | null;

  @ApiPropertyOptional({ enum: AuditType, isArray: true, description: 'Vacío = sirve para cualquier tipo de auditoría' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(PBC_TEMPLATE_LIMITS.maxAuditTypes)
  @IsEnum(AuditType, { each: true })
  auditTypes?: AuditType[];

  @ApiPropertyOptional({ type: [String], description: 'Vacío = cualquier subtipo' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(PBC_TEMPLATE_LIMITS.maxSubtypes)
  @IsString({ each: true })
  @MaxLength(PBC_TEMPLATE_LIMITS.maxSubtypeLength, { each: true })
  subtypes?: string[];
}

export class CreatePbcTemplateDto extends PbcTemplateMetaDto {
  @ApiProperty({ maxLength: PBC_TEXT_LIMITS.templateName })
  @IsString()
  @MinLength(1)
  @MaxLength(PBC_TEXT_LIMITS.templateName)
  name: string;

  @ApiPropertyOptional({ type: [TemplateItemDto], description: 'Sin ítems = plantilla en blanco' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(PBC_TEMPLATE_LIMITS.maxItems)
  @ValidateNested({ each: true })
  @Type(() => TemplateItemDto)
  items?: TemplateItemDto[];
}

export class UpdatePbcTemplateDto extends PbcTemplateMetaDto {
  @ApiPropertyOptional({ maxLength: PBC_TEXT_LIMITS.templateName })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(PBC_TEXT_LIMITS.templateName)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @StrictBoolean()
  active?: boolean;
}

export class ReplaceTemplateItemsDto {
  @ApiProperty({ type: [TemplateItemDto] })
  @IsArray()
  @ArrayMaxSize(PBC_TEMPLATE_LIMITS.maxItems)
  @ValidateNested({ each: true })
  @Type(() => TemplateItemDto)
  items: TemplateItemDto[];
}

export class TemplateFromPackageDto {
  @ApiProperty({ maxLength: PBC_TEXT_LIMITS.templateName })
  @IsString()
  @MinLength(1)
  @MaxLength(PBC_TEXT_LIMITS.templateName)
  name: string;
}

export class ListPbcTemplatesQueryDto {
  @ApiPropertyOptional({ enum: AuditType })
  @IsOptional()
  @IsEnum(AuditType)
  auditType?: AuditType;

  @ApiPropertyOptional({ maxLength: PBC_TEMPLATE_LIMITS.maxSubtypeLength })
  @IsOptional()
  @IsString()
  @MaxLength(PBC_TEMPLATE_LIMITS.maxSubtypeLength)
  subtype?: string;

  @ApiPropertyOptional({ default: false, description: 'Incluir las plantillas desactivadas (pantalla de administración)' })
  @IsOptional()
  @StrictBoolean()
  includeInactive?: boolean;
}
