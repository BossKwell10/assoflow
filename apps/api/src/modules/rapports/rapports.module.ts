import { Body, Controller, Get, HttpCode, Module, Post, Query } from '@nestjs/common';
import { demandeRapportSchema } from '@assoflow/contracts';
import { z } from 'zod';
import type { AuthRequete } from '../../common/auth/auth-requete.js';
import { Auth, Permission } from '../../common/auth/decorateurs.js';
import { valider } from '../../common/validation.js';
import { AuditConsultationModule } from '../audit/audit.module.js';
import { DocumentsModule } from '../documents/documents.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { ExportsService } from './exports.service.js';
import { IndicateursService } from './indicateurs.service.js';

const filtresTableauDeBord = z.object({ exerciceId: z.uuid().optional() });
const filtresRecouvrement = z.object({ du: z.iso.date().optional(), au: z.iso.date().optional() });

/** A1 : tableau de bord (E8-01, RG-RAP-001). */
@Controller('tableau-de-bord')
export class TableauDeBordController {
  constructor(private readonly indicateurs: IndicateursService) {}

  @Get()
  @Permission('rapport.lire')
  lire(@Query() q: unknown) {
    return this.indicateurs.tableauDeBord(valider(filtresTableauDeBord, q).exerciceId);
  }
}

/** A24 : recouvrement à l'écran (E8-02) et rapports/exports en tâche (E8-03, E8-04). */
@Controller('rapports')
export class RapportsController {
  constructor(
    private readonly indicateurs: IndicateursService,
    private readonly exports: ExportsService,
  ) {}

  @Get('recouvrement')
  @Permission('rapport.lire')
  recouvrement(@Query() q: unknown) {
    const f = valider(filtresRecouvrement, q);
    return this.indicateurs.recouvrement(f.du, f.au);
  }

  /** Permission selon le type (`rapport.exporter`, plus `membre.lire` ou `audit.exporter`) : voir ExportsService. */
  @Post()
  @HttpCode(202)
  demander(@Auth() auth: AuthRequete, @Body() corps: unknown) {
    return this.exports.demander(auth, valider(demandeRapportSchema, corps));
  }
}

/** Tableaux de bord, rapports et exports (E8), consultation de l'audit (A26) et documents (E8-05). */
@Module({
  imports: [NotificationsModule, AuditConsultationModule, DocumentsModule],
  controllers: [TableauDeBordController, RapportsController],
  providers: [IndicateursService, ExportsService],
})
export class RapportsModule {}
