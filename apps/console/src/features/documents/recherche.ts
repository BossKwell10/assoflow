import { lireCurseurs, lireTexte, type RechercheTableau } from '../../shared/rechercheUrl';

/** Paramètres d'URL de `/documents` (A23) : catégorie et exercice. */
export interface RechercheDocuments extends RechercheTableau {
  categorie?: string;
  exerciceId?: string;
}

export const validerRechercheDocuments = (s: Record<string, unknown>): RechercheDocuments => ({
  categorie: lireTexte(s.categorie),
  exerciceId: lireTexte(s.exerciceId),
  curseurs: lireCurseurs(s.curseurs),
});
