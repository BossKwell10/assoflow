import {
  Body,
  Controller,
  Get,
  Headers,
  Injectable,
  Module,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ajustementSchema,
  compteCreationSchema,
  compteMajSchema,
  formatMontant,
  montantSms,
  transfertSchema,
  type AjustementCreation,
  type CompteCreation,
  type CompteMaj,
  type TransfertCreation,
} from '@assoflow/contracts';
import { z } from 'zod';
import type { AuthRequete } from '../../common/auth/auth-requete.js';
import { Auth, Permission } from '../../common/auth/decorateurs.js';
import {
  codeSql,
  introuvable,
  invalide,
  referenceInvalide,
  VIOLATION_UNICITE,
} from '../../common/base-de-donnees.js';
import { ErreurMetier } from '../../common/erreur-metier.js';
import { decoderCurseurTri, encoderCurseurTri, lireLimite } from '../../common/pagination.js';
import { valider } from '../../common/validation.js';
import { DatabaseService, type Tx } from '../../infra/database.js';
import { IdempotenceService } from '../../infra/idempotence.service.js';
import { AuditService } from '../audit/audit.service.js';
import { identiteAssociation } from '../notifications/diffusion.service.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { NotificationsService, type ResultatPreparation } from '../notifications/notifications.service.js';
import { idPipe } from '../utilisateurs/acces.controller.js';

export type OrigineMouvement = 'paiement' | 'annulation_paiement' | 'depense' | 'transfert' | 'ajustement';

export interface Mouvement {
  compteId: string;
  exerciceId: string;
  sens: 'entree' | 'sortie';
  montant: number;
  /** Date métier `AAAA-MM-JJ`. */
  date: string;
  origineType: OrigineMouvement;
  origineId: string;
  libelle: string;
  userId: string;
  categorieDepenseId?: string | null;
  projetId?: string | null;
}

interface LigneCompte {
  id: string;
  type: 'caisse' | 'banque' | 'mobile_money';
  libelle: string;
  banque_ou_operateur: string | null;
  numero_compte: string | null;
  solde_initial: string;
  date_solde_initial: string;
  actif: boolean;
  solde: string;
}

function versDto(l: LigneCompte) {
  return {
    id: l.id,
    type: l.type,
    libelle: l.libelle,
    banqueOuOperateur: l.banque_ou_operateur,
    numeroCompte: l.numero_compte,
    soldeInitial: Number(l.solde_initial),
    dateSoldeInitial: l.date_solde_initial,
    actif: l.actif,
    solde: Number(l.solde),
  };
}

const SELECT_COMPTE = `
  SELECT c.id, c.type, c.libelle, c.banque_ou_operateur, c.numero_compte, c.solde_initial, c.date_solde_initial,
         c.actif, s.solde
    FROM comptes_tresorerie c JOIN v_soldes_comptes s ON s.compte_id = c.id`;

interface LigneMouvement {
  id: string;
  compte_id: string;
  compte_libelle: string;
  sens: 'entree' | 'sortie';
  montant: string;
  date_operation: string;
  origine_type: string;
  origine_id: string | null;
  libelle: string;
  projet_id: string | null;
  categorie_depense_id: string | null;
  cree_par: string | null;
  created_at: Date;
}

const SELECT_MOUVEMENT = `
  SELECT mv.id::text AS id, mv.compte_id, c.libelle AS compte_libelle, mv.sens, mv.montant, mv.date_operation,
         mv.origine_type, mv.origine_id, mv.libelle, mv.projet_id, mv.categorie_depense_id,
         CASE WHEN u.id IS NULL THEN NULL ELSE trim(u.prenoms || ' ' || u.nom) END AS cree_par, mv.created_at
    FROM mouvements mv
    JOIN comptes_tresorerie c ON c.id = mv.compte_id
    LEFT JOIN users u ON u.id = mv.created_by`;

function versDtoMouvement(l: LigneMouvement) {
  return {
    id: l.id,
    compteId: l.compte_id,
    compteLibelle: l.compte_libelle,
    sens: l.sens,
    montant: Number(l.montant),
    dateOperation: l.date_operation,
    origineType: l.origine_type,
    origineId: l.origine_id,
    libelle: l.libelle,
    projetId: l.projet_id,
    categorieDepenseId: l.categorie_depense_id,
    creePar: l.cree_par,
    createdAt: l.created_at.toISOString(),
  };
}

/** Utilisateurs actifs portant un rôle système (notifications : président, commissaire aux comptes). */
export async function utilisateursDuRole(tx: Tx, code: string): Promise<string[]> {
  const r = await tx.query<{ user_id: string }>(
    `SELECT DISTINCT a.user_id FROM acces_association a JOIN roles r ON r.id = a.role_id
      WHERE r.code = $1 AND a.statut = 'actif'`,
    [code],
  );
  return r.rows.map((x) => x.user_id);
}

/**
 * Trésorerie (RG-TRE-001) : seul point d'écriture du journal `mouvements`, source unique des soldes. Comptes,
 * journal (E7-01, E7-02), transferts et ajustements (E7-03) ; les paiements et dépenses y écrivent leurs mouvements.
 */
@Injectable()
export class TresorerieService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly idempotence: IdempotenceService,
    private readonly notifications: NotificationsService,
  ) {}

  /**
   * RG-EXE-002 : exercice ouvert contenant la date métier, sinon `EXERCICE_FERME`. Un exercice clôturé n'accepte
   * plus aucune écriture datée dans sa période, y compris les annulations (RG-EXE-003).
   */
  async exercicePour(tx: Tx, date: string, champ = 'datePaiement'): Promise<{ id: string; libelle: string }> {
    const r = await tx.query<{ id: string; libelle: string; statut: string }>(
      `SELECT id, libelle, statut FROM exercices WHERE $1::date BETWEEN date_debut AND date_fin`,
      [date],
    );
    const ex = r.rows[0];
    if (!ex || ex.statut !== 'ouvert') {
      const message = ex
        ? `L’exercice « ${ex.libelle} » est clôturé : aucune écriture datée du ${date}`
        : `Aucun exercice ne couvre le ${date} : créez l’exercice d’abord`;
      throw new ErreurMetier('EXERCICE_FERME', message, [{ champ, code: 'EXERCICE_FERME', message }]);
    }
    return ex;
  }

  /** Compte actif de l'association (verrouillé jusqu'à la fin de la transaction : soldes cohérents). */
  async compteActif(tx: Tx, compteId: string, champ = 'compteId'): Promise<{ id: string; libelle: string }> {
    const r = await tx.query<{ id: string; libelle: string; actif: boolean }>(
      `SELECT id, libelle, actif FROM comptes_tresorerie WHERE id = $1 FOR UPDATE`,
      [compteId],
    );
    const c = r.rows[0];
    if (!c) throw referenceInvalide(champ, 'Compte de trésorerie introuvable');
    if (!c.actif) throw invalide(champ, 'COMPTE_INACTIF', `Le compte « ${c.libelle} » est désactivé`);
    return c;
  }

  /**
   * Écrit un mouvement ; une sortie ne rend jamais le solde négatif (RG-TRE-003 → `SOLDE_INSUFFISANT`).
   * Renvoie l'identifiant du mouvement et le solde du compte après l'opération.
   */
  async enregistrer(tx: Tx, m: Mouvement): Promise<{ id: string; solde: number; libelleCompte: string }> {
    const r = await tx.query<{ libelle: string }>(
      `SELECT libelle FROM comptes_tresorerie WHERE id = $1 FOR UPDATE`,
      [m.compteId],
    );
    const compte = r.rows[0];
    if (!compte) throw referenceInvalide('compteId', 'Compte de trésorerie introuvable');
    const avant = Number(
      (
        await tx.query<{ solde: string }>(`SELECT solde FROM v_soldes_comptes WHERE compte_id = $1`, [
          m.compteId,
        ])
      ).rows[0]?.solde ?? 0,
    );
    if (m.sens === 'sortie' && avant < m.montant) {
      throw new ErreurMetier(
        'SOLDE_INSUFFISANT',
        `Le solde de « ${compte.libelle} » (${formatMontant(avant)}) ne couvre pas la sortie de ${formatMontant(m.montant)}`,
      );
    }
    const ins = await tx.query<{ id: string }>(
      `INSERT INTO mouvements (association_id, compte_id, exercice_id, sens, montant, date_operation, origine_type,
                               origine_id, libelle, created_by, categorie_depense_id, projet_id)
       VALUES (app_association_id(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id::text`,
      [
        m.compteId,
        m.exerciceId,
        m.sens,
        m.montant,
        m.date,
        m.origineType,
        m.origineId,
        m.libelle,
        m.userId,
        m.categorieDepenseId ?? null,
        m.projetId ?? null,
      ],
    );
    return {
      id: ins.rows[0]!.id,
      solde: m.sens === 'entree' ? avant + m.montant : avant - m.montant,
      libelleCompte: compte.libelle,
    };
  }

  private async mouvement(tx: Tx, id: string) {
    const r = await tx.query<LigneMouvement>(`${SELECT_MOUVEMENT} WHERE mv.id = $1::bigint`, [id]);
    return versDtoMouvement(r.rows[0]!);
  }

  // --- Comptes (E7-01, RF-043) ------------------------------------------------------------------------------

  listerComptes() {
    return this.db.tx(async (tx) => {
      const r = await tx.query<LigneCompte>(`${SELECT_COMPTE} ORDER BY c.actif DESC, c.type, c.libelle`);
      return r.rows.map(versDto);
    });
  }

  /** RF-043 : création d'un compte ; le solde initial est la seule valeur de départ (pas de mouvement). */
  creerCompte(auth: AuthRequete, p: CompteCreation) {
    return this.db.tx(async (tx) => {
      let id: string;
      try {
        const r = await tx.query<{ id: string }>(
          `INSERT INTO comptes_tresorerie (association_id, type, libelle, banque_ou_operateur, numero_compte,
                                           solde_initial, date_solde_initial)
           VALUES (app_association_id(), $1, $2, $3, $4, $5, coalesce($6::date, current_date)) RETURNING id`,
          [
            p.type,
            p.libelle,
            p.banqueOuOperateur ?? null,
            p.numeroCompte ?? null,
            p.soldeInitial ?? 0,
            p.dateSoldeInitial ?? null,
          ],
        );
        id = r.rows[0]!.id;
      } catch (e) {
        if (codeSql(e) === VIOLATION_UNICITE) {
          throw invalide('libelle', 'DOUBLON', `Un compte « ${p.libelle} » existe déjà`);
        }
        throw e;
      }
      await this.audit.tracer(tx, {
        associationId: auth.associationId!,
        action: 'compte.cree',
        entiteType: 'compte',
        entiteId: id,
        apres: { ...p },
      });
      const r = await tx.query<LigneCompte>(`${SELECT_COMPTE} WHERE c.id = $1`, [id]);
      return versDto(r.rows[0]!);
    });
  }

  /** Champs descriptifs et activation ; le solde ne se modifie que par le journal (ajustement). */
  modifierCompte(auth: AuthRequete, id: string, p: CompteMaj) {
    return this.db.tx(async (tx) => {
      const avant = await tx.query<LigneCompte>(`${SELECT_COMPTE} WHERE c.id = $1`, [id]);
      if (!avant.rows[0]) throw introuvable('Compte introuvable');
      const colonnes: Record<keyof CompteMaj, string> = {
        libelle: 'libelle',
        banqueOuOperateur: 'banque_ou_operateur',
        numeroCompte: 'numero_compte',
        actif: 'actif',
      };
      const champs = (Object.keys(p) as (keyof CompteMaj)[]).filter((k) => p[k] !== undefined);
      if (champs.length > 0) {
        try {
          await tx.query(
            `UPDATE comptes_tresorerie SET ${champs.map((k, i) => `${colonnes[k]} = $${i + 2}`).join(', ')}
              WHERE id = $1`,
            [id, ...champs.map((k) => p[k])],
          );
        } catch (e) {
          if (codeSql(e) === VIOLATION_UNICITE) {
            throw invalide('libelle', 'DOUBLON', `Un compte « ${p.libelle} » existe déjà`);
          }
          throw e;
        }
        const dtoAvant = versDto(avant.rows[0]);
        await this.audit.tracer(tx, {
          associationId: auth.associationId!,
          action: 'compte.modifie',
          entiteType: 'compte',
          entiteId: id,
          avant: Object.fromEntries(champs.map((k) => [k, dtoAvant[k]])),
          apres: Object.fromEntries(champs.map((k) => [k, p[k]])),
        });
      }
      const r = await tx.query<LigneCompte>(`${SELECT_COMPTE} WHERE c.id = $1`, [id]);
      return versDto(r.rows[0]!);
    });
  }

  // --- Journal (E7-02, RF-046) ------------------------------------------------------------------------------

  listerMouvements(f: {
    compteId?: string;
    exerciceId?: string;
    du?: string;
    au?: string;
    origineType?: string;
    limite: number;
    curseur?: string;
  }) {
    const params: unknown[] = [];
    const p = (v: unknown) => {
      params.push(v);
      return `$${params.length}`;
    };
    const conditions = ['true'];
    if (f.compteId) conditions.push(`mv.compte_id = ${p(f.compteId)}`);
    if (f.exerciceId) conditions.push(`mv.exercice_id = ${p(f.exerciceId)}`);
    if (f.du) conditions.push(`mv.date_operation >= ${p(f.du)}::date`);
    if (f.au) conditions.push(`mv.date_operation <= ${p(f.au)}::date`);
    if (f.origineType) conditions.push(`mv.origine_type = ${p(f.origineType)}`);
    const position = decoderCurseurTri(f.curseur, 'journal');
    if (position) {
      conditions.push(
        `(mv.date_operation, mv.id) < (${p(position.valeur)}::date, ${p(position.id)}::bigint)`,
      );
    }
    return this.db.tx(async (tx) => {
      const r = await tx.query<LigneMouvement>(
        `${SELECT_MOUVEMENT} WHERE ${conditions.join(' AND ')}
          ORDER BY mv.date_operation DESC, mv.id DESC LIMIT ${p(f.limite + 1)}`,
        params,
      );
      const lignes = r.rows.slice(0, f.limite);
      const derniere = r.rows.length > f.limite ? lignes[lignes.length - 1]! : null;
      return {
        donnees: lignes.map(versDtoMouvement),
        page: {
          curseurSuivant: derniere
            ? encoderCurseurTri({ tri: 'journal', valeur: derniere.date_operation, id: derniere.id })
            : null,
          total: null,
        },
      };
    });
  }

  // --- Transferts et ajustements (E7-03) --------------------------------------------------------------------

  /** RG-TRE-002 : sortie et entrée dans la même transaction, même date ; solde source suffisant. */
  async transferer(auth: AuthRequete, t: TransfertCreation, cle?: string) {
    const { reponse } = await this.db.tx((tx) =>
      this.idempotence.executer(
        tx,
        { associationId: auth.associationId!, userId: auth.userId, cle, corps: t, statut: 201 },
        async () => {
          const exercice = await this.exercicePour(tx, t.dateTransfert, 'dateTransfert');
          // Verrous dans un ordre stable (pas d'interblocage entre deux transferts croisés).
          const libelles = new Map<string, string>();
          for (const id of [t.compteSourceId, t.compteDestId].sort()) {
            const champ = id === t.compteSourceId ? 'compteSourceId' : 'compteDestId';
            libelles.set(id, (await this.compteActif(tx, id, champ)).libelle);
          }
          const r = await tx.query<{ id: string }>(
            `INSERT INTO transferts (association_id, compte_source_id, compte_dest_id, montant, date_transfert,
                                     libelle, saisi_par)
             VALUES (app_association_id(), $1, $2, $3, $4, $5, $6) RETURNING id`,
            [t.compteSourceId, t.compteDestId, t.montant, t.dateTransfert, t.libelle, auth.userId],
          );
          const id = r.rows[0]!.id;
          const commun = {
            exerciceId: exercice.id,
            montant: t.montant,
            date: t.dateTransfert,
            origineType: 'transfert' as const,
            origineId: id,
            userId: auth.userId,
          };
          const sortie = await this.enregistrer(tx, {
            ...commun,
            compteId: t.compteSourceId,
            sens: 'sortie',
            libelle: `Transfert vers ${libelles.get(t.compteDestId)} — ${t.libelle}`,
          });
          const entree = await this.enregistrer(tx, {
            ...commun,
            compteId: t.compteDestId,
            sens: 'entree',
            libelle: `Transfert depuis ${libelles.get(t.compteSourceId)} — ${t.libelle}`,
          });
          await this.audit.tracer(tx, {
            associationId: auth.associationId!,
            action: 'transfert.cree',
            entiteType: 'transfert',
            entiteId: id,
            apres: { ...t },
          });
          return [await this.mouvement(tx, sortie.id), await this.mouvement(tx, entree.id)];
        },
      ),
    );
    return reponse;
  }

  /**
   * RG-TRE-004 : ajustement (président), motif et pièce reçue obligatoires ; une sortie ne rend pas le solde
   * négatif. Le commissaire aux comptes est notifié.
   */
  async ajuster(auth: AuthRequete, a: AjustementCreation, cle?: string) {
    let notifications: ResultatPreparation[] = [];
    const { reponse } = await this.db.tx((tx) =>
      this.idempotence.executer(
        tx,
        { associationId: auth.associationId!, userId: auth.userId, cle, corps: a, statut: 201 },
        async () => {
          const piece = await tx.query<{ entite_type: string; entite_id: string; statut_upload: string }>(
            `SELECT entite_type, entite_id, statut_upload FROM pieces_jointes WHERE id = $1 AND deleted_at IS NULL`,
            [a.pieceJointeId],
          );
          const pj = piece.rows[0];
          if (
            !pj ||
            pj.entite_type !== 'ajustement' ||
            pj.entite_id !== a.id ||
            pj.statut_upload !== 'recu'
          ) {
            throw new ErreurMetier(
              'JUSTIFICATIF_REQUIS',
              'Pièce justificative reçue obligatoire (déclarée pour cet ajustement : entiteType « ajustement »)',
              [{ champ: 'pieceJointeId', code: 'JUSTIFICATIF_REQUIS', message: 'Pièce reçue obligatoire' }],
            );
          }
          const exercice = await this.exercicePour(tx, a.dateOperation, 'dateOperation');
          const compte = await this.compteActif(tx, a.compteId);
          try {
            await tx.query(
              `INSERT INTO ajustements (id, association_id, compte_id, sens, montant, date_operation, motif,
                                        piece_jointe_id, saisi_par)
               VALUES ($1, app_association_id(), $2, $3, $4, $5, $6, $7, $8)`,
              [a.id, a.compteId, a.sens, a.montant, a.dateOperation, a.motif, a.pieceJointeId, auth.userId],
            );
          } catch (e) {
            if (codeSql(e) === VIOLATION_UNICITE) {
              throw new ErreurMetier('CONFLIT_IDEMPOTENCE', 'Cet ajustement a déjà été enregistré');
            }
            throw e;
          }
          const m = await this.enregistrer(tx, {
            compteId: a.compteId,
            exerciceId: exercice.id,
            sens: a.sens,
            montant: a.montant,
            date: a.dateOperation,
            origineType: 'ajustement',
            origineId: a.id,
            libelle: `Ajustement — ${a.motif}`,
            userId: auth.userId,
          });
          await this.audit.tracer(tx, {
            associationId: auth.associationId!,
            action: 'ajustement.cree',
            entiteType: 'ajustement',
            entiteId: a.id,
            apres: { ...a, soldeApres: m.solde },
          });
          const association = await identiteAssociation(tx);
          notifications = [];
          for (const userId of await utilisateursDuRole(tx, 'commissaire')) {
            notifications.push(
              await this.notifications.preparer(tx, {
                code: 'ajustement_tresorerie',
                userId,
                variables: {
                  'association.sigle': association.sigle,
                  'compte.libelle': compte.libelle,
                  montant: montantSms(a.montant),
                  sens: a.sens === 'entree' ? 'en entree' : 'en sortie',
                  motif: a.motif,
                },
                origineType: 'ajustement',
                origineId: a.id,
                cleDedup: `ajustement:${a.id}:${userId}`,
              }),
            );
          }
          return this.mouvement(tx, m.id);
        },
      ),
    );
    await this.notifications.publier(notifications);
    return reponse;
  }
}

const filtresMouvements = z.object({
  compteId: z.uuid().optional(),
  exerciceId: z.uuid().optional(),
  du: z.iso.date().optional(),
  au: z.iso.date().optional(),
  origineType: z
    .enum(['paiement', 'annulation_paiement', 'depense', 'transfert', 'solde_initial', 'ajustement'])
    .optional(),
  limite: z.string().optional(),
  curseur: z.string().optional(),
});

/** Comptes de trésorerie et soldes (RF-043). */
@Controller('comptes')
export class ComptesController {
  constructor(private readonly tresorerie: TresorerieService) {}

  @Get()
  @Permission('tresorerie.lire')
  lister() {
    return this.tresorerie.listerComptes();
  }

  @Post()
  @Permission('tresorerie.transferer')
  creer(@Auth() auth: AuthRequete, @Body() corps: unknown) {
    return this.tresorerie.creerCompte(auth, valider(compteCreationSchema, corps));
  }

  @Patch(':id')
  @Permission('tresorerie.transferer')
  modifier(@Auth() auth: AuthRequete, @Param('id', idPipe) id: string, @Body() corps: unknown) {
    return this.tresorerie.modifierCompte(auth, id, valider(compteMajSchema, corps));
  }
}

/** Journal, transferts, ajustements (RF-046, RG-TRE-002, RG-TRE-004). */
@Controller()
export class JournalController {
  constructor(private readonly tresorerie: TresorerieService) {}

  @Get('mouvements')
  @Permission('tresorerie.lire')
  mouvements(@Query() query: unknown) {
    const f = valider(filtresMouvements, query);
    return this.tresorerie.listerMouvements({ ...f, limite: lireLimite(f.limite) });
  }

  @Post('transferts')
  @Permission('tresorerie.transferer')
  transferer(@Auth() auth: AuthRequete, @Body() corps: unknown, @Headers('idempotency-key') cle?: string) {
    return this.tresorerie.transferer(auth, valider(transfertSchema, corps), cle);
  }

  @Post('ajustements')
  @Permission('tresorerie.ajuster')
  ajuster(@Auth() auth: AuthRequete, @Body() corps: unknown, @Headers('idempotency-key') cle?: string) {
    return this.tresorerie.ajuster(auth, valider(ajustementSchema, corps), cle);
  }
}

@Module({
  imports: [NotificationsModule],
  controllers: [ComptesController, JournalController],
  providers: [TresorerieService],
  exports: [TresorerieService],
})
export class TresorerieModule {}
