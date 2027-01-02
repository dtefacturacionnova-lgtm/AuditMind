import { Module } from '@nestjs/common';
import { AuditProceduresController } from './audit-procedures.controller';
import { AuditProceduresService } from './audit-procedures.service';
import { AiModule } from '../ai/ai.module';
import { WorkingPapersModule } from '../working-papers/working-papers.module';

@Module({
  imports:     [AiModule, WorkingPapersModule], // normativa (RAG) para sugerir procedimientos con el contexto del papel
  controllers: [AuditProceduresController],
  providers:   [AuditProceduresService],
  exports:     [AuditProceduresService],
})
export class AuditProceduresModule {}
