import { Global, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import { EmailService } from '../email/email.service';
import { PdfService } from '../pdf/pdf.service';
import { PrismaService } from '../prisma/prisma.service';
import { PublicThrottlerGuard } from '../signatures/public-throttle';
import { PbcController } from './pbc.controller';
import { PbcModule } from './pbc.module';
import { PbcPortalController } from './pbc-portal.controller';
import { PbcService } from './pbc.service';
import { PbcFilesService } from './pbc-files.service';
import { PbcFilesScheduler } from './pbc-files.scheduler';

// En la aplicación real estos vienen de módulos @Global (PrismaModule, PdfModule y EmailModule), igual que ConfigModule y ThrottlerModule.
// PdfService lo necesita SignaturesModule, que el portal importa para la cadena de defensa de archivos.
@Global()
@Module({
  providers: [{ provide: PrismaService, useValue: {} }, { provide: PdfService, useValue: {} }, { provide: EmailService, useValue: {} }],
  exports: [PrismaService, PdfService, EmailService],
})
class FakeGlobalsModule {}

describe('PbcModule (inyección de dependencias)', () => {
  it('se arma con la misma configuración global de AppModule: un proveedor faltante tumbaría el arranque de la API', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
        ThrottlerModule.forRoot([{ name: 'default', ttl: 60_000, limit: 120 }]),
        FakeGlobalsModule,
        PbcModule,
      ],
    }).compile();

    expect(moduleRef.get(PbcService)).toBeInstanceOf(PbcService);
    expect(moduleRef.get(PublicThrottlerGuard)).toBeInstanceOf(PublicThrottlerGuard);
    expect(moduleRef.get(PbcController)).toBeInstanceOf(PbcController);
    expect(moduleRef.get(PbcPortalController)).toBeInstanceOf(PbcPortalController);
    expect(moduleRef.get(PbcFilesService)).toBeInstanceOf(PbcFilesService);
    expect(moduleRef.get(PbcFilesScheduler)).toBeInstanceOf(PbcFilesScheduler);
    await moduleRef.close();
  });
});
