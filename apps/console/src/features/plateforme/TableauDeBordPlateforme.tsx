import { formatMontant } from '@assoflow/contracts';
import { Alert, Button, SimpleGrid, Skeleton } from '@mantine/core';
import {
  useGetPlateformeParametres,
  useGetPlateformeStatistiques,
} from '../../api/generated/plateforme/plateforme';
import { useAuMoinsUnePermissionPlateforme } from '../../auth/plateforme';
import { t } from '../../i18n';
import { messageErreur } from '../../shared/erreurs';
import { Indicateur, PagePlateforme } from './commun';

/** Clé du paramètre global portant l'URL de la supervision technique (Grafana, E9-09). */
export const CLE_URL_SUPERVISION = 'supervision.url';

/** Lien vers la supervision technique s'il est configuré dans les paramètres globaux (P11). */
function LienSupervision() {
  const lecture = useAuMoinsUnePermissionPlateforme('pf.parametres.gerer');
  const parametres = useGetPlateformeParametres({ query: { enabled: lecture, retry: false } });
  const url = parametres.data?.find((p) => p.cle === CLE_URL_SUPERVISION)?.valeur;
  if (typeof url !== 'string' || !/^https:\/\//.test(url)) return null;
  return (
    <Button component="a" href={url} target="_blank" rel="noopener noreferrer" variant="light">
      {t('plateforme.statistiques.supervision')}
    </Button>
  );
}

/** P1 — Tableau de bord plateforme (RF-SUP-003, RF-SUP-030). */
export function TableauDeBordPlateforme() {
  const stats = useGetPlateformeStatistiques();
  const s = stats.data;
  return (
    <PagePlateforme titre={t('plateforme.statistiques.titre')} actions={<LienSupervision />}>
      {stats.isError && (
        <Alert color="red" role="alert">
          {messageErreur(stats.error)}
        </Alert>
      )}
      {stats.isPending && <Skeleton h={120} radius="lg" aria-label={t('commun.chargement')} />}
      {s && (
        <SimpleGrid cols={{ base: 1, sm: 2, lg: 4 }}>
          <Indicateur titre={t('plateforme.statistiques.associationsActives')}>
            {s.associationsActives ?? 0}
          </Indicateur>
          <Indicateur titre={t('plateforme.statistiques.membresActifs')}>{s.membresActifs ?? 0}</Indicateur>
          <Indicateur titre={t('plateforme.statistiques.paiements30j')}>{s.paiements30j ?? 0}</Indicateur>
          <Indicateur titre={t('plateforme.statistiques.montant30j')}>
            {formatMontant(s.montant30j ?? 0)}
          </Indicateur>
          <Indicateur titre={t('plateforme.statistiques.smsMois')}>{s.smsMois ?? 0}</Indicateur>
          <Indicateur titre={t('plateforme.statistiques.appareilsActifs')}>
            {s.appareilsActifs7j ?? 0}
          </Indicateur>
          <Indicateur titre={t('plateforme.statistiques.rejetsSync')}>{s.rejetsSync7j ?? 0}</Indicateur>
        </SimpleGrid>
      )}
    </PagePlateforme>
  );
}
