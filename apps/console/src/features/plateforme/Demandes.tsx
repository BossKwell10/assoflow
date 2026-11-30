import { Button, Checkbox, Group, NativeSelect, Stack, Text } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { DemandeAssociation, GetPlateformeDemandesParams } from '../../api/generated/modeles';
import {
  getGetPlateformeAssociationsQueryKey,
  getGetPlateformeDemandesQueryKey,
  postPlateformeDemandesIdRejeter,
  postPlateformeDemandesIdValider,
  useGetPlateformeDemandes,
} from '../../api/generated/plateforme/plateforme';
import { t } from '../../i18n';
import { ConfirmationAction } from '../../shared/ConfirmationAction';
import { messageErreur } from '../../shared/erreurs';
import { formatDateHeure, formatTelephone } from '../../shared/format';
import { sansVides, useRechercheTableau } from '../../shared/rechercheUrl';
import { TableauDonnees, type Colonne } from '../../shared/TableauDonnees';
import { BadgeDemande, PagePlateforme } from './commun';
import type { RechercheDemandesPf } from './recherche';

/** Contrôle local de la case « identité vérifiée » (le contrat ne transmet pas cette vérification). */
class VerificationRequise extends Error {}

/** P5 — Demandes de création d'association (RF-SUP-012 à 014). */
export function Demandes() {
  const client = useQueryClient();
  const { recherche, modifier, curseur, pagination } = useRechercheTableau<RechercheDemandesPf>();
  const statut = recherche.statut ?? 'en_attente';
  const liste = useGetPlateformeDemandes(
    sansVides<GetPlateformeDemandesParams>({
      statut: statut === 'toutes' ? undefined : statut,
      limite: 50,
      curseur,
    }),
  );
  const [aValider, setAValider] = useState<DemandeAssociation>();
  const [aRejeter, setARejeter] = useState<DemandeAssociation>();
  const [verifie, setVerifie] = useState(false);
  const rafraichir = () =>
    Promise.all([
      client.invalidateQueries({ queryKey: getGetPlateformeDemandesQueryKey() }),
      client.invalidateQueries({ queryKey: getGetPlateformeAssociationsQueryKey() }),
    ]);

  const colonnes: Colonne<DemandeAssociation>[] = [
    {
      cle: 'association',
      titre: t('plateforme.demandes.colAssociation'),
      rendu: (d) => (
        <Stack gap={0}>
          <Text size="sm" fw={600}>
            {d.nom}
          </Text>
          <Text size="xs" c="dimmed">
            {d.village} · {d.region}
          </Text>
        </Stack>
      ),
    },
    {
      cle: 'demandeur',
      titre: t('plateforme.demandes.colDemandeur'),
      rendu: (d) => (
        <Stack gap={0}>
          <Text size="sm">{d.demandeurNom}</Text>
          <Text size="xs" c="dimmed">
            {formatTelephone(d.demandeurTel)} · {d.demandeurRole}
          </Text>
        </Stack>
      ),
    },
    {
      cle: 'recepisse',
      titre: t('plateforme.demandes.colRecepisse'),
      rendu: (d) => d.recepisseNumero ?? '—',
    },
    {
      cle: 'pieces',
      titre: t('plateforme.demandes.colPieces'),
      rendu: (d) =>
        (d.pieces ?? []).length ? (
          <Stack gap={0}>
            {(d.pieces ?? []).map((p) => (
              <Text key={p.cle ?? p.nom} size="xs">
                {p.nom ?? p.cle}
              </Text>
            ))}
          </Stack>
        ) : (
          '—'
        ),
    },
    { cle: 'date', titre: t('plateforme.demandes.colDate'), rendu: (d) => formatDateHeure(d.createdAt) },
    {
      cle: 'statut',
      titre: t('plateforme.demandes.colStatut'),
      rendu: (d) => (
        <Stack gap={2}>
          <BadgeDemande statut={d.statut} />
          {d.motifRejet && (
            <Text size="xs" c="dimmed">
              {d.motifRejet}
            </Text>
          )}
        </Stack>
      ),
    },
    {
      cle: 'actions',
      titre: t('plateforme.demandes.colActions'),
      rendu: (d) =>
        d.statut === 'en_attente' ? (
          <Group gap={6} wrap="nowrap">
            <Button
              size="xs"
              onClick={() => {
                setVerifie(false);
                setAValider(d);
              }}
              aria-label={t('plateforme.demandes.validerDemande', { nom: d.nom })}
            >
              {t('plateforme.demandes.valider')}
            </Button>
            <Button
              size="xs"
              variant="light"
              color="red"
              onClick={() => setARejeter(d)}
              aria-label={t('plateforme.demandes.rejeterDemande', { nom: d.nom })}
            >
              {t('plateforme.demandes.rejeter')}
            </Button>
          </Group>
        ) : null,
    },
  ];

  return (
    <PagePlateforme titre={t('plateforme.demandes.titre')}>
      <Group>
        <NativeSelect
          label={t('plateforme.demandes.statut')}
          value={statut}
          onChange={(e) => modifier({ statut: e.currentTarget.value })}
          data={[
            ...(['en_attente', 'validee', 'rejetee'] as const).map((s) => ({
              value: s,
              label: t(`plateforme.statutsDemande.${s}`),
            })),
            { value: 'toutes', label: t('plateforme.tous') },
          ]}
        />
      </Group>
      <TableauDonnees
        libelle={t('plateforme.demandes.titre')}
        colonnes={colonnes}
        lignes={liste.data?.donnees}
        cleLigne={(d) => d.id ?? d.nom}
        chargement={liste.isPending}
        erreur={liste.error}
        pagination={{ ...pagination, curseurSuivant: liste.data?.page.curseurSuivant }}
        messageVide={t('plateforme.demandes.aucune')}
      />
      <ConfirmationAction
        ouvert={aValider !== undefined}
        onFermer={() => setAValider(undefined)}
        titre={t('plateforme.demandes.validerTitre')}
        resume={t('plateforme.demandes.validerResume', {
          nom: aValider?.nom ?? '',
          demandeur: aValider?.demandeurNom ?? '',
        })}
        complement={
          <Checkbox
            label={t('plateforme.demandes.identiteVerifiee')}
            checked={verifie}
            onChange={(e) => setVerifie(e.currentTarget.checked)}
          />
        }
        libelleConfirmer={t('plateforme.demandes.valider')}
        messageErreur={(e) => (e instanceof VerificationRequise ? e.message : messageErreur(e))}
        onConfirmer={async () => {
          if (!verifie) throw new VerificationRequise(t('plateforme.demandes.verificationRequise'));
          await postPlateformeDemandesIdValider(aValider!.id!);
          await rafraichir();
        }}
      />
      <ConfirmationAction
        ouvert={aRejeter !== undefined}
        onFermer={() => setARejeter(undefined)}
        titre={t('plateforme.demandes.rejeterTitre')}
        resume={t('plateforme.demandes.rejeterResume', { nom: aRejeter?.nom ?? '' })}
        motifRequis
        danger
        libelleConfirmer={t('plateforme.demandes.rejeter')}
        onConfirmer={async (motif) => {
          await postPlateformeDemandesIdRejeter(aRejeter!.id!, { motif: motif! });
          await rafraichir();
        }}
      />
    </PagePlateforme>
  );
}
