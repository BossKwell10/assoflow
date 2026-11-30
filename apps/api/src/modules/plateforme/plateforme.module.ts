import { Module } from '@nestjs/common';
import { AssociationsModule } from '../associations/associations.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { UtilisateursModule } from '../utilisateurs/utilisateurs.module.js';
import { AssociationsPlateformeService } from './associations-plateforme.service.js';
import { AuditPlateformeService } from './audit-plateforme.service.js';
import { DemandesService } from './demandes.service.js';
import { ParametresPlateformeService } from './parametres-plateforme.service.js';
import {
  AssociationsPlateformeController,
  DemandesPlateformeController,
  DemandesPubliquesController,
  PlateformeController,
  UtilisateursPlateformeController,
} from './plateforme.controller.js';
import { StatistiquesPlateformeService } from './statistiques.service.js';
import { UtilisateursPlateformeService } from './utilisateurs-plateforme.service.js';

/** Super-admin minimal (E9-01 à E9-07, docs/08 §6 P1 à P8, P11 à P13). Tickets : `TicketsModule`. */
@Module({
  imports: [AuthModule, AssociationsModule, UtilisateursModule, NotificationsModule],
  controllers: [
    AssociationsPlateformeController,
    DemandesPubliquesController,
    DemandesPlateformeController,
    UtilisateursPlateformeController,
    PlateformeController,
  ],
  providers: [
    AssociationsPlateformeService,
    AuditPlateformeService,
    DemandesService,
    ParametresPlateformeService,
    StatistiquesPlateformeService,
    UtilisateursPlateformeService,
  ],
})
export class PlateformeModule {}
