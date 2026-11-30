import { Alert, Button, Stack } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { DemandeRapport, Tache } from '../../api/generated/modeles';
import { getGetTachesQueryKey, getTachesId, postRapports } from '../../api/generated/rapports/rapports';
import { t, type CleTexte } from '../../i18n';
import { messageErreur } from '../../shared/erreurs';
import { SuiviTache } from '../../shared/SuiviTache';

/** Libellé d'un type de tâche (`rapport_financier`, `export_membres`…) ; type inconnu affiché tel quel. */
export function libelleTypeTache(type: string): string {
  const cle = `rapports.types.${type}` as CleTexte;
  const libelle = t(cle);
  return libelle === cle ? type : libelle;
}

/**
 * Demande d'un rapport ou d'un export (`POST /rapports` → `Tache`, RF-039, RF-071 à 073, RF-ADM-042) puis
 * suivi de la tâche jusqu'au lien de téléchargement (`resultat.url`).
 */
export function BoutonDemandeRapport({
  libelle,
  demande,
  variant = 'light',
  avantEnvoi,
}: {
  libelle: string;
  demande: () => DemandeRapport;
  variant?: 'light' | 'filled' | 'default';
  /** Contrôle local avant l'envoi : message d'erreur ou `undefined`. */
  avantEnvoi?: () => string | undefined;
}) {
  const client = useQueryClient();
  const [tache, setTache] = useState<Tache>();
  const [erreur, setErreur] = useState<string>();
  const [enCours, setEnCours] = useState(false);

  const demander = async () => {
    const refus = avantEnvoi?.();
    setErreur(refus);
    if (refus) return;
    setEnCours(true);
    try {
      setTache(await postRapports(demande()));
      await client.invalidateQueries({ queryKey: getGetTachesQueryKey() });
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setEnCours(false);
    }
  };

  return (
    <Stack gap="xs">
      <Button variant={variant} loading={enCours} onClick={() => void demander()}>
        {libelle}
      </Button>
      {erreur && (
        <Alert color="red" role="alert">
          {erreur}
        </Alert>
      )}
      {tache && <SuiviTache key={tache.id} id={tache.id} libelle={libelleTypeTache(tache.type)} />}
    </Stack>
  );
}

/**
 * Téléchargement d'une tâche de la liste : l'URL présignée (5 min) est relue par `GET /taches/{id}`
 * au moment du clic, elle n'est jamais conservée.
 */
export async function ouvrirFichierTache(id: string) {
  const tache = await getTachesId(id);
  const url = tache.resultat && typeof tache.resultat.url === 'string' ? tache.resultat.url : undefined;
  if (!url) throw new Error(t('taches.fichierIndisponible'));
  window.open(url, '_blank', 'noopener');
}
