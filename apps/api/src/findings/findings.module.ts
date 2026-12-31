import { Module } from '@nestjs/common';
import { FindingsController } from './findings.controller';
import { FindingsService } from './findings.service';
import { FindingsOverdueScheduler } from './findings-overdue.scheduler';

@Module({
  controllers: [FindingsController],
  providers: [FindingsService, FindingsOverdueScheduler],
  exports: [FindingsService],
})
export class FindingsModule {}
