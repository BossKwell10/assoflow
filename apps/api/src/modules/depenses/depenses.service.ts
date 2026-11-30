import { Injectable } from '@nestjs/common';
import {
  montantSms,
  validationsRequises,
  type DecisionDepense,
  type DepenseCreation,
  type DepenseMaj,
  type StatutDepense,
} from '@assoflow/contracts';
import type { AuthRequete } from '../../common/auth/auth-requete.js';
import {
  codeSql,
  conflitIdempotence,
  empreinte,
  introuvable,
  invalide,
  referenceInvalide,
  VIOLATION_UNICITE,
} from '../../common/base-de-donnees.js';
import { avecEtag, etagDe, verifierIfMatch } from '../../common/concurrence.js';
import { ErreurMetier } from '../../common/erreur-metier.js';
import { decoderCurseurTri, encoderCurseurTri } from '../../common/pagination.js';
import { DatabaseService, type Tx } from '../../infra/database.js';
import { AuditService } from '../audit/audit.service.js';
import { identiteAssociation } from '../notifications/diffusion.service.js';
import { NotificationsService, type ResultatPreparation } from '../notifications/notifications.service.js';
import { TresorerieService, utilisateursDuRole } from '../tresorerie/tresorerie.module.js';

interface LigneDepense {
  id: string;
  numero: string;
  libelle: string;
  montant: string;
  date_depense: string;
  categorie_id: string;
  categorie_libelle: string;
  beneficiaire: string;
  beneficiaire_membre_id: string | null;
  compte_id: string;
  compte_libelle: string;
  projet_id: string | null;
  projet_nom: string | null;
  exercice_id: string;
  statut: StatutDepense;
  validations_requises: 1 | 2;
  demandeur_id: string;
  demandeur_nom: string;
  payee_at: Date | null;
  payee_par_nom: string | null;
  motif_annulation: string | null;
  sync_version: string;
  created_at: Date;
  justificatifs: number;
}

interface LigneValidation {
  depense_id: string;
  valideur_id: string;
  valideur_nom: string;
  decision: 'approuvee' | 'rejetee';
  motif: string | null;
  delegation_id: string | null;
  created_at: Date;
}

interface LignePiece {
  id: string;
  entite_id: string;
  mime: string;
  taille_octets: string;
  sha256: string;
  statut_upload: string;
  created_at: Date;
}

const SELECT_DEPENSE = `
  SELECT d.id, d.numero, d.libelle, d.montant, d.date_depense, d.categorie_id, cd.libelle AS categorie_libelle,
         d.beneficiaire, d.beneficiaire_membre_id, d.compte_id, c.libelle AS compte_libelle, d.projet_id,
         p.nom AS projet_nom, d.exercice_id, d.statut, d.validations_requises, d.demandeur_id,
         trim(u.prenoms || ' ' || u.nom) AS demandeur_nom, d.payee_at,
         CASE WHEN up.id IS NULL THEN NULL ELSE trim(up.prenoms || ' ' || up.nom) END AS payee_par_nom,
         d.motif_annulation, d.sync_version, d.created_at,
         (SELECT count(*)::int FROM pieces_jointes pj
           WHERE pj.entite_type = 'depense' AND pj.entite_id = d.id AND pj.statut_upload = 'recu'
             AND pj.deleted_at IS NULL) AS justificatifs
    FROM depenses d
    JOIN categories_depense cd ON cd.id = d.categorie_id
    JOIN comptes_tresorerie c ON c.id = d.compte_id
    JOIN users u ON u.id = d.demandeur_id
    LEFT JOIN users up ON up.id = d.payee_par
    LEFT JOIN projets p ON p.id = d.projet_id`;

const jourGmt = () => new Date().toISOString().slice(0, 10);

/** Droit de validation d'un utilisateur (RG-DEP-004) : par son rôle, ou par une délégation active. */
export interface DroitValidation {
  parRole: boolean;
  president: boolean;
  /** Délégation active de `depense.valider` (la plus favorable : celle d'un président d'abord). */
  delegation: { id: string; dePresident: boolean } | null;
}

export interface OptionsCreationDepense {
  /** Dépense poussée par un appareil (docs/05 §5.2). */
  synchronisation?: boolean;
}

/**
 * Dépenses (E7-04 à E7-09, RG-DEP-001 à 011) : création soumise, validation simple ou double (président ou son
 * délégataire requis), notification du demandeur, paiement avec justificatif et mouvement de sortie, annulation.
 */
@Injectable()
export class DepensesService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly tresorerie: TresorerieService,
    private readonly notifications: NotificationsService,
  ) {}

  // --- Lecture ----------------------------------------------------------------------------------------------

  async droitValidation(tx: Tx, userId: string): Promise<DroitValidation> {
    const r = await tx.query<{ president: boolean; par_role: boolean }>(
      `SELECT coalesce(bool_or(r.code = 'president'), false) AS president,
              coalesce(bool_or('depense.valider' = ANY(r.permissions)), false) AS par_role
         FROM acces_association a JOIN roles r ON r.id = a.role_id
        WHERE a.user_id = $1 AND a.statut = 'actif'
          AND (a.mandat_debut IS NULL OR a.mandat_debut <= current_date)
          AND (a.mandat_fin IS NULL OR a.mandat_fin >= current_date)`,
      [userId],
    );
    const d = await tx.query<{ id: string; de_president: boolean }>(
      `SELECT d.id, EXISTS (SELECT 1 FROM acces_association a JOIN roles r ON r.id = a.role_id
                             WHERE a.user_id = d.delegant_id AND a.statut = 'actif' AND r.code = 'president')
                    AS de_president
         FROM delegations d
        WHERE d.delegataire_id = $1 AND d.permission = 'depense.valider' AND d.annulee_at IS NULL
          AND d.debut <= now() AND d.fin > now()
        ORDER BY 2 DESC, d.fin DESC LIMIT 1`,
      [userId],
    );
    const droit = r.rows[0]!;
    return {
      parRole: droit.par_role,
      president: droit.president,
      delegation: d.rows[0] ? { id: d.rows[0].id, dePresident: d.rows[0].de_president } : null,
    };
  }

  private async dtos(tx: Tx, auth: AuthRequete, lignes: LigneDepense[]) {
    const ids = lignes.map((l) => l.id);
    const validations = ids.length
      ? (
          await tx.query<LigneValidation>(
            `SELECT v.depense_id, v.valideur_id, trim(u.prenoms || ' ' || u.nom) AS valideur_nom, v.decision,
                    v.motif, v.delegation_id, v.created_at
               FROM validations_depense v JOIN users u ON u.id = v.valideur_id
              WHERE v.depense_id = ANY($1::uuid[]) ORDER BY v.created_at`,
            [ids],
          )
        ).rows
      : [];
    const pieces = ids.length
      ? (
          await tx.query<LignePiece>(
            `SELECT id, entite_id, mime, taille_octets, sha256, statut_upload, created_at FROM pieces_jointes
              WHERE entite_type = 'depense' AND entite_id = ANY($1::uuid[]) AND deleted_at IS NULL
              ORDER BY created_at`,
            [ids],
          )
        ).rows
      : [];
    const peutValiderRole = auth.permissions.includes('depense.valider');
    return lignes.map((l) => {
      const vs = validations.filter((v) => v.depense_id === l.id);
      return avecEtag(
        {
          id: l.id,
          numero: l.numero,
          libelle: l.libelle,
          montant: Number(l.montant),
          dateDepense: l.date_depense,
          categorieId: l.categorie_id,
          categorieLibelle: l.categorie_libelle,
          beneficiaire: l.beneficiaire,
          beneficiaireMembreId: l.beneficiaire_membre_id,
          compteId: l.compte_id,
          compteLibelle: l.compte_libelle,
          projetId: l.projet_id,
          projetNom: l.projet_nom,
          exerciceId: l.exercice_id,
          statut: l.statut,
          validationsRequises: l.validations_requises,
          validations: vs.map((v) => ({
            valideur: { id: v.valideur_id, nom: v.valideur_nom },
            decision: v.decision,
            motif: v.motif,
            parDelegation: v.delegation_id !== null,
            date: v.created_at.toISOString(),
          })),
          demandeur: { id: l.demandeur_id, nom: l.demandeur_nom },
          piecesJointes: pieces
            .filter((p) => p.entite_id === l.id)
            .map((p) => ({
              id: p.id,
              entiteType: 'depense',
              entiteId: p.entite_id,
              mime: p.mime,
              tailleOctets: Number(p.taille_octets),
              sha256: p.sha256,
              statutUpload: p.statut_upload,
              createdAt: p.created_at.toISOString(),
            })),
          payeeAt: l.payee_at?.toISOString() ?? null,
          payeePar: l.payee_par_nom,
          motifAnnulation: l.motif_annulation,
          createdAt: l.created_at.toISOString(),
          // RG-DEP-003 : jamais sa propre dépense ; une seule décision par valideur.
          peutValider:
            peutValiderRole &&
            l.statut === 'soumise' &&
            l.demandeur_id !== auth.userId &&
            !vs.some((v) => v.valideur_id === auth.userId),
          peutPayer:
            l.statut === 'validee' && auth.permissions.includes('depense.payer') && l.justificatifs > 0,
          peutAnnuler:
            (l.statut === 'soumise' || l.statut === 'validee') &&
            auth.permissions.includes('depense.annuler'),
          alerteSolde: null as boolean | null,
        },
        l.sync_version,
      );
    });
  }

  private async ligne(tx: Tx, id: string, verrouiller = false): Promise<LigneDepense> {
    if (verrouiller) await tx.query(`SELECT 1 FROM depenses WHERE id = $1 FOR UPDATE`, [id]);
    const r = await tx.query<LigneDepense>(`${SELECT_DEPENSE} WHERE d.id = $1`, [id]);
    if (!r.rows[0]) throw introuvable('Dépense introuvable');
    return r.rows[0];
  }

  async dto(tx: Tx, auth: AuthRequete, id: string) {
    return (await this.dtos(tx, auth, [await this.ligne(tx, id)]))[0]!;
  }

  lire(auth: AuthRequete, id: string) {
    return this.db.tx((tx) => this.dto(tx, auth, id));
  }

  lister(
    auth: AuthRequete,
    f: {
      statut?: string;
      categorieId?: string;
      projetId?: string;
      du?: string;
      au?: string;
      limite: number;
      curseur?: string;
    },
  ) {
    const params: unknown[] = [];
    const p = (v: unknown) => {
      params.push(v);
      return `$${params.length}`;
    };
    const conditions = ['true'];
    if (f.statut) conditions.push(`d.statut = ${p(f.statut)}`);
    if (f.categorieId) conditions.push(`d.categorie_id = ${p(f.categorieId)}`);
    if (f.projetId) conditions.push(`d.projet_id = ${p(f.projetId)}`);
    if (f.du) conditions.push(`d.date_depense >= ${p(f.du)}::date`);
    if (f.au) conditions.push(`d.date_depense <= ${p(f.au)}::date`);
    const position = decoderCurseurTri(f.curseur, 'date');
    if (position) {
      conditions.push(`(d.date_depense, d.id) < (${p(position.valeur)}::date, ${p(position.id)}::uuid)`);
    }
    return this.db.tx(async (tx) => {
      const r = await tx.query<LigneDepense>(
        `${SELECT_DEPENSE} WHERE ${conditions.join(' AND ')}
          ORDER BY d.date_depense DESC, d.id DESC LIMIT ${p(f.limite + 1)}`,
        params,
      );
      const lignes = r.rows.slice(0, f.limite);
      const derniere = r.rows.length > f.limite ? lignes[lignes.length - 1]! : null;
      return {
        donnees: await this.dtos(tx, auth, lignes),
        page: {
          curseurSuivant: derniere
            ? encoderCurseurTri({ tri: 'date', valeur: derniere.date_depense, id: derniere.id })
            : null,
          total: null,
        },
      };
    });
  }

  /** RF-ADM-030 : dépenses soumises que l'utilisateur peut encore décider, plus anciennes d'abord. */
  aValider(auth: AuthRequete) {
    return this.db.tx(async (tx) => {
      const r = await tx.query<LigneDepense>(
        `${SELECT_DEPENSE}
          WHERE d.statut = 'soumise' AND d.demandeur_id <> $1
            AND NOT EXISTS (SELECT 1 FROM validations_depense v WHERE v.depense_id = d.id AND v.valideur_id = $1)
          ORDER BY d.created_at, d.id LIMIT 200`,
        [auth.userId],
      );
      return this.dtos(tx, auth, r.rows);
    });
  }

  // --- Création et modification (E7-04, RG-DEP-001, 002, 010) ----------------------------------------------

  private async verifierReferences(
    tx: Tx,
    p: { categorieId?: string; projetId?: string | null; beneficiaireMembreId?: string | null },
  ): Promise<void> {
    if (p.categorieId) {
      const c = await tx.query<{ actif: boolean }>(`SELECT actif FROM categories_depense WHERE id = $1`, [
        p.categorieId,
      ]);
      if (!c.rows[0]) throw referenceInvalide('categorieId', 'Catégorie de dépense introuvable');
      if (!c.rows[0].actif) throw invalide('categorieId', 'CATEGORIE_INACTIVE', 'Catégorie désactivée');
    }
    if (p.projetId) {
      const pr = await tx.query<{ statut: string; nom: string }>(
        `SELECT statut, nom FROM projets WHERE id = $1 AND deleted_at IS NULL`,
        [p.projetId],
      );
      if (!pr.rows[0]) throw referenceInvalide('projetId', 'Projet introuvable');
      // RG-PRJ-001 : un projet clôturé ou abandonné n'accepte plus de dépense.
      if (pr.rows[0].statut === 'cloture' || pr.rows[0].statut === 'abandonne') {
        throw invalide(
          'projetId',
          'PROJET_FERME',
          `Le projet « ${pr.rows[0].nom} » n’accepte plus de dépense`,
        );
      }
    }
    if (p.beneficiaireMembreId) {
      const m = await tx.query(`SELECT 1 FROM membres WHERE id = $1 AND deleted_at IS NULL`, [
        p.beneficiaireMembreId,
      ]);
      if (!m.rows[0]) throw referenceInvalide('beneficiaireMembreId', 'Membre bénéficiaire introuvable');
    }
  }

  /** Valideurs possibles d'une dépense (rôle ou délégation active), hors demandeur (RG-DEP-003, RF-ADM-034). */
  private async valideurs(tx: Tx, demandeurId: string): Promise<string[]> {
    const r = await tx.query<{ user_id: string }>(
      `SELECT a.user_id FROM acces_association a JOIN roles r ON r.id = a.role_id
        WHERE a.statut = 'actif' AND 'depense.valider' = ANY(r.permissions) AND a.user_id <> $1
       UNION
       SELECT d.delegataire_id FROM delegations d
        WHERE d.permission = 'depense.valider' AND d.annulee_at IS NULL AND d.debut <= now() AND d.fin > now()
          AND d.delegataire_id <> $1`,
      [demandeurId],
    );
    return r.rows.map((x) => x.user_id);
  }

  /** E7-04 : dépense `soumise`, id client (idempotence), numéro `DEP-AAAA-NNNNNN`, double validation figée. */
  async creer(auth: AuthRequete, p: DepenseCreation, options: OptionsCreationDepense = {}) {
    const emp = empreinte(p);
    let notifications: ResultatPreparation[] = [];
    const resultat = await this.db.tx(async (tx) => {
      await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`depense:${p.id}`]);
      const existant = await tx.query<{ empreinte_creation: string | null }>(
        `SELECT empreinte_creation FROM depenses WHERE id = $1`,
        [p.id],
      );
      if (existant.rows[0]) {
        if (existant.rows[0].empreinte_creation !== emp) throw conflitIdempotence();
        return { dto: await this.dto(tx, auth, p.id), cree: false };
      }
      const exercice = await this.tresorerie.exercicePour(tx, p.dateDepense, 'dateDepense');
      await this.tresorerie.compteActif(tx, p.compteId);
      await this.verifierReferences(tx, p);
      const seuil = await tx.query<{ seuil: string }>(
        `SELECT seuil_double_validation AS seuil FROM associations WHERE id = app_association_id()`,
      );
      const requises = validationsRequises(p.montant, Number(seuil.rows[0]!.seuil));
      const n = await tx.query<{ annee: number; n: string }>(
        `SELECT extract(year FROM now() AT TIME ZONE 'UTC')::int AS annee,
                app_prochain_numero('depense', extract(year FROM now() AT TIME ZONE 'UTC')::smallint) AS n`,
      );
      const numero = `DEP-${n.rows[0]!.annee}-${String(n.rows[0]!.n).padStart(6, '0')}`;
      try {
        await tx.query(
          `INSERT INTO depenses (id, association_id, numero, libelle, montant, date_depense, categorie_id, beneficiaire,
                                 beneficiaire_membre_id, compte_id, projet_id, exercice_id, validations_requises,
                                 demandeur_id, appareil_id, empreinte_creation)
           VALUES ($1, app_association_id(), $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
          [
            p.id,
            numero,
            p.libelle,
            p.montant,
            p.dateDepense,
            p.categorieId,
            p.beneficiaire,
            p.beneficiaireMembreId ?? null,
            p.compteId,
            p.projetId ?? null,
            exercice.id,
            requises,
            auth.userId,
            auth.appareilId ?? null,
            emp,
          ],
        );
      } catch (e) {
        if (codeSql(e) === VIOLATION_UNICITE) throw conflitIdempotence();
        throw e;
      }
      await this.audit.tracer(tx, {
        associationId: auth.associationId!,
        action: 'depense.creee',
        entiteType: 'depense',
        entiteId: p.id,
        apres: {
          ...p,
          numero,
          validationsRequises: requises,
          ...(options.synchronisation ? { source: 'synchronisation' } : {}),
        },
      });
      // RF-ADM-034 : les valideurs possibles sont prévenus.
      const association = await identiteAssociation(tx);
      notifications = [];
      for (const userId of await this.valideurs(tx, auth.userId)) {
        notifications.push(
          await this.notifications.preparer(tx, {
            code: 'depense_a_valider',
            userId,
            variables: {
              'association.sigle': association.sigle,
              'depense.numero': numero,
              'depense.montant': montantSms(p.montant),
            },
            origineType: 'depense',
            origineId: p.id,
            cleDedup: `depense_a_valider:${p.id}:${userId}`,
          }),
        );
      }
      return { dto: await this.dto(tx, auth, p.id), cree: true };
    });
    await this.notifications.publier(notifications);
    return resultat;
  }

  /** RG-DEP-010 : libellé, catégorie, bénéficiaire et projet modifiables tant que la dépense est soumise. */
  modifier(auth: AuthRequete, id: string, p: DepenseMaj, ifMatch: string | undefined) {
    return this.db.tx(async (tx) => {
      const l = await this.ligne(tx, id, true);
      verifierIfMatch(ifMatch, etagDe(l.sync_version), auth.canal);
      if (l.statut !== 'soumise') {
        throw new ErreurMetier('ETAT_INCOMPATIBLE', 'Seule une dépense soumise peut être modifiée');
      }
      await this.verifierReferences(tx, p);
      const colonnes: Record<keyof DepenseMaj, string> = {
        libelle: 'libelle',
        categorieId: 'categorie_id',
        beneficiaire: 'beneficiaire',
        beneficiaireMembreId: 'beneficiaire_membre_id',
        projetId: 'projet_id',
      };
      const champs = (Object.keys(p) as (keyof DepenseMaj)[]).filter((k) => p[k] !== undefined);
      if (champs.length > 0) {
        await tx.query(
          `UPDATE depenses SET ${champs.map((k, i) => `${colonnes[k]} = $${i + 2}`).join(', ')} WHERE id = $1`,
          [id, ...champs.map((k) => p[k])],
        );
        const avant: Record<string, unknown> = {
          libelle: l.libelle,
          categorieId: l.categorie_id,
          beneficiaire: l.beneficiaire,
          beneficiaireMembreId: l.beneficiaire_membre_id,
          projetId: l.projet_id,
        };
        await this.audit.tracer(tx, {
          associationId: auth.associationId!,
          action: 'depense.modifiee',
          entiteType: 'depense',
          entiteId: id,
          avant: Object.fromEntries(champs.map((k) => [k, avant[k]])),
          apres: Object.fromEntries(champs.map((k) => [k, p[k]])),
        });
      }
      return this.dto(tx, auth, id);
    });
  }

  // --- Validation (E7-05, E7-06, RG-DEP-003 à 007) ---------------------------------------------------------

  async decider(auth: AuthRequete, id: string, d: DecisionDepense) {
    let notification: ResultatPreparation | null = null;
    const dto = await this.db.tx(async (tx) => {
      const l = await this.ligne(tx, id, true);
      if (l.statut !== 'soumise') {
        throw new ErreurMetier(
          'ETAT_INCOMPATIBLE',
          `La dépense ${l.numero} n’est plus en attente de validation`,
        );
      }
      if (l.demandeur_id === auth.userId) {
        throw new ErreurMetier(
          'AUTO_VALIDATION_INTERDITE',
          'Vous ne pouvez pas valider votre propre dépense, même par délégation (RG-DEP-003)',
        );
      }
      const precedentes = await tx.query<{
        valideur_id: string;
        decision: string;
        delegation_id: string | null;
      }>(`SELECT valideur_id, decision, delegation_id FROM validations_depense WHERE depense_id = $1`, [id]);
      if (precedentes.rows.some((v) => v.valideur_id === auth.userId)) {
        throw new ErreurMetier('VALIDEUR_DEJA_DECIDE', 'Vous vous êtes déjà prononcé sur cette dépense');
      }
      const droit = await this.droitValidation(tx, auth.userId);
      if (!droit.parRole && !droit.delegation) {
        throw new ErreurMetier('PERMISSION_REFUSEE', 'Permission requise : depense.valider');
      }
      const delegationId = droit.parRole ? null : droit.delegation!.id;
      let statut: StatutDepense = 'soumise';
      if (d.decision === 'rejetee') {
        statut = 'rejetee';
      } else {
        const approbations = precedentes.rows.filter((v) => v.decision === 'approuvee');
        if (approbations.length + 1 >= l.validations_requises) {
          // RG-DEP-004 [D] : en double validation, l'une des deux vient du président ou de son délégataire.
          if (l.validations_requises === 2) {
            const moi = droit.president || (!droit.parRole && droit.delegation!.dePresident);
            const premier = approbations[0]!;
            const autre = await this.estPresidentiel(tx, premier.valideur_id, premier.delegation_id);
            if (!moi && !autre) {
              throw new ErreurMetier(
                'PRESIDENT_REQUIS',
                'La seconde validation doit venir du président ou de son délégataire (RG-DEP-004)',
              );
            }
          }
          statut = 'validee';
        }
      }
      await tx.query(
        `INSERT INTO validations_depense (association_id, depense_id, valideur_id, decision, motif, delegation_id)
         VALUES (app_association_id(), $1, $2, $3, $4, $5)`,
        [id, auth.userId, d.decision, d.motif ?? null, delegationId],
      );
      if (statut !== l.statut) await tx.query(`UPDATE depenses SET statut = $2 WHERE id = $1`, [id, statut]);
      await this.audit.tracer(tx, {
        associationId: auth.associationId!,
        action: d.decision === 'rejetee' ? 'depense.rejetee' : 'depense.approuvee',
        entiteType: 'depense',
        entiteId: id,
        avant: { statut: l.statut },
        apres: { statut, decision: d.decision, motif: d.motif ?? null, delegationId },
      });
      // RG-DEP-006 / RF-ADM-034 : le demandeur est notifié de chaque décision.
      const association = await identiteAssociation(tx);
      const decision =
        d.decision === 'rejetee'
          ? `rejetee. Motif : ${d.motif}`
          : statut === 'validee'
            ? 'validee, prete a etre payee'
            : 'approuvee (1 validation sur 2)';
      notification = await this.notifications.preparer(tx, {
        code: 'depense_decision',
        userId: l.demandeur_id,
        variables: { 'association.sigle': association.sigle, 'depense.numero': l.numero, decision },
        origineType: 'depense',
        origineId: id,
        cleDedup: `depense_decision:${id}:${auth.userId}`,
      });
      return this.dto(tx, auth, id);
    });
    await this.notifications.publier([notification]);
    return dto;
  }

  /** Le valideur est-il président, ou a-t-il décidé par délégation d'un président ? */
  private async estPresidentiel(tx: Tx, userId: string, delegationId: string | null): Promise<boolean> {
    const r = await tx.query<{ ok: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM acces_association a JOIN roles r ON r.id = a.role_id
                       WHERE a.user_id = $1 AND a.statut = 'actif' AND r.code = 'president')
           OR EXISTS (SELECT 1 FROM delegations d JOIN acces_association a ON a.user_id = d.delegant_id
                        JOIN roles r ON r.id = a.role_id
                       WHERE d.id = $2 AND a.statut = 'actif' AND r.code = 'president') AS ok`,
      [userId, delegationId],
    );
    return r.rows[0]!.ok;
  }

  // --- Paiement (E7-08, RG-DEP-008, 011) et annulation (E7-09, RG-DEP-009) ------------------------------------

  async payer(auth: AuthRequete, id: string) {
    let notifications: ResultatPreparation[] = [];
    const dto = await this.db.tx(async (tx) => {
      const l = await this.ligne(tx, id, true);
      if (l.statut !== 'validee') {
        throw new ErreurMetier(
          'ETAT_INCOMPATIBLE',
          `La dépense ${l.numero} doit être validée avant d’être payée`,
        );
      }
      if (l.justificatifs === 0) {
        throw new ErreurMetier(
          'JUSTIFICATIF_REQUIS',
          'Au moins une pièce justificative reçue est obligatoire (photo d’une attestation acceptée, RF-041)',
        );
      }
      const date = jourGmt();
      const exercice = await this.tresorerie.exercicePour(tx, date, 'datePaiement');
      const montant = Number(l.montant);
      const m = await this.tresorerie.enregistrer(tx, {
        compteId: l.compte_id,
        exerciceId: exercice.id,
        sens: 'sortie',
        montant,
        date,
        origineType: 'depense',
        origineId: id,
        libelle: `Dépense ${l.numero} — ${l.libelle}`,
        userId: auth.userId,
        categorieDepenseId: l.categorie_id,
        projetId: l.projet_id,
      });
      await tx.query(`UPDATE depenses SET statut = 'payee', payee_at = now(), payee_par = $2 WHERE id = $1`, [
        id,
        auth.userId,
      ]);
      // RG-DEP-011 : solde sous le seuil d'alerte → avertissement non bloquant et notification au président.
      const seuil = Number(
        (
          await tx.query<{ seuil: string }>(
            `SELECT seuil_alerte_solde AS seuil FROM associations WHERE id = app_association_id()`,
          )
        ).rows[0]!.seuil,
      );
      const alerte = seuil > 0 && m.solde < seuil;
      await this.audit.tracer(tx, {
        associationId: auth.associationId!,
        action: 'depense.payee',
        entiteType: 'depense',
        entiteId: id,
        avant: { statut: 'validee' },
        apres: { statut: 'payee', montant, compteId: l.compte_id, soldeApres: m.solde, alerteSolde: alerte },
      });
      notifications = [];
      if (alerte) {
        const association = await identiteAssociation(tx);
        for (const userId of await utilisateursDuRole(tx, 'president')) {
          notifications.push(
            await this.notifications.preparer(tx, {
              code: 'alerte_solde',
              userId,
              variables: {
                'association.sigle': association.sigle,
                'compte.libelle': m.libelleCompte,
                'compte.solde': montantSms(m.solde),
              },
              origineType: 'depense',
              origineId: id,
              cleDedup: `alerte_solde:${id}:${userId}`,
            }),
          );
        }
      }
      return { ...(await this.dto(tx, auth, id)), alerteSolde: alerte };
    });
    await this.notifications.publier(notifications);
    return dto;
  }

  annuler(auth: AuthRequete, id: string, motif: string) {
    return this.db.tx(async (tx) => {
      const l = await this.ligne(tx, id, true);
      if (l.statut !== 'soumise' && l.statut !== 'validee') {
        throw new ErreurMetier(
          'ETAT_INCOMPATIBLE',
          l.statut === 'payee'
            ? 'Une dépense payée ne s’annule pas : corrigez par un ajustement (RG-TRE-004)'
            : `La dépense ${l.numero} est déjà ${l.statut}`,
        );
      }
      await tx.query(`UPDATE depenses SET statut = 'annulee', motif_annulation = $2 WHERE id = $1`, [
        id,
        motif,
      ]);
      await this.audit.tracer(tx, {
        associationId: auth.associationId!,
        action: 'depense.annulee',
        entiteType: 'depense',
        entiteId: id,
        avant: { statut: l.statut },
        apres: { statut: 'annulee', motif },
      });
      return this.dto(tx, auth, id);
    });
  }
}
