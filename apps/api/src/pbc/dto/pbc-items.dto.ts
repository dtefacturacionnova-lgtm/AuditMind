import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsEnum, IsIn, IsOptional, IsString, MaxLength, MinLength, ValidateNested,
  ValidationOptions, registerDecorator,
} from 'class-validator';
import { PbcItemPriority } from '@prisma/client';
import { PBC_MAX_ITEMS_PER_REQUEST, PBC_MAX_REVIEW_ITEMS, PBC_TEXT_LIMITS } from '../pbc-limits';
import { REVIEW_DECISIONS } from '../pbc-items.util';

/**
 * DTOs de los ítems y paquetes del portal PBC (docs/requerimientos-f2-diseno.md §6.1). Los topes salen de `pbc-limits.ts`.
 * Esto es solo la primera capa: el servicio vuelve a limpiar cada texto con `cleanText` y a comprobar cada fecha (nunca confía en lo que le llegó).
 */

export const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** `AAAA-MM-DD` que existe en el calendario (rechaza 2026-02-31). Se interpreta como día UTC, igual que `dueDate` en el resto del módulo. */
export function isRealIsoDay(v: unknown): v is string {
  if (typeof v !== 'string' || !ISO_DAY.test(v)) return false;
  const d = new Date(`${v}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

export function IsIsoDay(options?: ValidationOptions): PropertyDecorator {
  return (object, propertyName) =>
    registerDecorator({
      name: 'isIsoDay',
      target: object.constructor,
      propertyName: propertyName as string,
      options: { message: 'La fecha debe escribirse AAAA-MM-DD y existir en el calendario.', ...options },
      validator: { validate: (value: unknown) => isRealIsoDay(value) },
    });
}

export const REVIEW_DECISION_LIST = [...REVIEW_DECISIONS];
export const DUE_DATE_SCOPES = ['PACKAGE_ONLY', 'ITEMS_WITH_OLD_DATE', 'ALL_OPEN_ITEMS'] as const;
export type DueDateScope = (typeof DUE_DATE_SCOPES)[number];

/** Un ítem a crear (a mano, desde Excel o al crear el paquete). */
export class CreateItemDto {
  @ApiProperty({ maxLength: PBC_TEXT_LIMITS.title })
  @IsString() @MinLength(1) @MaxLength(PBC_TEXT_LIMITS.title)
  title: string;

  @ApiPropertyOptional({ maxLength: PBC_TEXT_LIMITS.description })
  @IsOptional() @IsString() @MaxLength(PBC_TEXT_LIMITS.description)
  description?: string;

  @ApiPropertyOptional({ maxLength: PBC_TEXT_LIMITS.section })
  @IsOptional() @IsString() @MaxLength(PBC_TEXT_LIMITS.section)
  section?: string;

  @ApiPropertyOptional({ maxLength: PBC_TEXT_LIMITS.code })
  @IsOptional() @IsString() @MaxLength(PBC_TEXT_LIMITS.code)
  code?: string;

  @ApiPropertyOptional({ enum: PbcItemPriority, default: 'MEDIUM' })
  @IsOptional() @IsEnum(PbcItemPriority)
  priority?: PbcItemPriority;

  @ApiPropertyOptional({ example: '2026-06-30', description: 'AAAA-MM-DD. Si falta, la fecha general del paquete.' })
  @IsOptional() @IsIsoDay()
  dueDate?: string;
}

export class AddItemsDto {
  @ApiProperty({ type: [CreateItemDto] })
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(PBC_MAX_ITEMS_PER_REQUEST)
  @ValidateNested({ each: true }) @Type(() => CreateItemDto)
  items: CreateItemDto[];

  /** `TEMPLATE` solo se asigna por `apply-template`; `LEGACY` nunca. */
  @ApiPropertyOptional({ enum: ['MANUAL', 'IMPORT'], default: 'MANUAL' })
  @IsOptional() @IsIn(['MANUAL', 'IMPORT'])
  origin?: 'MANUAL' | 'IMPORT';
}

export class UpdateItemDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MinLength(1) @MaxLength(PBC_TEXT_LIMITS.title)
  title?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(PBC_TEXT_LIMITS.description)
  description?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(PBC_TEXT_LIMITS.section)
  section?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(PBC_TEXT_LIMITS.code)
  code?: string;

  @ApiPropertyOptional({ enum: PbcItemPriority }) @IsOptional() @IsEnum(PbcItemPriority)
  priority?: PbcItemPriority;

  @ApiPropertyOptional({ example: '2026-06-30' }) @IsOptional() @IsIsoDay()
  dueDate?: string;
}

export class ReorderItemsDto {
  @ApiProperty({ type: [String], description: 'TODOS los ids de ítems del paquete, en el orden nuevo.' })
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(PBC_MAX_ITEMS_PER_REQUEST) @ArrayUnique()
  @IsString({ each: true }) @MaxLength(PBC_TEXT_LIMITS.itemId, { each: true })
  itemIds: string[];
}

export class ReviewItemsDto {
  @ApiProperty({ type: [String] })
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(PBC_MAX_REVIEW_ITEMS) @ArrayUnique()
  @IsString({ each: true }) @MaxLength(PBC_TEXT_LIMITS.itemId, { each: true })
  itemIds: string[];

  @ApiProperty({ enum: REVIEW_DECISION_LIST })
  @IsIn(REVIEW_DECISION_LIST)
  decision: 'ACCEPT' | 'REJECT' | 'NOT_APPLICABLE' | 'REOPEN';

  @ApiPropertyOptional({ maxLength: PBC_TEXT_LIMITS.reason, description: 'Obligatorio salvo al aceptar.' })
  @IsOptional() @IsString() @MaxLength(PBC_TEXT_LIMITS.reason)
  reason?: string;

  @ApiPropertyOptional({ example: '2026-07-15', description: 'Solo al rechazar: nueva fecha límite de los ítems rechazados.' })
  @IsOptional() @IsIsoDay()
  newDueDate?: string;
}

export class UpdatePackageDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MinLength(1) @MaxLength(PBC_TEXT_LIMITS.title)
  title?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(PBC_TEXT_LIMITS.description)
  description?: string;

  @ApiPropertyOptional({ example: '2026-06-30' }) @IsOptional() @IsIsoDay()
  dueDate?: string;

  @ApiPropertyOptional({ enum: DUE_DATE_SCOPES, default: 'ITEMS_WITH_OLD_DATE' })
  @IsOptional() @IsIn([...DUE_DATE_SCOPES])
  dueDateScope?: DueDateScope;
}

export class ApplyTemplateDto {
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(PBC_TEXT_LIMITS.itemId)
  templateId: string;
}

/** Mensaje del equipo en el hilo de UN ítem. A propósito sin `attachmentUrls`: los archivos del equipo no se adjuntan a los ítems. */
export class AddItemMessageDto {
  @ApiProperty({ maxLength: 5000 })
  @IsString() @MinLength(1) @MaxLength(5000)
  content: string;
}

// ── Portal (los usa el paso P5; viven aquí para que un solo archivo tenga los DTO de F2) ──────────────────────────────
export class PortalDeliverDto {
  @ApiPropertyOptional({ maxLength: PBC_TEXT_LIMITS.note })
  @IsOptional() @IsString() @MaxLength(PBC_TEXT_LIMITS.note)
  note?: string;
}

export class PortalDoneDto {
  @ApiPropertyOptional({ maxLength: PBC_TEXT_LIMITS.note, description: 'Obligatoria si aún hay ítems que esperan al auditado.' })
  @IsOptional() @IsString() @MaxLength(PBC_TEXT_LIMITS.note)
  note?: string;
}
