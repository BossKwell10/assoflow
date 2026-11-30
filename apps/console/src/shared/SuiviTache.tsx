import { Alert, Button, Group, Progress, Stack, Text } from '@mantine/core';
import { useGetTachesId } from '../api/generated/rapports/rapports';
import type { Tache } from '../api/generated/modeles';
import { t } from '../i18n';
import { messageErreur } from './erreurs';
import { BadgeStatut } from './Statut';

/** Intervalle d'interrogation d'une tâche (docs/08 §3 : toutes les 2 s). */
export const INTERVALLE_SUIVI_MS = 2000;

const finie = (tache?: Tache) => tache?.statut === 'terminee' || tache?.statut === 'echec';

/** Suit une tâche asynchrone jusqu'à `terminee` ou `echec` (docs/06 §7). */
export function useSuiviTache(id: string | undefined, intervalle = INTERVALLE_SUIVI_MS) {
  return useGetTachesId(id ?? '', {
    query: {
      enabled: Boolean(id),
      staleTime: 0,
      refetchInterval: (q) => (finie(q.state.data) ? false : intervalle),
    },
  });
}

/** Fichier produit par une tâche terminée : `resultat.url` (lecture présignée de 5 min) et `resultat.nomFichier`. */
export function fichierTache(tache?: Tache): { url: string; nomFichier: string } | undefined {
  const r = tache?.statut === 'terminee' ? tache.resultat : null;
  if (!r || typeof r.url !== 'string') return undefined;
  return { url: r.url, nomFichier: typeof r.nomFichier === 'string' ? r.nomFichier : t('taches.fichier') };
}

/** Lien de téléchargement du fichier d'une tâche terminée (rien tant qu'il n'est pas prêt). */
export function TelechargementTache({ tache }: { tache?: Tache }) {
  const fichier = fichierTache(tache);
  if (!fichier) return null;
  return (
    <Button
      component="a"
      href={fichier.url}
      target="_blank"
      rel="noopener noreferrer"
      download={fichier.nomFichier}
      variant="light"
      size="xs"
    >
      {t('taches.telecharger', { nom: fichier.nomFichier })}
    </Button>
  );
}

/**
 * Avancement d'une tâche (`SuiviTache`, docs/08 §7) : statut, barre de progression, message d'échec.
 * L'appelant lit le résultat quand `statut = terminee` ; un fichier produit est proposé au téléchargement.
 */
export function SuiviTache({
  id,
  libelle,
  intervalle,
}: {
  id: string;
  libelle: string;
  intervalle?: number;
}) {
  const suivi = useSuiviTache(id, intervalle);
  if (suivi.isError) {
    return (
      <Alert color="red" role="alert">
        {messageErreur(suivi.error)}
      </Alert>
    );
  }
  const tache = suivi.data;
  const progression = tache?.statut === 'terminee' ? 100 : (tache?.progression ?? 0);
  return (
    <Stack gap={6} role="status" aria-live="polite">
      <Group justify="space-between">
        <Text size="sm" fw={600}>
          {libelle}
        </Text>
        <BadgeStatut domaine="tache" valeur={tache?.statut ?? 'en_attente'} />
      </Group>
      <Progress
        value={progression}
        aria-label={t('taches.progression', { pct: progression })}
        animated={!finie(tache)}
        color={tache?.statut === 'echec' ? 'red' : undefined}
      />
      {tache?.statut === 'echec' && (
        <Alert color="red" role="alert">
          {tache.erreur ?? t('taches.echec')}
        </Alert>
      )}
      {fichierTache(tache) && (
        <Group>
          <TelechargementTache tache={tache} />
        </Group>
      )}
    </Stack>
  );
}
