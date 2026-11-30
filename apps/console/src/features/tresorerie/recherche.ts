import { lireCurseurs, lireTexte, type RechercheTableau } from '../../shared/rechercheUrl';

/** Paramètres d'URL du journal (A13). */
export interface RechercheJournal extends RechercheTableau {
  compteId?: string;
  du?: string;
  au?: string;
  origineType?: string;
}

export const validerRechercheJournal = (s: Record<string, unknown>): RechercheJournal => ({
  compteId: lireTexte(s.compteId),
  du: lireTexte(s.du),
  au: lireTexte(s.au),
  origineType: lireTexte(s.origineType),
  curseurs: lireCurseurs(s.curseurs),
});

/** Paramètres d'URL de la liste des dépenses (A14). */
export interface RechercheDepenses extends RechercheTableau {
  statut?: string;
  categorieId?: string;
  du?: string;
  au?: string;
}

export const validerRechercheDepenses = (s: Record<string, unknown>): RechercheDepenses => ({
  statut: lireTexte(s.statut),
  categorieId: lireTexte(s.categorieId),
  du: lireTexte(s.du),
  au: lireTexte(s.au),
  curseurs: lireCurseurs(s.curseurs),
});
