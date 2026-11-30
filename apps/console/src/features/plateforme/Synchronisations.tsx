import { Card, Checkbox, Group, NativeSelect, Stack, Text } from '@mantine/core';
import type { Appareil, GetPlateformeAppareilsParams } from '../../api/generated/modeles';
import {
  useGetPlateformeAppareils,
  useGetPlateformeAssociations,
} from '../../api/generated/plateforme/plateforme';
import { useAuMoinsUnePermissionPlateforme } from '../../auth/plateforme';
import { t } from '../../i18n';
import { formatDateHeure } from '../../shared/format';
import { sansVides, useRechercheTableau } from '../../shared/rechercheUrl';
import { BadgeStatut, Statut } from '../../shared/Statut';
import { TableauDonnees, type Colonne } from '../../shared/TableauDonnees';
import { PagePlateforme } from './commun';
import type { RechercheSynchronisationsPf } from './recherche';

const PLATEFORMES: Record<string, string> = { android: 'Android', ios: 'iOS', web: 'Web' };

/** P7 — Synchronisations de toutes les associations (RF-SUP-033) : dernière sync, inactivité, rejets. */
export function Synchronisations() {
  const { recherche, modifier, curseur, pagination } = useRechercheTableau<RechercheSynchronisationsPf>();
  const voitAssociations = useAuMoinsUnePermissionPlateforme('pf.associations.gerer');
  const associations = useGetPlateformeAssociations(
    { limite: 200 },
    { query: { enabled: voitAssociations } },
  );
  const appareils = useGetPlateformeAppareils(
    sansVides<GetPlateformeAppareilsParams>({
      associationId: recherche.associationId,
      avecRejets: recherche.avecRejets || undefined,
      inactifsDepuisJours: recherche.inactifsDepuisJours ? Number(recherche.inactifsDepuisJours) : undefined,
      limite: 50,
      curseur,
    }),
  );

  const colonnes: Colonne<Appareil>[] = [
    {
      cle: 'association',
      titre: t('plateforme.synchronisations.colAssociation'),
      rendu: (a) => a.associationNom ?? '—',
    },
    { cle: 'utilisateur', titre: t('appareils.colUtilisateur'), rendu: (a) => a.utilisateur.nom ?? '—' },
    {
      cle: 'appareil',
      titre: t('appareils.colAppareil'),
      rendu: (a) => (
        <Stack gap={0}>
          <Text size="sm">{a.nom}</Text>
          <Text size="xs" c="dimmed">
            {PLATEFORMES[a.plateforme] ?? a.plateforme} · {a.prefixeRecu}
          </Text>
        </Stack>
      ),
    },
    { cle: 'version', titre: t('appareils.colVersion'), rendu: (a) => a.versionApp },
    {
      cle: 'sync',
      titre: t('appareils.colDerniereSync'),
      rendu: (a) => (a.derniereSync ? formatDateHeure(a.derniereSync) : t('appareils.jamais')),
    },
    {
      cle: 'attente',
      titre: t('appareils.colEnAttente'),
      rendu: (a) => (a.elementsEnAttente === null ? '—' : a.elementsEnAttente),
    },
    {
      cle: 'rejets',
      titre: t('appareils.colRejets'),
      rendu: (a) =>
        a.rejetsNonAcquittes > 0 ? (
          <Statut ton="alerte">{t('appareils.rejetsNombre', { n: a.rejetsNonAcquittes })}</Statut>
        ) : (
          '0'
        ),
    },
    {
      cle: 'statut',
      titre: t('appareils.colStatut'),
      rendu: (a) => <BadgeStatut domaine="appareil" valeur={a.revoqueAt ? 'revoque' : 'actif'} />,
    },
  ];

  return (
    <PagePlateforme
      titre={t('plateforme.synchronisations.titre')}
      description={t('plateforme.synchronisations.description')}
    >
      <Card withBorder radius={12} padding="md" style={{ borderColor: '#E3E6EA' }}>
        <Group align="flex-end" wrap="wrap">
          {voitAssociations && (
            <NativeSelect
              label={t('plateforme.synchronisations.association')}
              value={recherche.associationId ?? ''}
              onChange={(e) => modifier({ associationId: e.currentTarget.value || undefined })}
              data={[
                { value: '', label: t('plateforme.toutes') },
                ...(associations.data?.donnees ?? []).map((a) => ({
                  value: a.association?.id ?? '',
                  label: a.association?.nom ?? '',
                })),
              ]}
            />
          )}
          <NativeSelect
            label={t('plateforme.synchronisations.inactifs')}
            value={recherche.inactifsDepuisJours ?? ''}
            onChange={(e) => modifier({ inactifsDepuisJours: e.currentTarget.value || undefined })}
            data={[
              { value: '', label: t('plateforme.synchronisations.indifferent') },
              ...['7', '14', '30'].map((n) => ({
                value: n,
                label: t('plateforme.synchronisations.jours', { n }),
              })),
            ]}
          />
          <Checkbox
            label={t('plateforme.synchronisations.avecRejets')}
            checked={recherche.avecRejets ?? false}
            onChange={(e) => modifier({ avecRejets: e.currentTarget.checked || undefined })}
          />
        </Group>
      </Card>
      <TableauDonnees
        libelle={t('plateforme.synchronisations.titre')}
        colonnes={colonnes}
        lignes={appareils.data?.donnees}
        cleLigne={(a) => a.id}
        chargement={appareils.isPending}
        erreur={appareils.error}
        pagination={{ ...pagination, curseurSuivant: appareils.data?.page.curseurSuivant }}
        messageVide={t('appareils.aucun')}
      />
    </PagePlateforme>
  );
}
