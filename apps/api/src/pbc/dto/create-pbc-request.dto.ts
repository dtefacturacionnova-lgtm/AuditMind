import {
  IsString,
  IsOptional,
  IsDateString,
  IsEmail,
  IsArray,
  ArrayMaxSize,
  MaxLength,
  MinLength,
} from 'class-validator';
import { StrictBoolean } from '../../common/validators/strict-boolean.decorator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreatePbcRequestDto {
  @ApiProperty({ example: 'audit-cuid-here' })
  @IsString()
  auditId: string;

  @ApiProperty({ example: 'Estados financieros del período 2025' })
  @IsString()
  title: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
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
