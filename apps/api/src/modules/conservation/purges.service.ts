import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type { ContexteRequete } from '../../common/contexte.js';
import { DatabaseService } from '../../infra/database.js';
import { FilesService } from '../../infra/files/files.js';
import { STOCKAGE_OBJETS, type StockageObjets } from '../../infra/stockage/stockage-objets.js';
import { AuditService } from '../audit/audit.service.js';
import { MembresService } from '../membres/membres.service.js';
import { DUREES_FIXES, lireDureesConservation, type DureesConservation } from './durees.js';

/** Compteurs d'une exécution de `purge.donnees` (journalisés et tracés dans l'audit plateforme). */
export interface BilanPurge {
  durees: DureesConservation & typeof DUREES_FIXES;
  /** Hors tenant. */
  otpSupprimes: number;
  sessionsSupprimees: number;
  idempotencePlateformeSupprimee: number;
  demandesRejeteesSupprimees: number;
  /** Par tenant (cumul). */
  associations: number;
  associationsEnEchec: number;
  notificationsEffacees: number;
  idempotenceSupprimee: number;
  membresAnonymises: number;
  /** Membres éligibles laissés en l'état : accès à l'application encore actif (à révoquer d'abord). */
  membresIgnores: number;
}

interface BilanTenant {
  notificationsEffacees: number;
  idempotenceSupprimee: number;
  membresAnonymises: number;
  membresIgnores: number;
}

/** Motif porté par l'audit `membre.anonymise` d'une anonymisation par la purge. */
export const MOTIF_ANONYMISATION_PURGE = 'Conservation : désactivé depuis plus de 5 ans (docs/03 §10)';

/**
 * Purges et durées de conservation (E10-04, RF-SUP-044, docs/03 §10), job `purge.donnees` à 04:00 GMT.
 * Idempotent : une seconde exécution ne trouve plus rien. Tables hors tenant dans une transaction plateforme ;
 * chaque association (active, suspendue ou archivée) dans sa transaction et son contexte RLS, une erreur n'arrêtant
 * pas les autres. Jamais d'écriture financière ni d'audit (10 ans, archivage froid hors périmètre) ; les fichiers
 * d'export (7 jours) restent purgés par `exports.purger`.
 */
@Injectable()
export class PurgesService implements OnModuleInit {
  private readonly logger = new Logger('Purges');

  constructor(
    private readonly db: DatabaseService,
    private readonly files: FilesService,
    private readonly audit: AuditService,
    private readonly membres: MembresService,
    @Inject(STOCKAGE_OBJETS) private readonly stockage: StockageObjets,
  ) {}

  onModuleInit(): void {
    this.files.planifier({ nom: 'purge.donnees', cron: '0 4 * * *', executer: () => this.executer() });
  }

  /** Exécution complète (job planifié, tests, exploitation). */
  async executer(): Promise<BilanPurge> {
    const plateforme: ContexteRequete = { requestId: 'job-purge-donnees', rolePlateforme: 'super_admin' };
    const { durees, associations } = await this.db.tx(
      async (tx) => ({
        durees: await lireDureesConservation(tx),
        associations: (await tx.query<{ id: string }>(`SELECT id FROM associations ORDER BY id`)).rows,
      }),
      plateforme,
    );
    const horsTenant = await this.purgerHorsTenant(durees, plateforme);
    const bilan: BilanPurge = {
      durees: { ...durees, ...DUREES_FIXES },
      ...horsTenant,
      associations: associations.length,
      associationsEnEchec: 0,
      notificationsEffacees: 0,
      idempotenceSupprimee: 0,
      membresAnonymises: 0,
      membresIgnores: 0,
    };
    for (const a of associations) {
      try {
        const t = await this.purgerAssociation(a.id, durees);
        bilan.notificationsEffacees += t.notificationsEffacees;
        bilan.idempotenceSupprimee += t.idempotenceSupprimee;
        bilan.membresAnonymises += t.membresAnonymises;
        bilan.membresIgnores += t.membresIgnores;
      } catch (e) {
        bilan.associationsEnEchec++;
        this.logger.error(`Purge de l'association ${a.id} en échec : ${(e as Error).message}`);
      }
    }
    await this.db.tx(
      (tx) =>
        this.audit.tracer(tx, {
          associationId: null,
          acteurId: null,
          acteurType: 'systeme',
          action: 'conservation.purge_executee',
          entiteType: 'conservation',
          apres: { ...bilan },
        }),
      plateforme,
    );
    this.logger.log(
      `Purge des données : ${Object.entries(bilan)
        .filter(([k]) => k !== 'durees')
        .map(([k, v]) => `${k}=${String(v)}`)
        .join(' ')}`,
    );
    return bilan;
  }

  /** OTP (24 h), sessions terminées (90 j), idempotence plateforme (7 j), demandes rejetées (paramètre). */
  private async purgerHorsTenant(durees: DureesConservation, contexte: ContexteRequete) {
    const { resultat, pieces } = await this.db.tx(async (tx) => {
      const otp = await tx.query(
        `DELETE FROM otp_codes WHERE created_at < now() - make_interval(hours => $1)`,
        [DUREES_FIXES.otpHeures],
      );
      // Session terminée = révoquée (date de révocation) ou expirée (date d'expiration). Une session conservée qui
      // désigne une session supprimée comme remplaçante perd ce lien (rotation trop ancienne pour être rejouée).
      const finies = `SELECT id FROM sessions
                       WHERE coalesce(revoque_at, expire_at) < now() - make_interval(days => $1)`;
      await tx.query(
        `UPDATE sessions SET remplace_par = NULL
          WHERE remplace_par IN (${finies}) AND id NOT IN (${finies})`,
        [durees.sessionsJours],
      );
      const sessions = await tx.query(`DELETE FROM sessions WHERE id IN (${finies})`, [durees.sessionsJours]);
      const idem = await tx.query(
        `DELETE FROM idempotence_plateforme WHERE created_at < now() - make_interval(days => $1)`,
        [DUREES_FIXES.idempotenceJours],
      );
      const demandes = await tx.query<{ pieces: { cle?: unknown }[] | null }>(
        `DELETE FROM demandes_association
          WHERE statut = 'rejetee' AND coalesce(traite_at, created_at) < now() - make_interval(days => $1)
          RETURNING pieces`,
        [durees.demandesRejeteesJours],
      );
      return {
        resultat: {
          otpSupprimes: otp.rowCount ?? 0,
          sessionsSupprimees: sessions.rowCount ?? 0,
          idempotencePlateformeSupprimee: idem.rowCount ?? 0,
          demandesRejeteesSupprimees: demandes.rowCount ?? 0,
        },
        pieces: demandes.rows.flatMap((d) =>
          (Array.isArray(d.pieces) ? d.pieces : [])
            .map((p) => p.cle)
            .filter((c): c is string => typeof c === 'string'),
        ),
      };
    }, contexte);
    for (const cle of pieces) await this.supprimerObjet(cle);
    return resultat;
  }

  /**
   * Un tenant, une transaction : contenu des notifications envoyées effacé (compteurs, statuts et unités conservés),
   * clés d'idempotence de plus de 7 jours supprimées, membres désactivés depuis plus de 5 ans anonymisés
   * (RG-MBR-009, acteur système, audit `membre.anonymise` dans la chaîne du tenant).
   */
  async purgerAssociation(associationId: string, durees: DureesConservation): Promise<BilanTenant> {
    const contexte: ContexteRequete = { requestId: `job-purge-donnees-${associationId}`, associationId };
    const { bilan, photos } = await this.db.tx(async (tx) => {
      const notifications = await tx.query(
        `UPDATE notifications SET contenu = '', destinataire = '', derniere_erreur = NULL, contenu_efface_at = now()
          WHERE contenu_efface_at IS NULL AND statut <> 'en_attente'
            AND created_at < now() - make_interval(days => $1)`,
        [durees.notificationsJours],
      );
      const idempotence = await tx.query(
        `DELETE FROM idempotence WHERE created_at < now() - make_interval(days => $1)`,
        [DUREES_FIXES.idempotenceJours],
      );
      const eligibles = await tx.query<{ id: string; a_acces_app: boolean }>(
        `SELECT m.id,
                EXISTS (SELECT 1 FROM acces_association a
                         WHERE a.statut = 'actif' AND (a.membre_id = m.id OR a.user_id = m.user_id)) AS a_acces_app
           FROM membres m
          WHERE m.etat = 'desactive' AND m.anonymise_at IS NULL
            AND m.desactive_at < now() - make_interval(years => $1)
          ORDER BY m.id`,
        [DUREES_FIXES.membresDesactivesAnnees],
      );
      const photos: string[] = [];
      let ignores = 0;
      for (const m of eligibles.rows) {
        if (m.a_acces_app) {
          ignores++;
          continue;
        }
        const photo = await this.membres.anonymiserFiche(
          tx,
          m.id,
          associationId,
          MOTIF_ANONYMISATION_PURGE,
          true,
        );
        if (photo) photos.push(photo);
      }
      if (ignores > 0) {
        this.logger.warn(
          `Association ${associationId} : ${ignores} membre(s) désactivé(s) depuis plus de 5 ans gardent un accès ` +
            `actif à l'application, anonymisation reportée`,
        );
      }
      return {
        bilan: {
          notificationsEffacees: notifications.rowCount ?? 0,
          idempotenceSupprimee: idempotence.rowCount ?? 0,
          membresAnonymises: eligibles.rows.length - ignores,
          membresIgnores: ignores,
        },
        photos,
      };
    }, contexte);
    for (const cle of photos) await this.membres.supprimerPhoto(cle);
    return bilan;
  }

  private async supprimerObjet(cle: string): Promise<void> {
    try {
      await this.stockage.supprimer(cle);
    } catch (e) {
      this.logger.warn(`Suppression de l'objet ${cle} impossible : ${(e as Error).message}`);
    }
  }
}
