import { calculerSms } from '@assoflow/contracts';
import { Badge, Button, Group, Stack, Text } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { ModeleNotification } from '../../api/generated/modeles';
import {
  getGetPlateformeModelesNotificationQueryKey,
  putPlateformeModelesNotificationCodeCanal,
  useGetPlateformeModelesNotification,
} from '../../api/generated/plateforme/plateforme';
import { t } from '../../i18n';
import { TableauDonnees, type Colonne } from '../../shared/TableauDonnees';
import { EditionModele } from '../communication/Modeles';
import { PagePlateforme } from './commun';

const cleModele = (m: ModeleNotification) => `${m.code}-${m.canal}-${m.langue ?? ''}`;

/** P12 — Modèles globaux (RF-SUP-042) : édition par code, canal et langue avec l'éditeur de A21. */
export function ModelesGlobaux() {
  const client = useQueryClient();
  const modeles = useGetPlateformeModelesNotification();
  const [edition, setEdition] = useState<ModeleNotification>();
  const colonnes: Colonne<ModeleNotification>[] = [
    {
      cle: 'modele',
      titre: t('modeles.colModele'),
      rendu: (m) => (
        <Stack gap={2}>
          <Text size="sm" fw={600}>
            {m.libelle ?? m.code}
          </Text>
          <Group gap={4}>
            <Badge variant="light" size="xs">
              {m.canal}
            </Badge>
            {m.langue && (
              <Badge variant="outline" size="xs">
                {m.langue}
              </Badge>
            )}
          </Group>
        </Stack>
      ),
    },
    { cle: 'texte', titre: t('modeles.colTexte'), rendu: (m) => <Text size="sm">{m.contenu}</Text> },
    { cle: 'unites', titre: t('modeles.colUnites'), rendu: (m) => m.unites ?? calculerSms(m.contenu).unites },
    {
      cle: 'actions',
      titre: t('modeles.colActions'),
      rendu: (m) => (
        <Button
          size="xs"
          variant="default"
          onClick={() => setEdition(m)}
          aria-label={t('modeles.modifier', { libelle: m.libelle ?? m.code ?? '' })}
        >
          {t('commun.modifier')}
        </Button>
      ),
    },
  ];
  return (
    <PagePlateforme titre={t('plateforme.modeles.titre')} description={t('plateforme.modeles.description')}>
      <TableauDonnees
        libelle={t('plateforme.modeles.titre')}
        colonnes={colonnes}
        lignes={modeles.data}
        cleLigne={cleModele}
        chargement={modeles.isPending}
        erreur={modeles.error}
        largeurMin={700}
      />
      {edition && (
        <EditionModele
          key={cleModele(edition)}
          modele={edition}
          onFermer={() => setEdition(undefined)}
          enregistrer={async (m, contenu) => {
            await putPlateformeModelesNotificationCodeCanal(m.code!, m.canal!, {
              contenu,
              ...(m.langue ? { langue: m.langue } : {}),
            });
            await client.invalidateQueries({ queryKey: getGetPlateformeModelesNotificationQueryKey() });
          }}
        />
      )}
    </PagePlateforme>
  );
}
