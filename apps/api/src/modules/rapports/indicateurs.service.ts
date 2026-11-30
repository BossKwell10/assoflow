import { Injectable } from '@nestjs/common';
import { formatMontant } from '@assoflow/contracts';
import { introuvable, invalide, referenceInvalide } from '../../common/base-de-donnees.js';
import { DatabaseService, type Tx } from '../../infra/database.js';
import { MOIS_COURANT } from '../notifications/notifications.service.js';

interface LigneExercice {
  id: string;
  libelle: string;
  date_debut: string;
  date_fin: string;
  statut: 'ouvert' | 'cloture';
  cloture_at: Date | null;
}

const exerciceDto = (l: LigneExercice) => ({
  id: l.id,
  libelle: l.libelle,
  dateDebut: l.date_debut,
  dateFin: l.date_fin,
  statut: l.statut,
  clotureAt: l.cloture_at?.toISOString() ?? null,
});

/** Exercice demandé, sinon l'exercice ouvert qui couvre aujourd'hui, sinon le dernier ouvert, sinon le dernier. */
export async function exerciceCible(tx: Tx, exerciceId?: string): Promise<LigneExercice> {
  const r = exerciceId
    ? await tx.query<LigneExercice>(
        `SELECT id, libelle, date_debut, date_fin, statut, cloture_at FROM exercices WHERE id = $1`,
        [exerciceId],
      )
    : await tx.query<LigneExercice>(
        `SELECT id, libelle, date_debut, date_fin, statut, cloture_at FROM exercices
          ORDER BY (statut = 'ouvert' AND current_date BETWEEN date_debut AND date_fin) DESC,
                   (statut = 'ouvert') DESC, date_debut DESC
          LIMIT 1`,
      );
  if (!r.rows[0]) {
    if (exerciceId) throw referenceInvalide('exerciceId', 'Exercice introuvable');
    throw introuvable('Aucun exercice : créez l’exercice de l’association');
  }
  return r.rows[0];
}

/** Recettes nettes (paiements − annulations) et dépenses payées d'un intervalle de dates métier. */
const FLUX = `
  SELECT coalesce(sum(montant) FILTER (WHERE origine_type = 'paiement'), 0)
         - coalesce(sum(montant) FILTER (WHERE origine_type = 'annulation_paiement'), 0) AS recettes,
         coalesce(sum(montant) FILTER (WHERE origine_type = 'depense' AND sens = 'sortie'), 0) AS depenses
    FROM mouvements`;

const taux = (recouvre: number, du: number) =>
  du > 0 ? Math.round((recouvre / du) * 10_000) / 10_000 : null;
const positif = (n: string | number) => Math.max(0, Number(n));

/**
 * Indicateurs à l'écran (A1, A24) : tableau de bord RG-RAP-001 et statistiques de recouvrement RG-RAP-002.
 * Toutes les sommes viennent du journal `mouvements` (RG-TRE-001) et de la vue `v_echeances_situation`.
 * **Écart RG-RAP-005** : pas de réplica PostgreSQL au MVP, les lectures passent par la base principale.
 */
@Injectable()
export class IndicateursService {
  constructor(private readonly db: DatabaseService) {}

  /** RG-RAP-001 (RF-070, RF-ADM-001 à 004). */
  tableauDeBord(exerciceId?: string) {
    return this.db.tx(async (tx) => {
      const ex = await exerciceCible(tx, exerciceId);
      const flux = await tx.query<{ recettes: string; depenses: string }>(`${FLUX} WHERE exercice_id = $1`, [
        ex.id,
      ]);
      const parMois = await tx.query<{ mois: string; recettes: string; depenses: string }>(
        `SELECT to_char(date_operation, 'YYYY-MM') AS mois,
                coalesce(sum(montant) FILTER (WHERE origine_type = 'paiement'), 0)
                - coalesce(sum(montant) FILTER (WHERE origine_type = 'annulation_paiement'), 0) AS recettes,
                coalesce(sum(montant) FILTER (WHERE origine_type = 'depense' AND sens = 'sortie'), 0) AS depenses
           FROM mouvements WHERE exercice_id = $1
          GROUP BY 1 ORDER BY 1`,
        [ex.id],
      );
      // Comparaisons (A1) : mois civil courant et précédent ; même période de l'année précédente.
      const comparaison = await tx.query<{
        r_mois: string;
        d_mois: string;
        r_prec: string;
        d_prec: string;
        r_an: string;
        d_an: string;
      }>(
        `WITH m AS (SELECT date_trunc('month', current_date)::date AS debut)
         SELECT c.recettes AS r_mois, c.depenses AS d_mois, p.recettes AS r_prec, p.depenses AS d_prec,
                a.recettes AS r_an, a.depenses AS d_an
           FROM m,
                LATERAL (${FLUX} WHERE date_operation >= m.debut) c,
                LATERAL (${FLUX} WHERE date_operation >= (m.debut - interval '1 month')::date
                                    AND date_operation < m.debut) p,
                LATERAL (${FLUX} WHERE date_operation BETWEEN ($1::date - interval '1 year')::date
                                    AND (least($2::date, current_date) - interval '1 year')::date) a`,
        [ex.date_debut, ex.date_fin],
      );
      const soldes = await tx.query<{
        compte_id: string;
        libelle: string;
        type: string;
        solde: string;
        actif: boolean;
      }>(
        `SELECT s.compte_id, s.libelle, s.type, s.solde, c.actif
           FROM v_soldes_comptes s JOIN comptes_tresorerie c ON c.id = s.compte_id
          WHERE c.actif OR s.solde <> 0
          ORDER BY c.type, c.libelle`,
      );
      const membres = await tx.query<{ actifs: number; en_retard: number }>(
        `SELECT (SELECT count(*)::int FROM membres WHERE etat = 'actif' AND deleted_at IS NULL) AS actifs,
                (SELECT count(DISTINCT s.membre_id)::int FROM v_echeances_situation s
                   JOIN membres m ON m.id = s.membre_id
                  WHERE s.situation = 'en_retard' AND m.etat <> 'desactive' AND m.deleted_at IS NULL) AS en_retard`,
      );
      // RG-RAP-002 sur les échéances des campagnes de l'exercice, échues à ce jour (ou à la fin de l'exercice).
      const recouvrement = await tx.query<{ du: string; recouvre: string }>(
        `SELECT coalesce(sum(s.montant_du), 0) AS du,
                coalesce(sum(least(s.montant_paye, s.montant_du)), 0) AS recouvre
           FROM v_echeances_situation s JOIN campagnes_cotisation c ON c.id = s.campagne_id
          WHERE c.exercice_id = $1 AND NOT s.exoneree AND s.date_echeance <= least(current_date, $2::date)`,
        [ex.id, ex.date_fin],
      );
      const attente = await tx.query<{
        nombre: number;
        montant: string;
        a_payer: number;
        montant_a_payer: string;
      }>(
        `SELECT count(*) FILTER (WHERE statut = 'soumise')::int AS nombre,
                coalesce(sum(montant) FILTER (WHERE statut = 'soumise'), 0) AS montant,
                count(*) FILTER (WHERE statut = 'validee')::int AS a_payer,
                coalesce(sum(montant) FILTER (WHERE statut = 'validee'), 0) AS montant_a_payer
           FROM depenses`,
      );
      // Projets en dépassement : dépenses payées imputées au projet supérieures au budget (projets non clôturés).
      const projets = await tx.query<{ id: string; nom: string; budget: string; depense: string }>(
        `SELECT p.id, p.nom, p.budget, sum(mv.montant) AS depense
           FROM projets p JOIN mouvements mv ON mv.projet_id = p.id AND mv.sens = 'sortie'
          WHERE p.deleted_at IS NULL AND p.statut IN ('planifie', 'en_cours') AND p.budget > 0
          GROUP BY p.id HAVING sum(mv.montant) > p.budget
          ORDER BY p.nom`,
      );
      const asso = await tx.query<{ seuil: string; quota: number; unites: number | null; rejets: number }>(
        `SELECT a.seuil_alerte_solde AS seuil, a.quota_sms_mensuel AS quota,
                (SELECT c.unites FROM consommation_sms c WHERE c.mois = ${MOIS_COURANT}) AS unites,
                (SELECT count(*)::int FROM rejets_sync r WHERE r.acquitte_at IS NULL) AS rejets
           FROM associations a WHERE a.id = app_association_id()`,
      );
      const activite = await tx.query<{
        date: Date;
        type: string;
        libelle: string;
        montant: string | null;
        ref_id: string;
      }>(
        `SELECT * FROM (
           (SELECT p.recu_serveur_at AS date, CASE p.type WHEN 'paiement' THEN 'paiement' ELSE 'annulation' END AS type,
                   CASE p.type WHEN 'paiement'
                     THEN 'Paiement ' || p.numero_recu || coalesce(' — ' || m.numero, ' — famille')
                     ELSE 'Annulation ' || p.numero_recu || ' du reçu ' || o.numero_recu END AS libelle,
                   p.montant, p.id::text AS ref_id
              FROM paiements p
              LEFT JOIN membres m ON m.id = p.membre_id
              LEFT JOIN paiements o ON o.id = p.annule_paiement_id
             ORDER BY p.recu_serveur_at DESC LIMIT 10)
           UNION ALL
           (SELECT d.created_at, 'depense', 'Dépense ' || d.numero || ' soumise — ' || d.libelle, d.montant, d.id::text
              FROM depenses d ORDER BY d.created_at DESC LIMIT 10)
           UNION ALL
           (SELECT d.payee_at, 'depense', 'Dépense ' || d.numero || ' payée — ' || d.libelle, d.montant, d.id::text
              FROM depenses d WHERE d.payee_at IS NOT NULL ORDER BY d.payee_at DESC LIMIT 10)
           UNION ALL
           (SELECT v.created_at, 'validation',
                   'Dépense ' || d.numero || CASE v.decision WHEN 'approuvee' THEN ' approuvée' ELSE ' rejetée' END,
                   d.montant, d.id::text
              FROM validations_depense v JOIN depenses d ON d.id = v.depense_id
             ORDER BY v.created_at DESC LIMIT 10)
         ) ev ORDER BY date DESC LIMIT 10`,
      );

      const f = flux.rows[0]!;
      const c = comparaison.rows[0]!;
      const m = membres.rows[0]!;
      const rec = recouvrement.rows[0]!;
      const att = attente.rows[0]!;
      const a = asso.rows[0]!;
      const seuil = Number(a.seuil);
      const comptes = soldes.rows.map((s) => ({
        compteId: s.compte_id,
        libelle: s.libelle,
        type: s.type,
        solde: Number(s.solde),
        sousSeuil: s.actif && seuil > 0 && Number(s.solde) < seuil,
      }));

      const alertes: { code: string; message: string; lien: string }[] = [];
      if (m.en_retard > 0) {
        alertes.push({
          code: 'cotisations_en_retard',
          message: `${m.en_retard} membre(s) en retard de cotisation`,
          lien: '/membres?enRetard=true',
        });
      }
      if (att.nombre > 0) {
        alertes.push({
          code: 'depenses_a_valider',
          message: `${att.nombre} dépense(s) à valider (${formatMontant(Number(att.montant))})`,
          lien: '/depenses?statut=soumise',
        });
      }
      if (projets.rows.length > 0) {
        alertes.push({
          code: 'projets_en_depassement',
          message: `${projets.rows.length} projet(s) en dépassement de budget`,
          lien: '/projets',
        });
      }
      for (const s of comptes.filter((x) => x.sousSeuil)) {
        alertes.push({
          code: 'solde_sous_seuil',
          message: `Solde de « ${s.libelle} » (${formatMontant(s.solde)}) sous le seuil d’alerte (${formatMontant(seuil)})`,
          lien: `/tresorerie?compteId=${s.compteId}`,
        });
      }
      const unites = a.unites ?? 0;
      if (a.quota > 0 && unites >= a.quota * 0.8) {
        alertes.push({
          code: 'quota_sms',
          message: `Quota SMS du mois consommé à ${Math.floor((unites / a.quota) * 100)} % (${unites}/${a.quota})`,
          lien: '/communication',
        });
      }
      if (a.rejets > 0) {
        alertes.push({
          code: 'rejets_synchronisation',
          message: `${a.rejets} rejet(s) de synchronisation non traité(s)`,
          lien: '/appareils',
        });
      }

      return {
        exercice: exerciceDto(ex),
        recettes: positif(f.recettes),
        depenses: Number(f.depenses),
        soldeTotal: comptes.reduce((t, s) => t + s.solde, 0),
        soldes: comptes,
        membresActifs: m.actifs,
        membresEnRetard: m.en_retard,
        tauxRecouvrement: taux(Number(rec.recouvre), Number(rec.du)),
        montantExigible: Number(rec.du),
        montantRecouvre: Number(rec.recouvre),
        depensesAValider: att.nombre,
        depensesAValiderMontant: Number(att.montant),
        depensesAPayer: att.a_payer,
        depensesAPayerMontant: Number(att.montant_a_payer),
        projetsEnDepassement: projets.rows.length,
        projetsDepassement: projets.rows.map((p) => ({
          projetId: p.id,
          nom: p.nom,
          budget: Number(p.budget),
          depense: Number(p.depense),
        })),
        alertes,
        comparaison: {
          recettesMoisCourant: positif(c.r_mois),
          recettesMoisPrecedent: positif(c.r_prec),
          recettesAnneePrecedente: positif(c.r_an),
          depensesMoisCourant: Number(c.d_mois),
          depensesMoisPrecedent: Number(c.d_prec),
          depensesAnneePrecedente: Number(c.d_an),
        },
        parMois: parMois.rows.map((x) => ({
          mois: x.mois,
          recettes: positif(x.recettes),
          depenses: Number(x.depenses),
        })),
        activiteRecente: activite.rows.map((x) => ({
          date: x.date.toISOString(),
          type: x.type,
          libelle: x.libelle,
          montant: x.montant === null ? null : Number(x.montant),
          refId: x.ref_id,
        })),
      };
    });
  }

  /**
   * RG-RAP-002 (RF-075) : taux = Σ imputé (plafonné au dû) sur les échéances échues de la période ÷ Σ dû de ces
   * échéances, exonérées exclues. Période par défaut : l'exercice courant. Une échéance est échue si sa date est
   * passée (`≤ aujourd'hui`) : les échéances à venir de la période sont ignorées.
   */
  recouvrement(du?: string, au?: string) {
    return this.db.tx(async (tx) => {
      let debut = du;
      let fin = au;
      if (!debut || !fin) {
        const ex = await exerciceCible(tx);
        debut ??= ex.date_debut;
        fin ??= ex.date_fin;
      }
      if (debut > fin) throw invalide('au', 'PERIODE_INVALIDE', 'La date de fin précède la date de début');
      const echeances = `
        FROM v_echeances_situation s JOIN campagnes_cotisation c ON c.id = s.campagne_id
       WHERE NOT s.exoneree AND s.date_echeance BETWEEN $1::date AND least($2::date, current_date)`;
      const total = await tx.query<{ du: string; recouvre: string }>(
        `SELECT coalesce(sum(s.montant_du), 0) AS du, coalesce(sum(least(s.montant_paye, s.montant_du)), 0) AS recouvre
         ${echeances}`,
        [debut, fin],
      );
      const parCampagne = await tx.query<{
        campagne_id: string;
        libelle: string;
        du: string;
        recouvre: string;
        en_retard: number;
      }>(
        `SELECT c.id AS campagne_id, c.libelle, sum(s.montant_du) AS du,
                sum(least(s.montant_paye, s.montant_du)) AS recouvre,
                count(*) FILTER (WHERE s.situation = 'en_retard')::int AS en_retard
         ${echeances}
          GROUP BY c.id, c.libelle, c.date_debut ORDER BY c.date_debut, c.libelle`,
        [debut, fin],
      );
      const parMois = await tx.query<{ mois: string; du: string; recouvre: string }>(
        `SELECT to_char(s.date_echeance, 'YYYY-MM') AS mois, sum(s.montant_du) AS du,
                sum(least(s.montant_paye, s.montant_du)) AS recouvre
         ${echeances}
          GROUP BY 1 ORDER BY 1`,
        [debut, fin],
      );
      const t = total.rows[0]!;
      return {
        debut,
        fin,
        montantExigible: Number(t.du),
        montantRecouvre: Number(t.recouvre),
        taux: taux(Number(t.recouvre), Number(t.du)),
        parCampagne: parCampagne.rows.map((x) => ({
          campagneId: x.campagne_id,
          libelle: x.libelle,
          exigible: Number(x.du),
          recouvre: Number(x.recouvre),
          taux: taux(Number(x.recouvre), Number(x.du)),
          echeancesEnRetard: x.en_retard,
        })),
        parMois: parMois.rows.map((x) => ({
          mois: x.mois,
          exigible: Number(x.du),
          recouvre: Number(x.recouvre),
          taux: taux(Number(x.recouvre), Number(x.du)),
        })),
      };
    });
  }
}
