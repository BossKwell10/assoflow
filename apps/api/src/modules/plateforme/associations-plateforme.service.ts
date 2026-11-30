import { Inject, Injectable } from '@nestjs/common';
import { masquerTelephone } from '@assoflow/contracts';
import { createHash } from 'node:crypto';
import type { AuthRequete } from '../../common/auth/auth-requete.js';
import { PermissionsService } from '../../common/auth/permissions.service.js';
import { contexteStorage } from '../../common/contexte.js';
import { ErreurMetier } from '../../common/erreur-metier.js';
import { decoderCurseur } from '../../common/pagination.js';
import { CONFIG, type Config } from '../../config.js';
import { DatabaseService, type Tx } from '../../infra/database.js';
import { STOCKAGE_OBJETS, type StockageObjets } from '../../infra/stockage/stockage-objets.js';
import { AssociationsService } from '../associations/associations.service.js';
import { AuditService } from '../audit/audit.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { AccesService, type AccesDto } from '../utilisateurs/acces.service.js';
import { ctxPlateforme, paginer } from './commun.js';
import type { CreationAssociationPlateforme } from './schemas.js';

interface LigneAssociation {
  id: string;
  nom: string;
  sigle: string | null;
  type: string;
  village: string;
  sous_prefecture: string | null;
  region: string;
  date_creation: string | null;
  recepisse_numero: string | null;
  recepisse_date: string | null;
  prefecture_depot: string | null;
  telephone: string | null;
  email: string | null;
  logo_cle: string | null;
  devise: string;
  mois_debut_exercice: number;
  seuil_double_validation: string;
  seuil_alerte_solde: string;
  jours_retard_dormant: number;
  journal_public_actif: boolean;
  statut: 'active' | 'suspendue' | 'archivee';
  plan: string;
  quota_sms_mensuel: number;
  created_at: Date;
  curseur_ts: string;
}

interface LigneResume {
  association_id: string;
  membres_actifs: string;
  utilisateurs: string;
  derniere_activite: Date | null;
  sms_mois: string;
}

const SELECT_ASSOCIATION = `SELECT id, nom, sigle, type, village, sous_prefecture, region, date_creation,
       recepisse_numero, recepisse_date, prefecture_depot, telephone, email::text AS email, logo_cle, devise,
       mois_debut_exercice, seuil_double_validation, seuil_alerte_solde, jours_retard_dormant,
       journal_public_actif, statut, plan, quota_sms_mensuel, created_at, created_at::text AS curseur_ts
  FROM associations`;

/** Champs de l'association modifiables à la création, au-delà de ceux posés par RG-ASS-001. */
const COLONNES_CREATION = {
  sousPrefecture: 'sous_prefecture',
  dateCreation: 'date_creation',
  recepisseNumero: 'recepisse_numero',
  recepisseDate: 'recepisse_date',
  prefectureDepot: 'prefecture_depot',
  telephone: 'telephone',
  email: 'email',
  seuilDoubleValidation: 'seuil_double_validation',
  seuilAlerteSolde: 'seuil_alerte_solde',
  joursRetardDormant: 'jours_retard_dormant',
  journalPublicActif: 'journal_public_actif',
} as const;

type Transition = 'suspendre' | 'reactiver' | 'archiver';

/** RF-SUP-002 : transitions permises ; toute autre → 409 ETAT_INCOMPATIBLE. */
const TRANSITIONS: Record<
  Transition,
  { depuis: string[]; vers: LigneAssociation['statut']; action: string }
> = {
  suspendre: { depuis: ['active'], vers: 'suspendue', action: 'association.suspendue' },
  reactiver: { depuis: ['suspendue'], vers: 'active', action: 'association.reactivee' },
  archiver: { depuis: ['active', 'suspendue'], vers: 'archivee', action: 'association.archivee' },
};

/**
 * Associations vues par la plateforme (E9-01, E9-02, RF-SUP-001, 002, 004, 010). Les écritures sont tracées dans
 * la chaîne plateforme et, pour ce qui concerne le tenant, dans sa chaîne.
 */
@Injectable()
export class AssociationsPlateformeService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly associations: AssociationsService,
    private readonly acces: AccesService,
    private readonly notifications: NotificationsService,
    private readonly permissions: PermissionsService,
    @Inject(STOCKAGE_OBJETS) private readonly stockage: StockageObjets,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  async lister(
    auth: AuthRequete,
    f: { q?: string; statut?: string; plan?: string; region?: string; limite: number; curseur?: string },
  ) {
    const position = decoderCurseur(f.curseur);
    return this.db.tx(async (tx) => {
      const motif = f.q ? `%${f.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
      const r = await tx.query<LigneAssociation>(
        `${SELECT_ASSOCIATION}
          WHERE ($1::text IS NULL OR nom ILIKE $1 OR sigle ILIKE $1 OR village ILIKE $1)
            AND ($2::text IS NULL OR statut = $2)
            AND ($3::text IS NULL OR plan = $3)
            AND ($4::text IS NULL OR region ILIKE $4)
            AND ($5::timestamptz IS NULL OR (created_at, id) < ($5::timestamptz, $6::uuid))
          ORDER BY created_at DESC, id DESC
          LIMIT $7`,
        [
          motif,
          f.statut ?? null,
          f.plan ?? null,
          f.region ?? null,
          position?.ts ?? null,
          position?.id ?? null,
          f.limite + 1,
        ],
      );
      const resumes = await this.resumes(
        tx,
        r.rows.slice(0, f.limite).map((l) => l.id),
      );
      const page = paginer(r.rows, f.limite, (l) => l);
      return {
        donnees: await Promise.all(page.donnees.map((l) => this.versDto(l, resumes.get(l.id)))),
        page: page.page,
      };
    }, ctxPlateforme(auth));
  }

  async lire(auth: AuthRequete, id: string) {
    return this.db.tx((tx) => this.lireDto(tx, id), ctxPlateforme(auth));
  }

  /**
   * Création d'un tenant et de son président (RF-SUP-001, RF-SUP-010, RG-ASS-001) : `AssociationsService.creer()`
   * pose rôles, accès président, caisse, catégories et exercice ; les champs complémentaires, l'invitation SMS du
   * président (modèle `invitation`) et la trace plateforme suivent dans une seconde transaction.
   */
  async creer(auth: AuthRequete, p: CreationAssociationPlateforme, cleIdempotence?: string) {
    return this.avecIdempotence(auth, cleIdempotence, p, async () => {
      const a = p.association;
      const cree = await this.associations.creer({
        nom: a.nom,
        village: a.village,
        region: a.region,
        sigle: a.sigle ?? undefined,
        type: a.type,
        moisDebutExercice: a.moisDebutExercice,
        president: p.president,
        acteurId: auth.userId,
      });
      return this.finaliserCreation(auth, cree, p, null);
    });
  }

  /** Complète un tenant créé par RG-ASS-001 (création directe ou validation d'une demande). */
  async finaliserCreation(
    auth: AuthRequete,
    cree: { associationId: string; presidentUserId: string; presidentAccesId: string },
    p: CreationAssociationPlateforme,
    demandeId: string | null,
    complement?: (tx: Tx) => Promise<void>,
  ) {
    const aid = cree.associationId;
    const { dto, invitation } = await this.db.tx(
      async (tx) => {
        const champs = Object.entries(COLONNES_CREATION).filter(
          ([api]) => p.association[api as keyof typeof COLONNES_CREATION] !== undefined,
        );
        if (champs.length > 0) {
          await tx.query(
            `UPDATE associations SET ${champs.map(([, col], i) => `${col} = $${i + 2}`).join(', ')} WHERE id = $1`,
            [aid, ...champs.map(([api]) => p.association[api as keyof typeof COLONNES_CREATION])],
          );
        }
        await complement?.(tx);
        const nom = p.association.nom;
        const invitation = await this.notifications.preparer(tx, {
          code: 'invitation',
          userId: cree.presidentUserId,
          variables: { 'association.nom': nom, lien: this.config.CONSOLE_ORIGIN },
          origineType: 'acces',
          origineId: cree.presidentAccesId,
          cleDedup: `invitation:${cree.presidentAccesId}`,
        });
        await this.audit.tracer(tx, {
          associationId: null,
          action: 'association.creee',
          entiteType: 'association',
          entiteId: aid,
          apres: {
            nom,
            region: p.association.region,
            president: masquerTelephone(p.president.telephone),
            presidentAccesId: cree.presidentAccesId,
            demandeId,
            invitation: invitation.type,
          },
        });
        return { dto: await this.lireDto(tx, aid), invitation };
      },
      ctxPlateforme(auth, aid),
    );
    await this.notifications.publier([invitation]);
    return dto;
  }

  async modifier(auth: AuthRequete, id: string, p: { plan?: string; quotaSmsMensuel?: number }) {
    return this.db.tx(
      async (tx) => {
        const avant = await this.lireLigne(tx, id, true);
        const changements: Record<string, [unknown, unknown]> = {};
        if (p.plan !== undefined && p.plan !== avant.plan) changements.plan = [avant.plan, p.plan];
        if (p.quotaSmsMensuel !== undefined && p.quotaSmsMensuel !== avant.quota_sms_mensuel) {
          changements.quotaSmsMensuel = [avant.quota_sms_mensuel, p.quotaSmsMensuel];
        }
        if (Object.keys(changements).length > 0) {
          await tx.query(
            `UPDATE associations SET plan = coalesce($2, plan), quota_sms_mensuel = coalesce($3, quota_sms_mensuel)
            WHERE id = $1`,
            [id, p.plan ?? null, p.quotaSmsMensuel ?? null],
          );
          const trace = {
            action: 'association.plan_modifie',
            entiteType: 'association',
            entiteId: id,
            avant: Object.fromEntries(Object.entries(changements).map(([k, [a]]) => [k, a])),
            apres: Object.fromEntries(Object.entries(changements).map(([k, [, n]]) => [k, n])),
          };
          await this.audit.tracer(tx, { associationId: null, ...trace });
          await this.audit.tracer(tx, { associationId: id, ...trace });
        }
        return this.lireDto(tx, id);
      },
      ctxPlateforme(auth, id),
    );
  }

  /**
   * RF-SUP-002, RG-ASS-004 : suspension (lecture seule), réactivation, archivage (accès réservé au super-admin).
   * Le cache des permissions du tenant est invalidé : un archivage coupe les accès à la requête suivante.
   */
  async changerStatut(auth: AuthRequete, id: string, transition: Transition, motif: string) {
    const t = TRANSITIONS[transition];
    const dto = await this.db.tx(
      async (tx) => {
        const avant = await this.lireLigne(tx, id, true);
        if (!t.depuis.includes(avant.statut)) {
          throw new ErreurMetier(
            'ETAT_INCOMPATIBLE',
            `Impossible de ${transition} une association au statut « ${avant.statut} »`,
          );
        }
        await tx.query(`UPDATE associations SET statut = $2 WHERE id = $1`, [id, t.vers]);
        const trace = {
          action: t.action,
          entiteType: 'association',
          entiteId: id,
          avant: { statut: avant.statut },
          apres: { statut: t.vers, motif },
        };
        await this.audit.tracer(tx, { associationId: null, ...trace });
        await this.audit.tracer(tx, { associationId: id, ...trace });
        return this.lireDto(tx, id);
      },
      ctxPlateforme(auth, id),
    );
    await this.permissions.invalider(id);
    return dto;
  }

  /** Administrateurs (RF-SUP-010) : accès actifs du tenant portant un rôle autre que `membre`. */
  async administrateurs(auth: AuthRequete, id: string): Promise<AccesDto[]> {
    await this.lire(auth, id);
    return contexteStorage.run(ctxPlateforme(auth, id), async () => {
      const resultat: AccesDto[] = [];
      let curseur: string | undefined;
      do {
        const page = await this.acces.lister({ statut: 'actif', limite: 200, curseur });
        resultat.push(...page.donnees.filter((a) => a.role.code !== 'membre'));
        curseur = page.page.curseurSuivant ?? undefined;
      } while (curseur);
      return resultat;
    });
  }

  /**
   * Nommer un administrateur (RF-SUP-010) : même parcours que l'invitation par le président (compte créé au
   * besoin, accès, SMS), exécuté dans le tenant par le super-admin, et tracé aussi dans la chaîne plateforme.
   */
  async nommerAdministrateur(
    auth: AuthRequete,
    id: string,
    p: Parameters<AccesService['inviter']>[1],
    cleIdempotence?: string,
  ): Promise<AccesDto> {
    const association = await this.lire(auth, id);
    if (association.association.statut === 'archivee') {
      throw new ErreurMetier('ETAT_INCOMPATIBLE', 'Association archivée : aucun accès ne peut être créé');
    }
    const ctx = ctxPlateforme(auth, id);
    const authTenant: AuthRequete = { ...auth, associationId: id, contexte: ctx };
    return contexteStorage.run(ctx, () =>
      this.acces.inviter(authTenant, p, cleIdempotence, async (tx, acces) => {
        await this.audit.tracer(tx, {
          associationId: null,
          action: 'acces.cree',
          entiteType: 'acces',
          entiteId: acces.id,
          apres: {
            associationId: id,
            userId: acces.user.id,
            telephone: masquerTelephone(acces.user.telephone),
            role: acces.role.code,
          },
        });
      }),
    );
  }

  // ---------------------------------------------------------------------------

  private async avecIdempotence<T>(
    auth: AuthRequete,
    cle: string | undefined,
    corps: unknown,
    travail: () => Promise<T>,
  ): Promise<T> {
    if (!cle) return travail();
    if (cle.length > 100) {
      throw new ErreurMetier('VALIDATION', 'Idempotency-Key trop longue', [
        { champ: 'Idempotency-Key', code: 'TOO_BIG', message: '100 caractères maximum' },
      ]);
    }
    const empreinte = createHash('sha256')
      .update(JSON.stringify(corps ?? null))
      .digest('hex');
    const ctx = ctxPlateforme(auth);
    const existante = await this.db.tx(async (tx) => {
      const reserve = await tx.query(
        `INSERT INTO idempotence_plateforme (user_id, cle, empreinte_requete, statut_http, reponse)
         VALUES ($1, $2, $3, 0, 'null') ON CONFLICT DO NOTHING`,
        [auth.userId, cle, empreinte],
      );
      if ((reserve.rowCount ?? 0) > 0) return null;
      const r = await tx.query<{ empreinte_requete: string; statut_http: number; reponse: T }>(
        `SELECT empreinte_requete, statut_http, reponse FROM idempotence_plateforme WHERE user_id = $1 AND cle = $2`,
        [auth.userId, cle],
      );
      return r.rows[0] ?? { empreinte_requete: '', statut_http: 0, reponse: null };
    }, ctx);
    if (existante) {
      if (existante.empreinte_requete !== empreinte || existante.statut_http === 0) {
        throw new ErreurMetier(
          'CONFLIT_IDEMPOTENCE',
          'Cette clé d’idempotence a déjà servi pour une autre requête',
        );
      }
      return existante.reponse as T;
    }
    try {
      const reponse = await travail();
      await this.db.tx(
        (tx) =>
          tx.query(
            `UPDATE idempotence_plateforme SET statut_http = 201, reponse = $3 WHERE user_id = $1 AND cle = $2`,
            [auth.userId, cle, JSON.stringify(reponse)],
          ),
        ctx,
      );
      return reponse;
    } catch (e) {
      await this.db
        .tx(
          (tx) =>
            tx.query(
              `DELETE FROM idempotence_plateforme WHERE user_id = $1 AND cle = $2 AND statut_http = 0`,
              [auth.userId, cle],
            ),
          ctx,
        )
        .catch(() => undefined);
      throw e;
    }
  }

  private async resumes(tx: Tx, ids: string[]): Promise<Map<string, LigneResume>> {
    if (ids.length === 0) return new Map();
    const r = await tx.query<LigneResume>(`SELECT * FROM plateforme_resume_associations($1::uuid[])`, [ids]);
    return new Map(r.rows.map((l) => [l.association_id, l]));
  }

  private async lireLigne(tx: Tx, id: string, verrouiller: boolean): Promise<LigneAssociation> {
    const r = await tx.query<LigneAssociation>(
      `${SELECT_ASSOCIATION} WHERE id = $1${verrouiller ? ' FOR UPDATE' : ''}`,
      [id],
    );
    if (!r.rows[0]) throw new ErreurMetier('INTROUVABLE', 'Association introuvable');
    return r.rows[0];
  }

  private async lireDto(tx: Tx, id: string) {
    const l = await this.lireLigne(tx, id, false);
    return this.versDto(l, (await this.resumes(tx, [id])).get(id));
  }

  private async versDto(l: LigneAssociation, r: LigneResume | undefined) {
    return {
      association: {
        id: l.id,
        nom: l.nom,
        sigle: l.sigle,
        type: l.type,
        village: l.village,
        sousPrefecture: l.sous_prefecture,
        region: l.region,
        dateCreation: l.date_creation,
        recepisseNumero: l.recepisse_numero,
        recepisseDate: l.recepisse_date,
        prefectureDepot: l.prefecture_depot,
        telephone: l.telephone,
        email: l.email,
        logoUrl: l.logo_cle ? await this.stockage.urlLecture(l.logo_cle) : null,
        devise: l.devise,
        moisDebutExercice: l.mois_debut_exercice,
        seuilDoubleValidation: Number(l.seuil_double_validation),
        seuilAlerteSolde: Number(l.seuil_alerte_solde),
        joursRetardDormant: l.jours_retard_dormant,
        journalPublicActif: l.journal_public_actif,
        statut: l.statut,
        plan: l.plan,
        quotaSmsMensuel: l.quota_sms_mensuel,
      },
      membresActifs: Number(r?.membres_actifs ?? 0),
      utilisateurs: Number(r?.utilisateurs ?? 0),
      derniereActivite: r?.derniere_activite?.toISOString() ?? null,
      smsMoisCourant: Number(r?.sms_mois ?? 0),
      createdAt: l.created_at.toISOString(),
    };
  }
}
