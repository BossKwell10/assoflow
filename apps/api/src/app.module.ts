import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { AuthGuard } from './common/auth/auth.guard.js';
import { ContexteInterceptor } from './common/auth/contexte.interceptor.js';
import { EtagInterceptor } from './common/concurrence.js';
import { ProblemeFilter } from './common/probleme.filter.js';
import { InfraModule } from './infra/infra.module.js';
import { AssociationsModule } from './modules/associations/associations.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { ConservationModule } from './modules/conservation/conservation.module.js';
import { CotisationsModule } from './modules/cotisations/cotisations.module.js';
import { HealthController } from './modules/health/health.controller.js';
import { MembresModule } from './modules/membres/membres.module.js';
import { NotificationsModule } from './modules/notifications/notifications.module.js';
import { PaiementsModule } from './modules/paiements/paiements.module.js';
import { PlateformeModule } from './modules/plateforme/plateforme.module.js';
import { RapportsModule } from './modules/rapports/rapports.module.js';
import { ReunionsModule } from './modules/reunions/reunions.module.js';
import { SyncModule } from './modules/sync/sync.module.js';
import { DepensesModule } from './modules/depenses/depenses.module.js';
import { TresorerieModule } from './modules/tresorerie/tresorerie.module.js';
import { TachesModule } from './modules/taches/taches.module.js';
import { TicketsModule } from './modules/tickets/tickets.module.js';
import { UtilisateursModule } from './modules/utilisateurs/utilisateurs.module.js';

@Module({
  imports: [
    InfraModule,
    TachesModule,
    AuthModule,
    UtilisateursModule,
    AssociationsModule,
    MembresModule,
    CotisationsModule,
    NotificationsModule,
    TresorerieModule,
    PaiementsModule,
    ReunionsModule,
    DepensesModule,
    SyncModule,
    RapportsModule,
    PlateformeModule,
    TicketsModule,
    ConservationModule,
  ],
  controllers: [HealthController],
  providers: [
    { provide: APP_FILTER, useClass: ProblemeFilter },
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_INTERCEPTOR, useClass: ContexteInterceptor },
    { provide: APP_INTERCEPTOR, useClass: EtagInterceptor },
  ],
})
export class AppModule {}
