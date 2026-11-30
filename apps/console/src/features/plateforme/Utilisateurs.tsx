import { Button, Group, Stack, Text, TextInput } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { GetPlateformeUtilisateursParams, UtilisateurPlateforme } from '../../api/generated/modeles';
import {
  getGetPlateformeUtilisateursQueryKey,
  postPlateformeUtilisateursIdDesactiver,
  postPlateformeUtilisateursIdDeverrouiller,
  postPlateformeUtilisateursIdReinitialiserMotDePasse,
  useGetPlateformeUtilisateurs,
} from '../../api/generated/plateforme/plateforme';
import { t } from '../../i18n';
import { ConfirmationAction } from '../../shared/ConfirmationAction';
import { formatTelephone } from '../../shared/format';
import { sansVides, useRechercheTableau } from '../../shared/rechercheUrl';
import { TableauDonnees, type Colonne } from '../../shared/TableauDonnees';
import { BadgeCompte, PagePlateforme } from './commun';
import type { RechercheUtilisateursPf } from './recherche';

type Action = 'reinitialiser' | 'deverrouiller' | 'desactiver';
const nomComplet = (u?: UtilisateurPlateforme) => (u ? `${u.prenoms ?? ''} ${u.nom ?? ''}`.trim() : '');

/** P6 — Utilisateurs (RF-SUP-010, 011) : recherche, accès par association, verrouillage, désactivation. */
export function Utilisateurs() {
  const client = useQueryClient();
  const { recherche, modifier, curseur, pagination } = useRechercheTableau<RechercheUtilisateursPf>();
  const liste = useGetPlateformeUtilisateurs(
    sansVides<GetPlateformeUtilisateursParams>({ q: recherche.q, limite: 50, curseur }),
  );
  const [cible, setCible] = useState<{ action: Action; u: UtilisateurPlateforme }>();

  const colonnes: Colonne<UtilisateurPlateforme>[] = [
    { cle: 'nom', titre: t('plateforme.utilisateurs.colNom'), rendu: (u) => nomComplet(u) },
    {
      cle: 'tel',
      titre: t('plateforme.utilisateurs.colTelephone'),
      rendu: (u) => formatTelephone(u.telephone),
    },
    {
      cle: 'acces',
      titre: t('plateforme.utilisateurs.colAcces'),
      rendu: (u) =>
        (u.acces ?? []).length || u.rolePlateforme ? (
          <Stack gap={0}>
            {u.rolePlateforme && (
              <Text size="xs" fw={600}>
                {t('plateforme.utilisateurs.rolePlateforme', { role: u.rolePlateforme })}
              </Text>
            )}
            {(u.acces ?? []).map((a) => (
              <Text key={a.associationId} size="xs">
                {a.associationNom} — {a.role?.libelle}
              </Text>
            ))}
          </Stack>
        ) : (
          '—'
        ),
    },
    {
      cle: 'statut',
      titre: t('plateforme.utilisateurs.colStatut'),
      rendu: (u) => <BadgeCompte statut={u.statut} verrouille={u.verrouille} />,
    },
    {
      cle: 'actions',
      titre: t('plateforme.utilisateurs.colActions'),
      rendu: (u) => (
        <Group gap={6} wrap="nowrap">
          <Button
            size="xs"
            variant="light"
            onClick={() => setCible({ action: 'reinitialiser', u })}
            aria-label={t('plateforme.fiche.reinitialiserDe', { nom: nomComplet(u) })}
          >
            {t('plateforme.utilisateurs.reinitialiser')}
          </Button>
          {u.verrouille && (
            <Button
              size="xs"
              variant="default"
              onClick={() => setCible({ action: 'deverrouiller', u })}
              aria-label={t('plateforme.utilisateurs.deverrouillerDe', { nom: nomComplet(u) })}
            >
              {t('plateforme.utilisateurs.deverrouiller')}
            </Button>
          )}
          {u.statut !== 'desactive' && (
            <Button
              size="xs"
              variant="subtle"
              color="red"
              onClick={() => setCible({ action: 'desactiver', u })}
              aria-label={t('plateforme.utilisateurs.desactiverDe', { nom: nomComplet(u) })}
            >
              {t('plateforme.utilisateurs.desactiver')}
            </Button>
          )}
        </Group>
      ),
    },
  ];

  const action = cible?.action;
  return (
    <PagePlateforme titre={t('plateforme.utilisateurs.titre')}>
      <TextInput
        label={t('plateforme.utilisateurs.recherche')}
        description={t('plateforme.utilisateurs.rechercheAide')}
        value={recherche.q ?? ''}
        onChange={(e) => modifier({ q: e.currentTarget.value || undefined })}
        maw={420}
      />
      <TableauDonnees
        libelle={t('plateforme.utilisateurs.titre')}
        colonnes={colonnes}
        lignes={liste.data?.donnees}
        cleLigne={(u) => u.id ?? u.telephone ?? ''}
        chargement={liste.isPending}
        erreur={liste.error}
        pagination={{ ...pagination, curseurSuivant: liste.data?.page.curseurSuivant }}
        messageVide={t('plateforme.utilisateurs.aucun')}
      />
      <ConfirmationAction
        ouvert={cible !== undefined}
        onFermer={() => setCible(undefined)}
        titre={action ? t(`plateforme.utilisateurs.${action}Titre`) : ''}
        resume={action ? t(`plateforme.utilisateurs.${action}Resume`, { nom: nomComplet(cible?.u) }) : ''}
        motifRequis={action !== 'deverrouiller'}
        danger={action === 'desactiver'}
        libelleConfirmer={action ? t(`plateforme.utilisateurs.${action}`) : ''}
        onConfirmer={async (motif) => {
          const id = cible!.u.id!;
          if (action === 'reinitialiser')
            await postPlateformeUtilisateursIdReinitialiserMotDePasse(id, { motif: motif! });
          else if (action === 'desactiver')
            await postPlateformeUtilisateursIdDesactiver(id, { motif: motif! });
          else await postPlateformeUtilisateursIdDeverrouiller(id);
          await client.invalidateQueries({ queryKey: getGetPlateformeUtilisateursQueryKey() });
        }}
      />
    </PagePlateforme>
  );
}
