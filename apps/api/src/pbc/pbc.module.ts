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

// ConfigService, PrismaService y EmailService son globales; ThrottlerModule también (app.module.ts).
// SignaturesModule aporta la cadena de defensa de archivos (antivirus, copia limpia, Storage privado) que el portal reutiliza.
@Module({
  imports: [SignaturesModule],
  controllers: [PbcController, PbcPortalController],
  providers: [PbcService, PbcPortalService, PbcFilesService, PbcFilesScheduler, PbcNotifierService, PbcRemindersScheduler, PublicThrottlerGuard],
  exports: [PbcService],
})
export class PbcModule {}
