import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Injectable,
  Module,
  Param,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import {
  decisionDepenseSchema,
  delegationSchema,
  depenseCreationSchema,
  depenseMajSchema,
  motifSchema,
  PERMISSIONS_RESERVEES_PRESIDENT,
  STATUTS_DEPENSE,
  type DelegationCreation,
  type Permission as CodePermission,
} from '@assoflow/contracts';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import type { AuthRequete } from '../../common/auth/auth-requete.js';
import { Auth, Permission } from '../../common/auth/decorateurs.js';
import { PermissionsService } from '../../common/auth/permissions.service.js';
import { introuvable, invalide, referenceInvalide } from '../../common/base-de-donnees.js';
import { ErreurMetier } from '../../common/erreur-metier.js';
import { lireLimite } from '../../common/pagination.js';
import { valider } from '../../common/validation.js';
import { DatabaseService, type Tx } from '../../infra/database.js';
import { AuditService } from '../audit/audit.service.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { TresorerieModule } from '../tresorerie/tresorerie.module.js';
import { idPipe } from '../utilisateurs/acces.controller.js';
import { DepensesService } from './depenses.service.js';

interface LigneDelegation {
  id: string;
  delegant_id: string;
  delegant_nom: string;
  delegataire_id: string;
  delegataire_nom: string;
  permission: string;
  debut: Date;
  fin: Date;
  motif: string | null;
  annulee_at: Date | null;
  statut: 'a_venir' | 'active' | 'expiree' | 'annulee';
}

const SELECT_DELEGATION = `
  SELECT d.id, d.delegant_id, trim(ua.prenoms || ' ' || ua.nom) AS delegant_nom, d.delegataire_id,
         trim(ub.prenoms || ' ' || ub.nom) AS delegataire_nom, d.permission, d.debut, d.fin, d.motif, d.annulee_at,
         CASE WHEN d.annulee_at IS NOT NULL THEN 'annulee'
              WHEN d.debut > now() THEN 'a_venir'
              WHEN d.fin <= now() THEN 'expiree'
              ELSE 'active' END AS statut
    FROM delegations d
    JOIN users ua ON ua.id = d.delegant_id
    JOIN users ub ON ub.id = d.delegataire_id`;

function versDtoDelegation(l: LigneDelegation) {
  return {
    id: l.id,
    delegantId: l.delegant_id,
    delegantNom: l.delegant_nom,
    delegataireId: l.delegataire_id,
    delegataireNom: l.delegataire_nom,
    permission: l.permission,
    debut: l.debut.toISOString(),
    fin: l.fin.toISOString(),
    motif: l.motif,
    annuleeAt: l.annulee_at?.toISOString() ?? null,
    statut: l.statut,
  };
}

/**
 * Délégations temporaires (E7-07, RF-ADM-032) : le délégant transmet une permission qu'il détient par son rôle,
 * 90 jours au plus. Les permissions effectives (rôle + délégations actives) sont calculées à chaque requête
 * (cache invalidé à la création et à l'annulation) : l'échéance est prise en compte sans tâche planifiée.
 */
@Injectable()
export class DelegationsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly permissions: PermissionsService,
  ) {}

  lister() {
    return this.db.tx(async (tx) => {
      const r = await tx.query<LigneDelegation>(
        `${SELECT_DELEGATION} ORDER BY d.debut DESC, d.id DESC LIMIT 500`,
      );
      return r.rows.map(versDtoDelegation);
    });
  }

  private async ligne(tx: Tx, id: string) {
    const r = await tx.query<LigneDelegation>(`${SELECT_DELEGATION} WHERE d.id = $1`, [id]);
    if (!r.rows[0]) throw introuvable('Délégation introuvable');
    return r.rows[0];
  }

  async creer(auth: AuthRequete, p: DelegationCreation) {
    if (p.delegataireId === auth.userId) {
      throw invalide('delegataireId', 'DELEGATAIRE_INVALIDE', 'Vous ne pouvez pas vous déléguer à vous-même');
    }
    if (PERMISSIONS_RESERVEES_PRESIDENT.includes(p.permission as CodePermission)) {
      throw invalide('permission', 'NON_DELEGABLE', 'Permission réservée au président, non délégable');
    }
    const dto = await this.db.tx(async (tx) => {
      // Le délégant transmet ce qu'il détient par son rôle (pas une permission elle-même déléguée).
      const role = await tx.query<{ ok: boolean }>(
        `SELECT EXISTS (SELECT 1 FROM acces_association a JOIN roles r ON r.id = a.role_id
                         WHERE a.user_id = $1 AND a.statut = 'actif' AND $2 = ANY(r.permissions)) AS ok`,
        [auth.userId, p.permission],
      );
      if (!role.rows[0]!.ok) {
        throw invalide(
          'permission',
          'PERMISSION_NON_DETENUE',
          'Vous ne détenez pas cette permission par votre rôle',
        );
      }
      const cible = await tx.query(
        `SELECT 1 FROM acces_association WHERE user_id = $1 AND statut = 'actif'`,
        [p.delegataireId],
      );
      if (!cible.rows[0]) throw referenceInvalide('delegataireId', 'Le délégataire n’a pas d’accès actif');
      const r = await tx.query<{ id: string }>(
        `INSERT INTO delegations (association_id, delegant_id, delegataire_id, permission, debut, fin, motif)
         VALUES (app_association_id(), $1, $2, $3, $4, $5, $6) RETURNING id`,
        [auth.userId, p.delegataireId, p.permission, p.debut, p.fin, p.motif ?? null],
      );
      const id = r.rows[0]!.id;
      await this.audit.tracer(tx, {
        associationId: auth.associationId!,
        action: 'delegation.creee',
        entiteType: 'delegation',
        entiteId: id,
        apres: { ...p },
      });
      return versDtoDelegation(await this.ligne(tx, id));
    });
    await this.permissions.invalider(auth.associationId!, p.delegataireId);
    return dto;
  }

  async annuler(auth: AuthRequete, id: string) {
    const delegataire = await this.db.tx(async (tx) => {
      const l = await this.ligne(tx, id);
      if (l.annulee_at) throw new ErreurMetier('ETAT_INCOMPATIBLE', 'Délégation déjà annulée');
      await tx.query(`UPDATE delegations SET annulee_at = now() WHERE id = $1`, [id]);
      await this.audit.tracer(tx, {
        associationId: auth.associationId!,
        action: 'delegation.annulee',
        entiteType: 'delegation',
        entiteId: id,
        avant: { statut: l.statut },
        apres: { statut: 'annulee' },
      });
      return l.delegataire_id;
    });
    await this.permissions.invalider(auth.associationId!, delegataire);
  }
}

const filtresDepenses = z.object({
  statut: z.enum(STATUTS_DEPENSE).optional(),
  categorieId: z.uuid().optional(),
  projetId: z.uuid().optional(),
  du: z.iso.date().optional(),
  au: z.iso.date().optional(),
  limite: z.string().optional(),
  curseur: z.string().optional(),
});

/** Dépenses (E7-04 à E7-09). */
@Controller('depenses')
export class DepensesController {
  constructor(private readonly depenses: DepensesService) {}

  @Get()
  @Permission('depense.lire')
  lister(@Auth() auth: AuthRequete, @Query() query: unknown) {
    const f = valider(filtresDepenses, query);
    return this.depenses.lister(auth, { ...f, limite: lireLimite(f.limite) });
  }

  @Post()
  @Permission('depense.creer')
  async creer(
    @Auth() auth: AuthRequete,
    @Body() corps: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const { dto, cree } = await this.depenses.creer(auth, valider(depenseCreationSchema, corps));
    void reply.status(cree ? 201 : 200);
    return dto;
  }

  @Get('a-valider')
  @Permission('depense.valider')
  aValider(@Auth() auth: AuthRequete) {
    return this.depenses.aValider(auth);
  }

  @Get(':id')
  @Permission('depense.lire')
  lire(@Auth() auth: AuthRequete, @Param('id', idPipe) id: string) {
    return this.depenses.lire(auth, id);
  }

  @Patch(':id')
  @Permission('depense.creer')
  modifier(
    @Auth() auth: AuthRequete,
    @Param('id', idPipe) id: string,
    @Body() corps: unknown,
    @Headers('if-match') ifMatch?: string,
  ) {
    return this.depenses.modifier(auth, id, valider(depenseMajSchema, corps), ifMatch);
  }

  @Post(':id/decision')
  @HttpCode(200)
  @Permission('depense.valider')
  decider(@Auth() auth: AuthRequete, @Param('id', idPipe) id: string, @Body() corps: unknown) {
    return this.depenses.decider(auth, id, valider(decisionDepenseSchema, corps));
  }

  @Post(':id/payer')
  @HttpCode(200)
  @Permission('depense.payer')
  payer(@Auth() auth: AuthRequete, @Param('id', idPipe) id: string) {
    return this.depenses.payer(auth, id);
  }

  @Post(':id/annuler')
  @HttpCode(200)
  @Permission('depense.annuler')
  annuler(@Auth() auth: AuthRequete, @Param('id', idPipe) id: string, @Body() corps: unknown) {
    return this.depenses.annuler(auth, id, valider(motifSchema, corps).motif);
  }
}

/** Délégations temporaires (A31, RF-ADM-032). */
@Controller('delegations')
export class DelegationsController {
  constructor(private readonly delegations: DelegationsService) {}

  @Get()
  @Permission('utilisateur.lire')
  lister() {
    return this.delegations.lister();
  }

  @Post()
  @Permission('delegation.gerer')
  creer(@Auth() auth: AuthRequete, @Body() corps: unknown) {
    return this.delegations.creer(auth, valider(delegationSchema, corps));
  }

  @Post(':id/annuler')
  @HttpCode(204)
  @Permission('delegation.gerer')
  async annuler(@Auth() auth: AuthRequete, @Param('id', idPipe) id: string) {
    await this.delegations.annuler(auth, id);
  }
}

/** Dépenses, validation et délégations (E7-04 à E7-09). */
@Module({
  imports: [NotificationsModule, TresorerieModule],
  controllers: [DepensesController, DelegationsController],
  providers: [DepensesService, DelegationsService],
  exports: [DepensesService],
})
export class DepensesModule {}
