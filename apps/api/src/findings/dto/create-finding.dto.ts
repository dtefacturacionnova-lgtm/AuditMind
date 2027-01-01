import {
  IsString,
  IsOptional,
  IsEnum,
  IsIn,
  IsNumber,
  Min,
  Max,
  IsDecimal,
  MinLength,
  MaxLength,
} from 'class-validator';
import { StrictBoolean } from '../../common/validators/strict-boolean.decorator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { FindingSeverity } from '@prisma/client';
import { Type } from 'class-transformer';

export class CreateFindingDto {
  @ApiProperty({ example: 'Falta de segregación de funciones en cuentas por pagar' })
  @IsString()
  title: string;

  @ApiProperty({ enum: FindingSeverity })
  @IsEnum(FindingSeverity)
  severity: FindingSeverity;

  @ApiProperty()
  @IsString()
  auditId: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  workingPaperId?: string;

  @ApiProperty({ description: 'Condición: lo que encontramos' })
  @IsString()
  condition: string;

  @ApiProperty({ description: 'Criterio: norma o política aplicable' })
  @IsString()
  criteria: string;

  @ApiProperty({ description: 'Causa: por qué ocurre' })
  @IsString()
  cause: string;

  @ApiProperty({ description: 'Efecto: consecuencia del hallazgo' })
  @IsString()
  effect: string;

  @ApiPropertyOptional({ description: 'Riesgo: impacto potencial' })
  @IsOptional()
  @IsString()
  risk?: string;

  @ApiPropertyOptional({ description: 'Recomendación de auditoría' })
  @IsOptional()
  @IsString()
  recommendation?: string;

  @ApiPropertyOptional({ description: 'Monto del efecto económico' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  effectAmount?: number;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @StrictBoolean()
  isMaterial?: boolean;

  @ApiPropertyOptional({ example: 'COSO 2013' })
  @IsOptional()
  @IsString()
  normativeReference?: string;

  @ApiPropertyOptional({ example: 'Principio 10' })
  @IsOptional()
  @IsString()
  normativeArticle?: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @StrictBoolean()
  isRecurring?: boolean;
}

export class UpdateFindingDto {
  @ApiPropertyOptional({ description: 'El texto incorpora una propuesta de IA' })
  @IsOptional()
  @StrictBoolean()
  aiDraftUsed?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  title?: string;

  @ApiPropertyOptional({ enum: FindingSeverity })
  @IsOptional()
  @IsEnum(FindingSeverity)
  severity?: FindingSeverity;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  condition?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  criteria?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  cause?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  effect?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  risk?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  recommendation?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  managementResponse?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  effectAmount?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @StrictBoolean()
  isMaterial?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  normativeReference?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  normativeArticle?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @StrictBoolean()
  isRecurring?: boolean;
}

export class AssignResponsibleDto {
  @ApiProperty()
  @IsString()
  responsibleId: string;

  @ApiProperty({ example: '2026-06-30' })
  @IsString()
  dueDate: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  actionDescription?: string;
}

export class RejectFindingDto {
  @ApiProperty({ description: 'Razón del rechazo con observaciones del revisor' })
  @IsString()
  reason: string;
}

export class CreateActionDto {
  @ApiProperty()
  @IsString()
  description: string;

  @ApiProperty({ example: '2026-06-30' })
  @IsString()
  dueDate: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  responsibleId?: string;

  @ApiPropertyOptional({ minimum: 0, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  progressPct?: number;
}

export class UpdateActionDto {
  @ApiPropertyOptional({ enum: ['PENDING', 'IN_PROGRESS', 'COMPLETED', 'OVERDUE'] })
  @IsOptional()
  @IsIn(['PENDING', 'IN_PROGRESS', 'COMPLETED', 'OVERDUE'])
  status?: string;

  @ApiPropertyOptional({ description: 'Qué se verificó; obligatorio al completar la acción' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  verification?: string;

  @ApiPropertyOptional({ minimum: 0, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  progressPct?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  completionDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  comments?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;
}

export class ReasonDto {
  @ApiProperty({ description: 'Motivo (queda como nota interna del hallazgo)' })
  @IsString()
  @MinLength(10)
  @MaxLength(2000)
  reason: string;
}

export class ManagementResponseDto {
  @ApiProperty()
  @IsString()
  @MinLength(3)
  @MaxLength(5000)
  response: string;
}

export class RecurrenceDto {
  @ApiPropertyOptional({ description: 'Hallazgo de una auditoría anterior; sin él se quita la marca' })
  @IsOptional()
  @IsString()
  previousFindingId?: string | null;
}
