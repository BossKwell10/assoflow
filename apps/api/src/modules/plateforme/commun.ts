import { ParseUUIDPipe } from '@nestjs/common';
import type { AuthRequete } from '../../common/auth/auth-requete.js';
import type { ContexteRequete } from '../../common/contexte.js';
import { ErreurMetier } from '../../common/erreur-metier.js';
import { encoderCurseur } from '../../common/pagination.js';

/** Un identifiant mal formé est traité comme une ressource absente (404, docs/04 §5). */
export const idPipe = new ParseUUIDPipe({
  exceptionFactory: () => new ErreurMetier('INTROUVABLE', 'Ressource introuvable'),
});

/**
 * Contexte RLS d'une action plateforme. Sans `associationId` : seules les tables hors tenant et les politiques
 * plateforme s'appliquent (chaîne d'audit plateforme). Avec : le super-admin lit et écrit dans ce tenant
 * (historique, administrateurs, chaîne d'audit du tenant), comme le ferait la création RG-ASS-001.
 */
export function ctxPlateforme(auth: AuthRequete, associationId?: string): ContexteRequete {
  return { ...auth.contexte, userId: auth.userId, rolePlateforme: auth.rolePlateforme, associationId };
}

/** Page `{ donnees, page }` (docs/07 §3) à partir de `limite + 1` lignes triées. */
export function paginer<L extends { curseur_ts: string; id: string | number }, D>(
  lignes: L[],
  limite: number,
  versDto: (l: L) => D,
) {
  const page = lignes.slice(0, limite);
  const derniere = lignes.length > limite ? page[page.length - 1]! : null;
  return {
    donnees: page.map(versDto),
    page: {
      curseurSuivant: derniere ? encoderCurseur({ ts: derniere.curseur_ts, id: String(derniere.id) }) : null,
      total: null,
    },
  };
}
