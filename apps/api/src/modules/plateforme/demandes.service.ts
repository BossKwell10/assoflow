import { Injectable } from '@nestjs/common';
import { masquerTelephone } from '@assoflow/contracts';
import type { z } from 'zod';
import type { AuthRequete } from '../../common/auth/auth-requete.js';
import { contexteCourant } from '../../common/contexte.js';
import { ErreurMetier } from '../../common/erreur-metier.js';
import { decoderCurseur } from '../../common/pagination.js';
import { DatabaseService, type Tx } from '../../infra/database.js';
import { AssociationsService } from '../associations/associations.service.js';
import { AuditService } from '../audit/audit.service.js';
import { AssociationsPlateformeService } from './associations-plateforme.service.js';
import { ctxPlateforme, paginer } from './commun.js';
import type { demandeAssociationSchema } from './schemas.js';

interface LigneDemande {
  id: string;
  nom: string;
  village: string;
  region: string;
  recepisse_numero: string | null;
  demandeur_nom: string;
  demandeur_tel: string;
  demandeur_role: string;
  pieces: { cle: string; nom: string; mime: string }[];
  statut: 'en_attente' | 'validee' | 'rejetee';
  motif_rejet: string | null;
  association_id: string | null;
  created_at: Date;
  curseur_ts: string;
}

const SELECT_DEMANDE = `SELECT id, nom, village, region, recepisse_numero, demandeur_nom, demandeur_tel,
       demandeur_role, pieces, statut, motif_rejet, association_id, created_at, created_at::text AS curseur_ts
  FROM demandes_association`;

/** Anti-abus du formulaire public (RF-SUP-013) : volumes par IP et par téléphone. */
export const LIMITES_DEMANDES = {
  parIpParHeure: 5,
  parTelephoneParJour: 3,
} as const;

/** Durée pendant laquelle une validation en cours « réserve » la demande (évite deux tenants pour une demande). */
const RESERVATION_VALIDATION = '5 minutes';

/**
 * Demandes de création d'association (E9-05, RF-SUP-013, RF-SUP-014) : dépôt public, file de traitement,
 * validation (crée le tenant par RG-ASS-001 et invite le demandeur comme président) ou rejet motivé.
 */
@Injectable()
export class DemandesService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly associations: AssociationsService,
    private readonly associationsPlateforme: AssociationsPlateformeService,
  ) {}

  async deposer(p: z.infer<typeof demandeAssociationSchema>) {
    const ctx = contexteCourant() ?? { requestId: 'demande-association' };
    return this.db.tx(async (tx) => {
      const ip = ctx.ip ?? null;
      const volumes = await tx.query<{ par_ip: number; par_tel: number; en_attente: number }>(
        `SELECT (SELECT count(*)::int FROM demandes_association
                  WHERE $1::inet IS NOT NULL AND ip = $1::inet AND created_at > now() - interval '1 hour') AS par_ip,
                (SELECT count(*)::int FROM demandes_association
                  WHERE demandeur_tel = $2 AND created_at > now() - interval '1 day') AS par_tel,
                (SELECT count(*)::int FROM demandes_association
                  WHERE demandeur_tel = $2 AND statut = 'en_attente') AS en_attente`,
        [ip, p.demandeurTel],
      );
      const v = volumes.rows[0]!;
      if (v.par_ip >= LIMITES_DEMANDES.parIpParHeure || v.par_tel >= LIMITES_DEMANDES.parTelephoneParJour) {
        throw new ErreurMetier('TROP_DE_REQUETES', 'Trop de demandes envoyées. Réessayez plus tard.', [], {
          'retry-after': '3600',
        });
      }
      if (v.en_attente > 0) {
        throw new ErreurMetier(
          'ETAT_INCOMPATIBLE',
          'Une demande est déjà en cours d’examen pour ce numéro : vous serez contacté par SMS',
        );
      }
      const r = await tx.query<LigneDemande>(
        `INSERT INTO demandes_association (nom, village, region, recepisse_numero, demandeur_nom, demandeur_tel,
                                           demandeur_role, ip)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::inet)
         RETURNING id, nom, village, region, recepisse_numero, demandeur_nom, demandeur_tel, demandeur_role, pieces,
                   statut, motif_rejet, association_id, created_at, created_at::text AS curseur_ts`,
        [
          p.nom,
          p.village,
          p.region,
          p.recepisseNumero ?? null,
          p.demandeurNom,
          p.demandeurTel,
          p.demandeurRole,
          ip,
        ],
      );
      return this.versDto(r.rows[0]!);
    }, ctx);
  }

  async lister(auth: AuthRequete, f: { statut?: string; limite: number; curseur?: string }) {
    const position = decoderCurseur(f.curseur);
    return this.db.tx(async (tx) => {
      const r = await tx.query<LigneDemande>(
        `${SELECT_DEMANDE}
          WHERE ($1::text IS NULL OR statut = $1)
            AND ($2::timestamptz IS NULL OR (created_at, id) < ($2::timestamptz, $3::uuid))
          ORDER BY created_at DESC, id DESC LIMIT $4`,
        [f.statut ?? null, position?.ts ?? null, position?.id ?? null, f.limite + 1],
      );
      return paginer(r.rows, f.limite, (l) => this.versDto(l));
    }, ctxPlateforme(auth));
  }

  /**
   * RF-SUP-014 : la demande est réservée (traite_par, traite_at) avant la création du tenant, puis marquée
   * `validee` dans la transaction qui complète le tenant. Le demandeur devient président et reçoit le SMS
   * d'invitation (modèle `invitation`).
   */
  async valider(auth: AuthRequete, id: string) {
    const ctx = ctxPlateforme(auth);
    const demande = await this.db.tx(async (tx) => {
      const d = await this.lireLigne(tx, id, true);
      if (d.statut !== 'en_attente') throw this.dejaTraitee(d.statut);
      const r = await tx.query(
        `UPDATE demandes_association SET traite_par = $2, traite_at = now()
          WHERE id = $1 AND (traite_at IS NULL OR traite_at < now() - interval '${RESERVATION_VALIDATION}')`,
        [id, auth.userId],
      );
      if ((r.rowCount ?? 0) === 0) {
        throw new ErreurMetier('ETAT_INCOMPATIBLE', 'Cette demande est en cours de validation');
      }
      return d;
    }, ctx);
    const { nom, prenoms } = separerNom(demande.demandeur_nom);
    const corps = {
      association: {
        nom: demande.nom,
        village: demande.village,
        region: demande.region,
        recepisseNumero: demande.recepisse_numero,
      },
      president: { telephone: demande.demandeur_tel, nom, prenoms },
    };
    let cree: Awaited<ReturnType<AssociationsService['creer']>>;
    try {
      cree = await this.associations.creer({
        ...corps.association,
        president: corps.president,
        acteurId: auth.userId,
      });
    } catch (e) {
      await this.liberer(auth, id);
      throw e;
    }
    return this.associationsPlateforme.finaliserCreation(auth, cree, corps, id, async (tx) => {
      await tx.query(
        `UPDATE demandes_association SET statut = 'validee', traite_par = $2, traite_at = now(), association_id = $3
          WHERE id = $1`,
        [id, auth.userId, cree.associationId],
      );
      await this.audit.tracer(tx, {
        associationId: null,
        action: 'demande_association.validee',
        entiteType: 'demande_association',
        entiteId: id,
        avant: { statut: 'en_attente' },
        apres: { statut: 'validee', associationId: cree.associationId },
      });
    });
  }

  /**
   * RF-SUP-014 : rejet motivé. Aucun modèle de SMS ne couvre le rejet (docs/06 §5) : le demandeur n'est pas
   * notifié automatiquement.
   */
  async rejeter(auth: AuthRequete, id: string, motif: string) {
    return this.db.tx(async (tx) => {
      const d = await this.lireLigne(tx, id, true);
      if (d.statut !== 'en_attente') throw this.dejaTraitee(d.statut);
      await tx.query(
        `UPDATE demandes_association SET statut = 'rejetee', motif_rejet = $2, traite_par = $3, traite_at = now()
          WHERE id = $1`,
        [id, motif, auth.userId],
      );
      await this.audit.tracer(tx, {
        associationId: null,
        action: 'demande_association.rejetee',
        entiteType: 'demande_association',
        entiteId: id,
        avant: { statut: 'en_attente' },
        apres: { statut: 'rejetee', motif, demandeur: masquerTelephone(d.demandeur_tel) },
      });
      return this.versDto(await this.lireLigne(tx, id, false));
    }, ctxPlateforme(auth));
  }

  private async liberer(auth: AuthRequete, id: string): Promise<void> {
    await this.db
      .tx(
        (tx) =>
          tx.query(
            `UPDATE demandes_association SET traite_par = NULL, traite_at = NULL
              WHERE id = $1 AND statut = 'en_attente'`,
            [id],
          ),
        ctxPlateforme(auth),
      )
      .catch(() => undefined);
  }

  private dejaTraitee(statut: string): ErreurMetier {
    return new ErreurMetier('ETAT_INCOMPATIBLE', `Cette demande est déjà ${statut}`);
  }

  private async lireLigne(tx: Tx, id: string, verrouiller: boolean): Promise<LigneDemande> {
    const r = await tx.query<LigneDemande>(
      `${SELECT_DEMANDE} WHERE id = $1${verrouiller ? ' FOR UPDATE' : ''}`,
      [id],
    );
    if (!r.rows[0]) throw new ErreurMetier('INTROUVABLE', 'Demande introuvable');
    return r.rows[0];
  }

  private versDto(l: LigneDemande) {
    return {
      id: l.id,
      nom: l.nom,
      village: l.village,
      region: l.region,
      recepisseNumero: l.recepisse_numero,
      demandeurNom: l.demandeur_nom,
      demandeurTel: l.demandeur_tel,
      demandeurRole: l.demandeur_role,
      pieces: l.pieces,
      statut: l.statut,
      motifRejet: l.motif_rejet,
      associationId: l.association_id,
      createdAt: l.created_at.toISOString(),
    };
  }
}

/** « Kouassi Jean Marc » → nom « Kouassi », prénoms « Jean Marc » (usage ivoirien : nom puis prénoms). */
export function separerNom(complet: string): { nom: string; prenoms: string } {
  const [nom, ...reste] = complet.trim().split(/\s+/);
  return { nom: nom ?? complet, prenoms: reste.join(' ') || '-' };
}
