import { Alert, Button, Code, Group, Modal, Stack, Text, Textarea } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { Parametre } from '../../api/generated/modeles';
import {
  getGetPlateformeParametresQueryKey,
  putPlateformeParametresCle,
  useGetPlateformeParametres,
} from '../../api/generated/plateforme/plateforme';
import { t } from '../../i18n';
import { messageErreur } from '../../shared/erreurs';
import { TableauDonnees, type Colonne } from '../../shared/TableauDonnees';
import { PagePlateforme } from './commun';

/** Valeur affichée et éditée en JSON (le contrat type la valeur librement : texte, nombre, liste, objet). */
const enJson = (v: unknown) => JSON.stringify(v, null, 2) ?? 'null';

class JsonInvalide extends Error {}

function EditionParametre({ parametre, onFermer }: { parametre: Parametre; onFermer: () => void }) {
  const client = useQueryClient();
  const [texte, setTexte] = useState(enJson(parametre.valeur));
  const [erreur, setErreur] = useState<unknown>();
  const [enCours, setEnCours] = useState(false);

  const enregistrer = async () => {
    setEnCours(true);
    setErreur(undefined);
    try {
      let valeur: unknown;
      try {
        valeur = JSON.parse(texte);
      } catch {
        throw new JsonInvalide(t('plateforme.parametres.jsonInvalide'));
      }
      await putPlateformeParametresCle(parametre.cle!, { valeur });
      await client.invalidateQueries({ queryKey: getGetPlateformeParametresQueryKey() });
      onFermer();
    } catch (e) {
      setErreur(e);
    } finally {
      setEnCours(false);
    }
  };

  return (
    <Modal
      opened
      onClose={onFermer}
      centered
      size="lg"
      title={t('plateforme.parametres.modifierTitre', { cle: parametre.cle ?? '' })}
    >
      <Stack>
        <Textarea
          label={t('plateforme.parametres.valeur')}
          description={t('plateforme.parametres.valeurAide')}
          rows={4}
          styles={{ input: { fontFamily: 'monospace' } }}
          value={texte}
          onChange={(e) => setTexte(e.currentTarget.value)}
        />
        {erreur !== undefined && (
          <Alert color="red" role="alert">
            {erreur instanceof JsonInvalide ? erreur.message : messageErreur(erreur)}
          </Alert>
        )}
        <Group justify="flex-end">
          <Button variant="default" onClick={onFermer}>
            {t('commun.annuler')}
          </Button>
          <Button loading={enCours} onClick={() => void enregistrer()}>
            {t('commun.enregistrer')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

/**
 * P11 — Paramètres globaux (RF-SUP-040, 043, 044) : passerelles SMS / WhatsApp, langues, durées de
 * conservation, version minimale d'app… tels que renvoyés par l'API (clé / valeur).
 */
export function ParametresPlateforme() {
  const parametres = useGetPlateformeParametres();
  const [edition, setEdition] = useState<Parametre>();
  const colonnes: Colonne<Parametre>[] = [
    {
      cle: 'cle',
      titre: t('plateforme.parametres.colCle'),
      rendu: (p) => (
        <Text size="sm" ff="monospace">
          {p.cle}
        </Text>
      ),
    },
    {
      cle: 'valeur',
      titre: t('plateforme.parametres.colValeur'),
      rendu: (p) => <Code block>{enJson(p.valeur)}</Code>,
    },
    {
      cle: 'actions',
      titre: t('plateforme.parametres.colActions'),
      rendu: (p) => (
        <Button
          size="xs"
          variant="default"
          onClick={() => setEdition(p)}
          aria-label={t('plateforme.parametres.modifierTitre', { cle: p.cle ?? '' })}
        >
          {t('commun.modifier')}
        </Button>
      ),
    },
  ];
  return (
    <PagePlateforme
      titre={t('plateforme.parametres.titre')}
      description={t('plateforme.parametres.description')}
    >
      <TableauDonnees
        libelle={t('plateforme.parametres.titre')}
        colonnes={colonnes}
        lignes={parametres.data}
        cleLigne={(p) => p.cle ?? ''}
        chargement={parametres.isPending}
        erreur={parametres.error}
        largeurMin={600}
      />
      {edition && (
        <EditionParametre key={edition.cle} parametre={edition} onFermer={() => setEdition(undefined)} />
      )}
    </PagePlateforme>
  );
}
