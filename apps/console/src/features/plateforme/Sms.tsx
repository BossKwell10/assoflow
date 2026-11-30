import { Group, Progress, Text } from '@mantine/core';
import type { GetPlateformeSms200Item } from '../../api/generated/modeles';
import { useGetPlateformeSms } from '../../api/generated/plateforme/plateforme';
import { t } from '../../i18n';
import { TableauDonnees, type Colonne } from '../../shared/TableauDonnees';
import { formatTaux } from '../cotisations/commun';
import { PagePlateforme } from './commun';

/** Consommation du mois rapportée au quota (jamais la couleur seule : valeur et pourcentage affichés). */
function Consommation({ unites = 0, quota = 0 }: { unites?: number; quota?: number }) {
  const pct = quota > 0 ? Math.round((unites / quota) * 100) : 0;
  const couleur = pct >= 100 ? 'red' : pct >= 80 ? 'orange' : 'teal';
  return (
    <Group gap={8} wrap="nowrap">
      <Progress
        value={Math.min(100, pct)}
        w={140}
        color={couleur}
        aria-label={t('plateforme.sms.consommation')}
      />
      <Text size="sm">
        {unites} / {quota} ({pct} %)
      </Text>
    </Group>
  );
}

/** P8 — SMS (RF-SUP-031) : consommation par association rapportée au quota et taux de remise. */
export function Sms() {
  const sms = useGetPlateformeSms();
  const lignes = [...(sms.data ?? [])].sort(
    (a, b) => (b.unites ?? 0) / (b.quota || 1) - (a.unites ?? 0) / (a.quota || 1),
  );
  const colonnes: Colonne<GetPlateformeSms200Item>[] = [
    { cle: 'nom', titre: t('plateforme.sms.colAssociation'), rendu: (l) => l.nom },
    {
      cle: 'conso',
      titre: t('plateforme.sms.colConsommation'),
      rendu: (l) => <Consommation unites={l.unites} quota={l.quota} />,
    },
    { cle: 'remise', titre: t('plateforme.sms.colRemise'), rendu: (l) => formatTaux(l.tauxRemise) },
  ];
  return (
    <PagePlateforme titre={t('plateforme.sms.titre')} description={t('plateforme.sms.description')}>
      <TableauDonnees
        libelle={t('plateforme.sms.titre')}
        colonnes={colonnes}
        lignes={lignes}
        cleLigne={(l) => l.associationId ?? l.nom ?? ''}
        chargement={sms.isPending}
        erreur={sms.error}
        messageVide={t('plateforme.sms.aucun')}
        largeurMin={600}
      />
    </PagePlateforme>
  );
}
