import type { Tx } from '../../infra/database.js';
import { PARAMETRES_PLATEFORME } from '../plateforme/schemas.js';

/**
 * Durées de conservation (docs/03 §10, RF-SUP-044). Les durées réglables viennent des paramètres plateforme
 * `conservation.*` (P11), avec leur valeur par défaut tant qu'aucune n'est enregistrée ; les autres sont fixes.
 */
export interface DureesConservation {
  notificationsJours: number;
  sessionsJours: number;
  exportsJours: number;
  demandesRejeteesJours: number;
}

/** Durées fixes (docs/03 §10). */
export const DUREES_FIXES = {
  otpHeures: 24,
  idempotenceJours: 7,
  membresDesactivesAnnees: 5,
} as const;

const CLES = {
  notificationsJours: 'conservation.notifications_jours',
  sessionsJours: 'conservation.sessions_jours',
  exportsJours: 'conservation.exports_jours',
  demandesRejeteesJours: 'conservation.demandes_rejetees_jours',
} as const satisfies Record<keyof DureesConservation, keyof typeof PARAMETRES_PLATEFORME>;

/** Lit les durées dans `parametres_plateforme` (table hors tenant, lisible dans tout contexte). */
export async function lireDureesConservation(tx: Tx): Promise<DureesConservation> {
  const r = await tx.query<{ cle: string; valeur: unknown }>(
    `SELECT cle, valeur FROM parametres_plateforme WHERE cle = ANY($1::text[])`,
    [Object.values(CLES)],
  );
  const enBase = new Map(r.rows.map((l) => [l.cle, l.valeur]));
  const lire = (cle: (typeof CLES)[keyof typeof CLES]): number => {
    const def = PARAMETRES_PLATEFORME[cle];
    const v = def.schema.safeParse(enBase.get(cle));
    return v.success ? v.data : def.defaut;
  };
  return {
    notificationsJours: lire(CLES.notificationsJours),
    sessionsJours: lire(CLES.sessionsJours),
    exportsJours: lire(CLES.exportsJours),
    demandesRejeteesJours: lire(CLES.demandesRejeteesJours),
  };
}
