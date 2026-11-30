import { Card, Group, NativeSelect, Stack, Text, TextInput, Title } from '@mantine/core';
import { useState } from 'react';
import { useGetAcces } from '../../api/generated/acces-et-roles/acces-et-roles';
import type { EntreeAudit, GetAuditParams } from '../../api/generated/modeles';
import { useGetAudit } from '../../api/generated/rapports/rapports';
import { Si, useAuMoinsUnePermission } from '../../auth/Si';
import { t } from '../../i18n';
import { sansVides, useRechercheTableau } from '../../shared/rechercheUrl';
import { TableauDonnees } from '../../shared/TableauDonnees';
import { BoutonDemandeRapport } from '../rapports/demandes';
import { colonnesAudit, DetailAudit, libelleEntree } from './commun';
import type { RechercheAudit } from './recherche';

/**
 * A26 — Journal d'audit (RF-ADM-040 à 044) : recherche par période, acteur, action et entité, détail
 * avant / après, export. Lecture seule (commissaire aux comptes compris).
 */
export function Audit() {
  const { recherche, modifier, curseur, pagination } = useRechercheTableau<RechercheAudit>();
  const lectureUtilisateurs = useAuMoinsUnePermission('utilisateur.lire');
  const acces = useGetAcces({ limite: 200 }, { query: { enabled: lectureUtilisateurs } });
  const [detail, setDetail] = useState<EntreeAudit>();
  const parametres = sansVides<GetAuditParams>({
    du: recherche.du,
    au: recherche.au,
    acteurId: recherche.acteurId,
    action: recherche.action,
    entiteType: recherche.entiteType,
    entiteId: recherche.entiteId,
    limite: 50,
    curseur,
  });
  const journal = useGetAudit(parametres);

  return (
    <Stack gap="lg" maw={1240}>
      <Group justify="space-between" align="flex-start">
        <Title order={1} size={28}>
          {t('audit.titre')}
        </Title>
        <Si permission="audit.exporter">
          <BoutonDemandeRapport
            libelle={t('audit.exporter')}
            demande={() => ({
              type: 'export_audit',
              format: 'xlsx',
              parametres: sansVides({ debut: recherche.du, fin: recherche.au }),
            })}
          />
        </Si>
      </Group>
      <Text c="dimmed">{t('audit.description')}</Text>
      <Card withBorder radius={12} padding="md" style={{ borderColor: '#E3E6EA' }}>
        <Group align="flex-end" wrap="wrap">
          <TextInput
            type="date"
            label={t('audit.du')}
            value={recherche.du ?? ''}
            onChange={(e) => modifier({ du: e.currentTarget.value || undefined })}
          />
          <TextInput
            type="date"
            label={t('audit.au')}
            value={recherche.au ?? ''}
            onChange={(e) => modifier({ au: e.currentTarget.value || undefined })}
          />
          {lectureUtilisateurs && (
            <NativeSelect
              label={t('audit.acteur')}
              value={recherche.acteurId ?? ''}
              onChange={(e) => modifier({ acteurId: e.currentTarget.value || undefined })}
              data={[
                { value: '', label: t('audit.tousActeurs') },
                ...(acces.data?.donnees ?? []).map((a) => ({
                  value: a.user.id,
                  label: `${a.user.prenoms} ${a.user.nom}`,
                })),
              ]}
            />
          )}
          <TextInput
            label={t('audit.action')}
            placeholder="depense.valider"
            value={recherche.action ?? ''}
            onChange={(e) => modifier({ action: e.currentTarget.value || undefined })}
          />
          <TextInput
            label={t('audit.entite')}
            placeholder="depense"
            value={recherche.entiteType ?? ''}
            onChange={(e) => modifier({ entiteType: e.currentTarget.value || undefined })}
          />
          <TextInput
            label={t('audit.entiteId')}
            value={recherche.entiteId ?? ''}
            onChange={(e) => modifier({ entiteId: e.currentTarget.value || undefined })}
          />
        </Group>
      </Card>
      <TableauDonnees
        libelle={t('audit.titre')}
        colonnes={colonnesAudit(setDetail)}
        lignes={journal.data?.donnees}
        cleLigne={(e) => String(e.id ?? libelleEntree(e))}
        chargement={journal.isPending}
        erreur={journal.error}
        pagination={{ ...pagination, curseurSuivant: journal.data?.page.curseurSuivant }}
        messageVide={t('audit.aucune')}
      />
      <DetailAudit entree={detail} onFermer={() => setDetail(undefined)} />
    </Stack>
  );
}
