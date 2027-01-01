import { Module, MiddlewareConsumer, RequestMethod } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { ScheduleModule } from '@nestjs/schedule';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { StorageUrlService } from './common/storage/storage-url.service';
import { StorageUrlInterceptor } from './common/storage/storage-url.interceptor';
import { PrismaModule } from './prisma/prisma.module';
import { AuthModule } from './auth/auth.module';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { RolesGuard } from './common/guards/roles.guard';
import { TenantContextMiddleware } from './common/middleware/tenant-context.middleware';
import { OrganizationsModule } from './organizations/organizations.module';
import { UsersModule } from './users/users.module';
import { AuditUniverseModule } from './audit-universe/audit-universe.module';
import { AuditsModule } from './audits/audits.module';
import { WorkingPapersModule } from './working-papers/working-papers.module';
import { FindingsModule } from './findings/findings.module';
import { PbcModule } from './pbc/pbc.module';
import { ConfirmationsModule } from './confirmations/confirmations.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { CommitteeModule } from './committee/committee.module';
import { QaipModule } from './qaip/qaip.module';
import { PlansModule } from './plans/plans.module';
import { NotificationsModule } from './notifications/notifications.module';
import { ReportsModule } from './reports/reports.module';
import { AiModule } from './ai/ai.module';
import { DataSourcesModule } from './data-sources/data-sources.module';
import { RisksModule } from './risks/risks.module';
import { AuditFoldersModule } from './audit-folders/audit-folders.module';
import { IndexTemplatesModule } from './index-templates/index-templates.module';
import { AuditTemplatesModule } from './audit-templates/audit-templates.module';
import { ContentLibraryModule } from './content-library/content-library.module';
import { CatalogsModule } from './catalogs/catalogs.module';
import { StrategicModule } from './strategic/strategic.module';
import { AuditProjectsModule } from './audit-projects/audit-projects.module';
import { EmailModule } from './email/email.module';
import { PdfModule } from './pdf/pdf.module';
import { PdfToolsModule } from './pdf-tools/pdf-tools.module';
import { FiscalModule } from './fiscal/fiscal.module';
import { AuditProceduresModule } from './audit-procedures/audit-procedures.module';
import { AuditBackupModule } from './audits/backup/audit-backup.module';
import { FieldEvidenceModule } from './working-papers/field-evidence/field-evidence.module';
import { InvestigationGraphModule } from './investigation-graph/investigation-graph.module';
import { InvestigationReportModule } from './investigation-report/investigation-report.module';
import { CapacityModule } from './capacity/capacity.module';
import { TimesheetModule } from './timesheet/timesheet.module';
import { PortfolioModule } from './portfolio/portfolio.module';
import { CollectionsModule } from './collections/collections.module';
import { AdminTasksModule } from './admin-tasks/admin-tasks.module';
import { WatchlistsModule } from './watchlists/watchlists.module';
import { BillingModule } from './billing/billing.module';
import { RequestContextInterceptor } from './common/request-context';
import { SubscriptionGuard } from './billing/subscription.guard';
import { ThrottlerModule } from '@nestjs/throttler';
import { HeavyRouteGuard } from './common/guards/heavy-route.guard';
import { SignaturesModule } from './signatures/signatures.module';
import { InterviewSignatureModule } from './working-papers/interview-signature/interview-signature.module';
import { ClosedAuditGuard } from './common/guards/closed-audit.guard';
import { tareasProgramadasActivas } from './common/utils/scheduled-tasks';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    EventEmitterModule.forRoot(),
    // Primer uso real de @nestjs/schedule en este código — ver
    // watchlists.scheduler.ts. Sin este forRoot(), cualquier @Cron() no
    // hace nada silenciosamente.
    // Un API levantado en un equipo local suele apuntar a la base de producción: sin esto purgaba archivos y enviaba avisos por duplicado.
    // En el servidor NODE_ENV es «production» (ecosystem.config.cjs). Para probar las tareas en local: SCHEDULED_TASKS_ENABLED=true.
    // SCHEDULED_TASKS_ENABLED=false las apaga aun en producción (la versión candidata de un despliegue).
    ScheduleModule.forRoot({ cronJobs: tareasProgramadasActivas() }),
    PrismaModule,
    AuthModule,
    OrganizationsModule,
    UsersModule,
    AuditUniverseModule,
    AuditsModule,
    AuditBackupModule,
    WorkingPapersModule,
    FieldEvidenceModule,
    InvestigationGraphModule,
    InvestigationReportModule,
    FindingsModule,
    PbcModule,
    ConfirmationsModule,
    PlansModule,
    NotificationsModule,
    EmailModule,
    PdfModule,
    PdfToolsModule,
    FiscalModule,
    ReportsModule,
    DashboardModule,
    CommitteeModule,
    QaipModule,
    AiModule,
    DataSourcesModule,
    RisksModule,
    AuditFoldersModule,
    IndexTemplatesModule,
    AuditTemplatesModule,
    ContentLibraryModule,
    CatalogsModule,
    StrategicModule,
    AuditProjectsModule,
    AuditProceduresModule,
    TimesheetModule,
    CapacityModule,
    PortfolioModule,
    CollectionsModule,
    AdminTasksModule,
    WatchlistsModule,
    BillingModule,
    // Límite de intentos: ThrottlerModule es global, pero NO hay guard global — cada controlador
    // público aplica PublicThrottlerGuard con sus @Throttle (ver signatures/public-throttle.ts).
    ThrottlerModule.forRoot([{ name: 'default', ttl: 60_000, limit: 120 }]),
    SignaturesModule,
    InterviewSignatureModule,
  ],
  providers: [
    // Guards globales — aplican a todos los endpoints excepto los @Public()
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    // Después de la autenticación: cuenta por usuario.
    { provide: APP_GUARD, useClass: HeavyRouteGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    // Plan y vigencia: módulos incluidos y solo lectura al vencer (con el interruptor en OFF no hace nada).
    { provide: APP_GUARD, useClass: SubscriptionGuard },
    // Auditoría cerrada: sus papeles, hallazgos y evidencias no se modifican hasta reabrirla.
    { provide: APP_GUARD, useClass: ClosedAuditGuard },
    // Bucket `audit-files` privado: firma las URLs de adjuntos al responder.
    StorageUrlService,
    { provide: APP_INTERCEPTOR, useClass: StorageUrlInterceptor },
    // Quién hace la petición (organización y usuario), disponible para medir la IA sin pasarlo por parámetro.
    { provide: APP_INTERCEPTOR, useClass: RequestContextInterceptor },
  ],
})
export class AppModule {
  configure(consumer: MiddlewareConsumer) {
    consumer
      .apply(TenantContextMiddleware)
      .forRoutes({ path: '*', method: RequestMethod.ALL });
  }
}
