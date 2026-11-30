import { Anchor, Stack, Text, Title } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import { useGetDepensesAValider } from '../../api/generated/depenses/depenses';
import type { Depense } from '../../api/generated/modeles';
import { t } from '../../i18n';
import { formatDate } from '../../shared/format';
import { Montant } from '../../shared/Montant';
import { TableauDonnees, type Colonne } from '../../shared/TableauDonnees';
import { ActionsDepense } from './actionsDepense';
import { avancementValidations } from './Depenses';

/** A16 — Dépenses à valider par l'utilisateur (RF-ADM-030), approbation ou rejet rapide. */
export function AValider() {
  const liste = useGetDepensesAValider();
  const colonnes: Colonne<Depense>[] = [
    {
      cle: 'numero',
      titre: t('depenses.colNumero'),
      rendu: (d) => (
        <Anchor component={Link} to={`/tresorerie/depenses/${d.id}`}>
          {d.numero}
        </Anchor>
      ),
    },
    { cle: 'date', titre: t('depenses.colDate'), rendu: (d) => formatDate(d.dateDepense) },
    { cle: 'libelle', titre: t('depenses.colLibelle'), rendu: (d) => d.libelle },
    { cle: 'montant', titre: t('depenses.colMontant'), rendu: (d) => <Montant valeur={d.montant} /> },
    { cle: 'demandeur', titre: t('depenses.colDemandeur'), rendu: (d) => d.demandeur?.nom ?? '' },
    { cle: 'validations', titre: t('depenses.colValidations'), rendu: (d) => avancementValidations(d) },
    { cle: 'actions', titre: t('depenses.colActions'), rendu: (d) => <ActionsDepense depense={d} compact /> },
  ];
  return (
    <Stack gap="lg" maw={1240}>
      <Title order={1} size={28}>
        {t('depenses.aValiderTitre')}
      </Title>
      <Text c="dimmed">{t('depenses.aValiderAide')}</Text>
      <TableauDonnees
        libelle={t('depenses.aValiderTitre')}
        colonnes={colonnes}
        lignes={liste.data}
        cleLigne={(d) => d.id}
        chargement={liste.isPending}
        erreur={liste.error}
        messageVide={t('depenses.rienAValider')}
      />
    </Stack>
  );
}
