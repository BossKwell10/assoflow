import { lireCurseurs, lireTexte, type RechercheTableau } from '../../shared/rechercheUrl';

/** Paramètres d'URL du journal d'audit (A26). */
export interface RechercheAudit extends RechercheTableau {
  du?: string;
  au?: string;
  acteurId?: string;
  action?: string;
  entiteType?: string;
  entiteId?: string;
}

export const validerRechercheAudit = (s: Record<string, unknown>): RechercheAudit => ({
  du: lireTexte(s.du),
  au: lireTexte(s.au),
  acteurId: lireTexte(s.acteurId),
  action: lireTexte(s.action),
  entiteType: lireTexte(s.entiteType),
  entiteId: lireTexte(s.entiteId),
  curseurs: lireCurseurs(s.curseurs),
});
