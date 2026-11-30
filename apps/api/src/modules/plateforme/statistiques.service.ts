import { Injectable } from '@nestjs/common';
import type { AuthRequete } from '../../common/auth/auth-requete.js';
import { decoderCurseur } from '../../common/pagination.js';
import { DatabaseService } from '../../infra/database.js';
import { ctxPlateforme, paginer } from './commun.js';

interface LigneAppareil {
  id: string;
  association_id: string;
  association_nom: string;
  nom: string;
  plateforme: string;
  version_app: string;
  prefixe_recu: string;
  user_id: string;
  user_nom: string;
  derniere_sync: Date | null;
  elements_en_attente: number | null;
  rejets_non_acquittes: string;
  revoque_at: Date | null;
  purge_demandee: boolean;
  created_at: Date;
  curseur_ts: string;
}

/**
 * Indicateurs de la plateforme (E9-03, RF-SUP-003, RF-SUP-031, RF-SUP-033) : lectures inter-tenants par les
 * fonctions SECURITY DEFINER de la migration 0010 (l'application reste soumise à la RLS).
 */
@Injectable()
export class StatistiquesPlateformeService {
  constructor(private readonly db: DatabaseService) {}

  statistiques(auth: AuthRequete) {
    return this.db.tx(async (tx) => {
      const r = await tx.query<Record<string, string>>(`SELECT * FROM plateforme_statistiques_globales()`);
      const s = r.rows[0]!;
      return {
        associationsActives: Number(s.associations_actives),
        membresActifs: Number(s.membres_actifs),
        paiements30j: Number(s.paiements_30j),
        montant30j: Number(s.montant_30j),
        smsMois: Number(s.sms_mois),
        appareilsActifs7j: Number(s.appareils_actifs_7j),
        rejetsSync7j: Number(s.rejets_sync_7j),
      };
    }, ctxPlateforme(auth));
  }

  /** Consommation SMS du mois par association ; `tauxRemise` = remises / envoyés (null sans envoi). */
  sms(auth: AuthRequete) {
    return this.db.tx(async (tx) => {
      const r = await tx.query<{
        association_id: string;
        nom: string;
        quota: number;
        unites: string;
        remises: string;
        envoyees: string;
      }>(`SELECT * FROM plateforme_sms()`);
      return r.rows.map((l) => ({
        associationId: l.association_id,
        nom: l.nom,
        quota: l.quota,
        unites: Number(l.unites),
        tauxRemise: Number(l.envoyees) > 0 ? Number(l.remises) / Number(l.envoyees) : null,
      }));
    }, ctxPlateforme(auth));
  }

  appareils(
    auth: AuthRequete,
    f: {
      associationId?: string;
      avecRejets?: boolean;
      inactifsDepuisJours?: number;
      limite: number;
      curseur?: string;
    },
  ) {
    const position = decoderCurseur(f.curseur);
    return this.db.tx(async (tx) => {
      const r = await tx.query<LigneAppareil>(`SELECT * FROM plateforme_appareils($1, $2, $3, $4, $5, $6)`, [
        f.associationId ?? null,
        f.avecRejets ?? null,
        f.inactifsDepuisJours ?? null,
        position?.ts ?? null,
        position?.id ?? null,
        f.limite + 1,
      ]);
      return paginer(r.rows, f.limite, (l) => ({
        id: l.id,
        associationId: l.association_id,
        associationNom: l.association_nom,
        nom: l.nom,
        plateforme: l.plateforme,
        versionApp: l.version_app,
        prefixeRecu: l.prefixe_recu,
        utilisateur: { id: l.user_id, nom: l.user_nom },
        derniereSync: l.derniere_sync?.toISOString() ?? null,
        elementsEnAttente: l.elements_en_attente,
        rejetsNonAcquittes: Number(l.rejets_non_acquittes),
        revoqueAt: l.revoque_at?.toISOString() ?? null,
        purgeDemandee: l.purge_demandee,
        createdAt: l.created_at.toISOString(),
      }));
    }, ctxPlateforme(auth));
  }
}
