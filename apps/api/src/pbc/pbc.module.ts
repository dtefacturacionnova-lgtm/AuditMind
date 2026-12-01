import { Module } from '@nestjs/common';
import { PublicThrottlerGuard } from '../signatures/public-throttle';
import { SignaturesModule } from '../signatures/signatures.module';
import { PbcController } from './pbc.controller';
import { PbcPortalController } from './pbc-portal.controller';
import { PbcService } from './pbc.service';
import { PbcPortalService } from './pbc-portal.service';
import { PbcFilesService } from './pbc-files.service';
import { PbcFilesScheduler } from './pbc-files.scheduler';
import { PbcNotifierService } from './pbc-notifier.service';
import { PbcRemindersScheduler } from './pbc-reminders.scheduler';
import { PbcEventsService } from './pbc-events.service';
import { PbcItemsService } from './pbc-items.service';
import { PbcExcelService } from './pbc-excel.service';
import { PbcTemplatesController } from './pbc-templates.controller';
import { PbcTemplatesService } from './pbc-templates.service';

// ConfigService, PrismaService y EmailService son globales; ThrottlerModule también (app.module.ts).
// SignaturesModule aporta la cadena de defensa de archivos (antivirus, copia limpia, Storage privado) que el portal reutiliza.
@Module({
  imports: [SignaturesModule],
  controllers: [PbcController, PbcPortalController, PbcTemplatesController],
  providers: [
    PbcService, PbcItemsService, PbcEventsService, PbcExcelService, PbcTemplatesService, PbcPortalService, PbcFilesService, PbcFilesScheduler, PbcNotifierService, PbcRemindersScheduler,
    PublicThrottlerGuard,
  ],
  // Los servicios nuevos se exportan: el portal (P5), los avisos (P7), las plantillas (P8) y Excel (P9) los usan.
  exports: [PbcService, PbcItemsService, PbcEventsService],
})
export class PbcModule {}
