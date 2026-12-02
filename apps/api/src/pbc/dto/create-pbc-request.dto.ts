import {
  IsString,
  IsOptional,
  IsDateString,
  IsEmail,
  IsArray,
  ArrayMaxSize,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { StrictBoolean } from '../../common/validators/strict-boolean.decorator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PBC_MAX_ITEMS_PER_REQUEST, PBC_TEXT_LIMITS } from '../pbc-limits';
import { CreateItemDto } from './pbc-items.dto';

export class CreatePbcRequestDto {
  @ApiProperty({ example: 'audit-cuid-here' })
  @IsString()
  auditId: string;

  @ApiProperty({ example: 'Estados financieros del período 2025' })
  @IsString()
  @MinLength(1)
  @MaxLength(PBC_TEXT_LIMITS.title)
  title: string;

  @ApiPropertyOptional({ description: 'Con un solo pedido es el detalle de ese pedido; con plantilla o ítems, las instrucciones generales del paquete.' })
  @IsOptional()
  @IsString()
  @MaxLength(PBC_TEXT_LIMITS.description)
  description?: string;

  @ApiProperty({ example: 'contacto@empresa.cl' })
  @IsEmail()
  assignedToEmail: string;

  @ApiPropertyOptional({ example: 'María González' })
  @IsOptional()
  @IsString()
  assignedToName?: string;

  @ApiProperty({ example: '2026-06-30' })
  @IsDateString()
  dueDate: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @StrictBoolean()
  isConfidential?: boolean;

  @ApiPropertyOptional({ default: false, description: 'Enviar ahora al auditado el correo con el enlace del portal' })
  @IsOptional()
  @StrictBoolean()
  sendInvite?: boolean;

  @ApiPropertyOptional({ default: true, description: 'El auditado recibe por correo las respuestas del equipo y los recordatorios de vencimiento' })
  @IsOptional()
  @StrictBoolean()
  clientNoticesEnabled?: boolean;

  /**
   * F2: ítems del paquete. Si no vienen ni `items` ni `templateId`, el paquete nace con UN ítem (título, descripción y fecha del paquete: lo que hace hoy el
   * formulario). `items: []` explícito crea un paquete vacío. Con `templateId` (de la organización, activa) se copian sus ítems primero.
   */
  @ApiPropertyOptional({ type: [CreateItemDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(PBC_MAX_ITEMS_PER_REQUEST)
  @ValidateNested({ each: true })
  @Type(() => CreateItemDto)
  items?: CreateItemDto[];

  @ApiPropertyOptional({ description: 'Plantilla de la organización de la que se copian los ítems' })
  @IsOptional()
  @IsString()
  @MaxLength(PBC_TEXT_LIMITS.itemId)
  templateId?: string;
}

// Lo que escribe el auditado en el portal PÚBLICO: se acota el tamaño de todo (sin login, cualquiera con el enlace puede enviar).
// Los archivos ya NO viajan como nombres ni enlaces escritos a mano: se suben por `POST /pbc-portal/files` (tipo real, antivirus, copia limpia)
// y aquí solo se nombran por su id (docs/requerimientos-informacion-cliente-propuesta.md, fase 0).
export class AddPortalMessageDto {
  @ApiProperty({ maxLength: 5000 })
  @IsString()
  @MinLength(1)
  @MaxLength(5000)
  content: string;

  @ApiPropertyOptional({ type: [String], description: 'Ids de archivos ya subidos por el portal y aún sin enviar' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  fileIds?: string[];
}

export class SubmitPortalDto {
  @ApiPropertyOptional({ maxLength: 5000 })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  auditeeNotes?: string;
}

export class AddAuditorMessageDto {
  @ApiProperty()
  @IsString()
  content: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  attachmentUrls?: string[];
}
