import { Anchor, Button, Card, Group, NativeSelect, Stack, Text, TextInput } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import type { AssociationPlateforme, GetPlateformeAssociationsParams } from '../../api/generated/modeles';
import { useGetPlateformeAssociations } from '../../api/generated/plateforme/plateforme';
import { t } from '../../i18n';
import { formatDateHeure } from '../../shared/format';
import { sansVides, useRechercheTableau } from '../../shared/rechercheUrl';
import { TableauDonnees, type Colonne } from '../../shared/TableauDonnees';
import { BadgeAssociation, PagePlateforme } from './commun';
import type { RechercheAssociationsPf } from './recherche';

/** P2 — Associations (RF-SUP-001) : recherche, filtres statut / plan / région. */
export function Associations() {
  const { recherche, modifier, curseur, pagination } = useRechercheTableau<RechercheAssociationsPf>();
  const liste = useGetPlateformeAssociations(
    sansVides<GetPlateformeAssociationsParams>({
      q: recherche.q,
      statut: recherche.statut,
      plan: recherche.plan,
      region: recherche.region,
      limite: 50,
      curseur,
    }),
  );

  const colonnes: Colonne<AssociationPlateforme>[] = [
    {
      cle: 'nom',
      titre: t('plateforme.associations.colNom'),
      rendu: (a) => (
        <Anchor component={Link} to={`/plateforme/associations/${a.association?.id ?? ''}`}>
          {a.association?.nom}
        </Anchor>
      ),
    },
    { cle: 'village', titre: t('plateforme.associations.colVillage'), rendu: (a) => a.association?.village },
    { cle: 'region', titre: t('plateforme.associations.colRegion'), rendu: (a) => a.association?.region },
    { cle: 'membres', titre: t('plateforme.associations.colMembres'), rendu: (a) => a.membresActifs ?? 0 },
    {
      cle: 'activite',
      titre: t('plateforme.associations.colActivite'),
      rendu: (a) => (a.derniereActivite ? formatDateHeure(a.derniereActivite) : '—'),
    },
    {
      cle: 'sms',
      titre: t('plateforme.associations.colSms'),
      rendu: (a) => `${a.smsMoisCourant ?? 0} / ${a.association?.quotaSmsMensuel ?? '—'}`,
    },
    {
      cle: 'plan',
      titre: t('plateforme.associations.colPlan'),
      rendu: (a) => (a.association?.plan ? t(`plateforme.plans.${a.association.plan}`) : '—'),
    },
    {
      cle: 'statut',
      titre: t('plateforme.associations.colStatut'),
      rendu: (a) => <BadgeAssociation statut={a.association?.statut} />,
    },
  ];

  return (
    <PagePlateforme
      titre={t('plateforme.associations.titre')}
      actions={
        <Button component={Link} to="/plateforme/associations/nouvelle">
          {t('plateforme.associations.nouvelle')}
        </Button>
      }
    >
      <Card withBorder radius={12} padding="md" style={{ borderColor: '#E3E6EA' }}>
        <Group align="flex-end" wrap="wrap">
          <TextInput
            label={t('plateforme.associations.recherche')}
            value={recherche.q ?? ''}
            onChange={(e) => modifier({ q: e.currentTarget.value || undefined })}
          />
          <NativeSelect
            label={t('plateforme.associations.statut')}
            value={recherche.statut ?? ''}
            onChange={(e) => modifier({ statut: e.currentTarget.value || undefined })}
            data={[
              { value: '', label: t('plateforme.tous') },
              ...(['active', 'suspendue', 'archivee'] as const).map((s) => ({
                value: s,
                label: t(`plateforme.statutsAssociation.${s}`),
              })),
            ]}
          />
          <NativeSelect
            label={t('plateforme.associations.plan')}
            value={recherche.plan ?? ''}
            onChange={(e) => modifier({ plan: e.currentTarget.value || undefined })}
            data={[
              { value: '', label: t('plateforme.tous') },
              ...(['gratuit', 'premium'] as const).map((p) => ({
                value: p,
                label: t(`plateforme.plans.${p}`),
              })),
            ]}
          />
          <TextInput
            label={t('plateforme.associations.region')}
            value={recherche.region ?? ''}
            onChange={(e) => modifier({ region: e.currentTarget.value || undefined })}
          />
        </Group>
      </Card>
      <Stack gap={4}>
        <TableauDonnees
          libelle={t('plateforme.associations.titre')}
          colonnes={colonnes}
          lignes={liste.data?.donnees}
          cleLigne={(a) => a.association?.id ?? ''}
          chargement={liste.isPending}
          erreur={liste.error}
          pagination={{ ...pagination, curseurSuivant: liste.data?.page.curseurSuivant }}
          messageVide={t('plateforme.associations.aucune')}
        />
        {liste.data?.page.total != null && (
          <Text size="xs" c="dimmed">
            {t('plateforme.associations.total', { n: liste.data.page.total })}
          </Text>
        )}
      </Stack>
    </PagePlateforme>
  );
}
