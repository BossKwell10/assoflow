import { useState } from 'react';
import type { EntreeAudit } from '../../api/generated/modeles';
import { useGetPlateformeAudit } from '../../api/generated/plateforme/plateforme';
import { t } from '../../i18n';
import { sansVides, useRechercheTableau } from '../../shared/rechercheUrl';
import { TableauDonnees } from '../../shared/TableauDonnees';
import { colonnesAudit, DetailAudit, libelleEntree } from '../audit/commun';
import { PagePlateforme } from './commun';

/** P13 — Audit plateforme (RF-SUP-052) : actions des super-administrateurs et du support. */
export function AuditPlateforme() {
  const { curseur, pagination } = useRechercheTableau();
  const journal = useGetPlateformeAudit(sansVides({ limite: 50, curseur }));
  const [detail, setDetail] = useState<EntreeAudit>();
  return (
    <PagePlateforme titre={t('plateforme.audit.titre')} description={t('plateforme.audit.description')}>
      <TableauDonnees
        libelle={t('plateforme.audit.titre')}
        colonnes={colonnesAudit(setDetail)}
        lignes={journal.data?.donnees}
        cleLigne={(e) => String(e.id ?? libelleEntree(e))}
        chargement={journal.isPending}
        erreur={journal.error}
        pagination={{ ...pagination, curseurSuivant: journal.data?.page.curseurSuivant }}
        messageVide={t('audit.aucune')}
      />
      <DetailAudit entree={detail} onFermer={() => setDetail(undefined)} />
    </PagePlateforme>
  );
}
