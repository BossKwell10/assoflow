import { lireBooleen, lireCurseurs, lireTexte, type RechercheTableau } from '../../shared/rechercheUrl';

/** P2 — associations : recherche, statut, plan, région. */
export interface RechercheAssociationsPf extends RechercheTableau {
  q?: string;
  statut?: string;
  plan?: string;
  region?: string;
}
export const validerRechercheAssociationsPf = (s: Record<string, unknown>): RechercheAssociationsPf => ({
  q: lireTexte(s.q),
  statut: lireTexte(s.statut),
  plan: lireTexte(s.plan),
  region: lireTexte(s.region),
  curseurs: lireCurseurs(s.curseurs),
});

/** P5 — demandes de création : statut. */
export interface RechercheDemandesPf extends RechercheTableau {
  statut?: string;
}
export const validerRechercheDemandesPf = (s: Record<string, unknown>): RechercheDemandesPf => ({
  statut: lireTexte(s.statut),
  curseurs: lireCurseurs(s.curseurs),
});

/** P6 — utilisateurs : recherche par téléphone ou nom. */
export interface RechercheUtilisateursPf extends RechercheTableau {
  q?: string;
}
export const validerRechercheUtilisateursPf = (s: Record<string, unknown>): RechercheUtilisateursPf => ({
  q: lireTexte(s.q),
  curseurs: lireCurseurs(s.curseurs),
});

/** P7 — synchronisations : association, rejets, inactivité. */
export interface RechercheSynchronisationsPf extends RechercheTableau {
  associationId?: string;
  avecRejets?: boolean;
  inactifsDepuisJours?: string;
}
export const validerRechercheSynchronisationsPf = (
  s: Record<string, unknown>,
): RechercheSynchronisationsPf => ({
  associationId: lireTexte(s.associationId),
  avecRejets: lireBooleen(s.avecRejets),
  inactifsDepuisJours: lireTexte(s.inactifsDepuisJours),
  curseurs: lireCurseurs(s.curseurs),
});

/** P9 — tickets : statut, priorité, association. */
export interface RechercheTicketsPf extends RechercheTableau {
  statut?: string;
  priorite?: string;
  associationId?: string;
}
export const validerRechercheTicketsPf = (s: Record<string, unknown>): RechercheTicketsPf => ({
  statut: lireTexte(s.statut),
  priorite: lireTexte(s.priorite),
  associationId: lireTexte(s.associationId),
  curseurs: lireCurseurs(s.curseurs),
});

/** P13 — audit plateforme : pagination. */
export const validerRecherchePagine = (s: Record<string, unknown>): RechercheTableau => ({
  curseurs: lireCurseurs(s.curseurs),
});
