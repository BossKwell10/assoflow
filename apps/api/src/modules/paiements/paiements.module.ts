import {
  Body,
  Controller,
  Get,
  HttpCode,
  Injectable,
  Logger,
  Module,
  Param,
  Post,
  Query,
  Res,
  type OnModuleInit,
} from '@nestjs/common';
import { MODES_PAIEMENT, motifSchema, paiementCreationSchema } from '@assoflow/contracts';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import type { AuthRequete } from '../../common/auth/auth-requete.js';
import { Auth, Permission } from '../../common/auth/decorateurs.js';
import { lireBooleen, lireLimite } from '../../common/pagination.js';
import { valider } from '../../common/validation.js';
import { DatabaseService } from '../../infra/database.js';
import { FilesService } from '../../infra/files/files.js';
import { AvancesService } from '../cotisations/avances.service.js';
import { CotisationsModule } from '../cotisations/cotisations.module.js';
import { MembresModule } from '../membres/membres.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { DiffusionService } from '../notifications/diffusion.service.js';
import { TresorerieModule } from '../tresorerie/tresorerie.module.js';
import { idPipe } from '../utilisateurs/acces.controller.js';
import { PaiementsService } from './paiements.service.js';
import { RecuService } from './recu.service.js';

const filtresPaiements = z.object({
  membreId: z.uuid().optional(),
  familleId: z.uuid().optional(),
  campagneId: z.uuid().optional(),
  mode: z.enum(MODES_PAIEMENT).optional(),
  compteId: z.uuid().optional(),
  du: z.iso.date().optional(),
  au: z.iso.date().optional(),
  saisiPar: z.uuid().optional(),
  inclureAnnules: z.string().optional(),
  limite: z.string().optional(),
  curseur: z.string().optional(),
});

/** Paiements (E4-05 à E4-11, RF-032 à RF-035, RF-038). */
@Controller('paiements')
export class PaiementsController {
  constructor(
    private readonly paiements: PaiementsService,
    private readonly recus: RecuService,
  ) {}

  @Get()
  @Permission('cotisation.lire')
  lister(@Auth() auth: AuthRequete, @Query() query: unknown) {
    const f = valider(filtresPaiements, query);
    return this.paiements.lister(auth, {
      ...f,
      inclureAnnules: lireBooleen(f.inclureAnnules, 'inclureAnnules'),
      limite: lireLimite(f.limite),
    });
  }

  @Post()
  @Permission('paiement.enregistrer')
  async creer(
    @Auth() auth: AuthRequete,
    @Body() corps: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const { dto, cree } = await this.paiements.creer(auth, valider(paiementCreationSchema, corps));
    void reply.status(cree ? 201 : 200);
    return dto;
  }

  @Get(':id')
  @Permission('cotisation.lire')
  lire(@Auth() auth: AuthRequete, @Param('id', idPipe) id: string) {
    return this.paiements.lire(auth, id);
  }

  @Post(':id/annuler')
  @HttpCode(201)
  @Permission('paiement.annuler')
  annuler(@Auth() auth: AuthRequete, @Param('id', idPipe) id: string, @Body() corps: unknown) {
    return this.paiements.annuler(auth, id, valider(motifSchema, corps).motif);
  }

  /** RF-033 : reçu PDF servi directement (docs/07 §6). */
  @Get(':id/recu')
  @Permission('cotisation.lire')
  async recu(
    @Auth() auth: AuthRequete,
    @Param('id', idPipe) id: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const { contenu, nomFichier } = await this.recus.pdf(auth, id);
    void reply.type('application/pdf').header('content-disposition', `inline; filename="${nomFichier}"`);
    return contenu;
  }

  @Post(':id/renvoyer-recu')
  @HttpCode(202)
  @Permission('paiement.enregistrer')
  renvoyerRecu(@Auth() auth: AuthRequete, @Param('id', idPipe) id: string) {
    return this.paiements.renvoyerRecu(auth, id);
  }
}

/** RG-COT-022 : filet de sécurité horaire de l'imputation des avances (docs/06 §3). */
@Injectable()
export class AvancesPlanifiees implements OnModuleInit {
  private readonly logger = new Logger('Avances');

  constructor(
    private readonly db: DatabaseService,
    private readonly files: FilesService,
    private readonly avances: AvancesService,
    private readonly diffusion: DiffusionService,
  ) {}

  onModuleInit(): void {
    this.files.planifier({
      nom: 'avances.imputer',
      cron: '15 * * * *',
      executer: () => this.diffusion.pourToutes('avances', (id) => this.imputer(id)),
    });
  }

  async imputer(associationId: string): Promise<number> {
    const r = await this.db.tx(
      async (tx) => {
        const membres = await tx.query<{ membre_id: string }>(
          `SELECT i.membre_id FROM imputations_paiement i
            WHERE i.echeance_id IS NULL
              AND NOT EXISTS (SELECT 1 FROM paiements a WHERE a.annule_paiement_id = i.paiement_id)
            GROUP BY i.membre_id HAVING sum(i.montant) > 0`,
        );
        return this.avances.imputer(
          tx,
          membres.rows.map((m) => m.membre_id),
        );
      },
      { requestId: `job-avances-${associationId}`, associationId },
    );
    if (r.montant > 0) this.logger.log(`Avances imputées (${associationId}) : ${r.montant} FCFA`);
    return r.montant;
  }
}

/** Paiements, reçus, annulations (E4-05 à E4-11) ; l'export des cotisants (E4-12) est dans RapportsModule. */
@Module({
  imports: [CotisationsModule, MembresModule, NotificationsModule, TresorerieModule],
  controllers: [PaiementsController],
  providers: [PaiementsService, RecuService, AvancesPlanifiees],
  exports: [PaiementsService],
})
export class PaiementsModule {}
