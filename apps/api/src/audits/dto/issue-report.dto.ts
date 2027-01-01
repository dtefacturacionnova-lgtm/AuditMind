import { IsDateString, IsEnum, IsOptional } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AuditOpinion } from '@prisma/client';

export class IssueReportDto {
  @ApiProperty({ example: '2027-01-15', description: 'Fecha que lleva el informe' })
  @IsDateString()
  issuanceDate!: string;

  @ApiPropertyOptional({ enum: AuditOpinion, description: 'Sin enviarla, se conserva la que tenga (o la del dictamen firmado)' })
  @IsOptional()
  @IsEnum(AuditOpinion)
  opinion?: AuditOpinion;
}
