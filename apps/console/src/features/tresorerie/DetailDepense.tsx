import { depenseMajSchema } from '@assoflow/contracts';
import {
  Alert,
  Anchor,
  Badge,
  Button,
  Card,
  Group,
  Loader,
  Modal,
  NativeSelect,
  SimpleGrid,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { useState, type ReactNode } from 'react';
import {
  getGetDepensesIdQueryKey,
  getGetDepensesQueryKey,
  patchDepensesId,
  useGetCategoriesDepense,
  useGetDepensesId,
} from '../../api/generated/depenses/depenses';
import { getPiecesJointesIdUrlTelechargement } from '../../api/generated/fichiers/fichiers';
import type { Depense } from '../../api/generated/modeles';
import { useAuMoinsUnePermission } from '../../auth/Si';
import { t } from '../../i18n';
import { usePatchVersionne } from '../../shared/concurrence';
import { EnvoiPieceJointe } from '../../shared/EnvoiPieceJointe';
import { erreursDeChamps, messageErreur } from '../../shared/erreurs';
import { formatDate, formatDateHeure } from '../../shared/format';
import { Montant } from '../../shared/Montant';
import { BadgeStatut } from '../../shared/Statut';
import { ActionsDepense } from './actionsDepense';
import { avancementValidations } from './Depenses';

/** RG-DEP-010 : libellé, catégorie et bénéficiaire modifiables tant que la dépense est soumise. */
function ModificationDepense({ depense, onFermer }: { depense: Depense; onFermer: () => void }) {
  const client = useQueryClient();
  const categories = useGetCategoriesDepense();
  const [champs, setChamps] = useState({
    libelle: depense.libelle,
    categorieId: depense.categorieId,
    beneficiaire: depense.beneficiaire,
  });
  const [erreurs, setErreurs] = useState<Record<string, string>>({});
  const patch = usePatchVersionne(
    `/v1/depenses/${depense.id}`,
    (corps: typeof champs, options) => patchDepensesId(depense.id, corps, options),
    { etag: depense.etag },
  );
  const maj = (c: Partial<typeof champs>) => setChamps((p) => ({ ...p, ...c }));

  const enregistrer = async () => {
    const v = depenseMajSchema.safeParse(champs);
    if (!v.success) {
      const e: Record<string, string> = {};
      for (const i of v.error.issues) e[String(i.path[0])] ??= i.message;
      setErreurs(e);
      return;
    }
    try {
      await patch.mutateAsync(champs);
      await Promise.all([
        client.invalidateQueries({ queryKey: getGetDepensesIdQueryKey(depense.id) }),
        client.invalidateQueries({ queryKey: getGetDepensesQueryKey() }),
      ]);
      onFermer();
    } catch (e) {
      setErreurs(erreursDeChamps(e));
    }
  };

  return (
    <Modal opened onClose={onFermer} title={t('depenses.modifier')} centered>
      <Stack>
        <TextInput
          label={t('depenses.libelle')}
          value={champs.libelle}
          error={erreurs.libelle}
          onChange={(e) => maj({ libelle: e.currentTarget.value })}
        />
        <NativeSelect
          label={t('depenses.categorie')}
          value={champs.categorieId}
          onChange={(e) => maj({ categorieId: e.currentTarget.value })}
          data={(categories.data ?? []).map((c) => ({ value: c.id!, label: c.libelle }))}
        />
        <TextInput
          label={t('depenses.beneficiaire')}
          value={champs.beneficiaire}
          error={erreurs.beneficiaire}
          onChange={(e) => maj({ beneficiaire: e.currentTarget.value })}
        />
        <Text size="xs" c="dimmed">
          {t('depenses.champsFiges')}
        </Text>
        {patch.isError && (
          <Alert color="red" role="alert">
            {messageErreur(patch.error)}
          </Alert>
        )}
        <Group justify="flex-end">
          <Button variant="default" onClick={onFermer}>
            {t('commun.annuler')}
          </Button>
          <Button onClick={() => void enregistrer()} loading={patch.isPending}>
            {t('commun.enregistrer')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

const ligne = (libelle: string, valeur: ReactNode) => (
  <Group gap="xs" wrap="nowrap" align="flex-start">
    <Text size="sm" c="dimmed" w={170}>
      {libelle}
    </Text>
    <Text size="sm" component="div">
      {valeur}
    </Text>
  </Group>
);

/** A15 — Détail d'une dépense (RF-041, RF-042, RF-ADM-031 à 034) : validations, justificatifs, actions. */
export function DetailDepense() {
  const { id } = useParams({ strict: false }) as { id: string };
  const client = useQueryClient();
  const depense = useGetDepensesId(id);
  const peutCreer = useAuMoinsUnePermission('depense.creer');
  const peutLirePieces = useAuMoinsUnePermission('depense.lire');
  const [modification, setModification] = useState(false);
  const [erreurPiece, setErreurPiece] = useState<unknown>();

  if (depense.isPending) return <Loader aria-label={t('commun.chargement')} />;
  if (depense.isError)
    return (
      <Alert color="red" role="alert">
        {messageErreur(depense.error)}
      </Alert>
    );
  const d = depense.data;
  const ouvrirPiece = async (pieceId: string) => {
    setErreurPiece(undefined);
    try {
      const u = await getPiecesJointesIdUrlTelechargement(pieceId);
      window.open(u.url, '_blank', 'noopener');
    } catch (e) {
      setErreurPiece(e);
    }
  };

  return (
    <Stack gap="lg" maw={1100}>
      <Anchor component={Link} to="/tresorerie/depenses" size="sm">
        {t('depenses.retourListe')}
      </Anchor>
      <Group justify="space-between" align="flex-start">
        <Stack gap={4}>
          <Title order={1} size={26}>
            {d.numero} — {d.libelle}
          </Title>
          <Group gap="xs">
            <BadgeStatut domaine="depense" valeur={d.statut ?? 'soumise'} />
            <Badge variant="light" color="gray">
              {t('depenses.validationsSur', { avancement: avancementValidations(d) })}
            </Badge>
          </Group>
        </Stack>
        <Group>
          {d.statut === 'soumise' && peutCreer && (
            <Button variant="default" onClick={() => setModification(true)}>
              {t('commun.modifier')}
            </Button>
          )}
          <ActionsDepense depense={d} />
        </Group>
      </Group>

      <SimpleGrid cols={{ base: 1, md: 2 }}>
        <Card withBorder radius={12} padding="md">
          <Stack gap={6}>
            {ligne(t('depenses.montant'), <Montant valeur={d.montant} />)}
            {ligne(t('depenses.date'), formatDate(d.dateDepense))}
            {ligne(t('depenses.categorie'), d.categorieLibelle ?? '')}
            {ligne(t('depenses.beneficiaire'), d.beneficiaire)}
            {ligne(t('depenses.compte'), d.compteLibelle ?? '')}
            {d.projetNom && ligne(t('depenses.projet'), d.projetNom)}
            {ligne(t('depenses.demandeur'), d.demandeur?.nom ?? '')}
            {d.payeeAt && ligne(t('depenses.payeeLe'), `${formatDateHeure(d.payeeAt)} — ${d.payeePar ?? ''}`)}
            {d.motifAnnulation && ligne(t('depenses.motifAnnulation'), d.motifAnnulation)}
          </Stack>
        </Card>
        <Card withBorder radius={12} padding="md">
          <Title order={2} size={16} mb="xs">
            {t('depenses.validations')}
          </Title>
          {(d.validations ?? []).length === 0 ? (
            <Text size="sm" c="dimmed">
              {t('depenses.aucuneValidation')}
            </Text>
          ) : (
            <Table aria-label={t('depenses.validations')}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('depenses.valideur')}</Table.Th>
                  <Table.Th>{t('depenses.decision')}</Table.Th>
                  <Table.Th>{t('depenses.colDate')}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {(d.validations ?? []).map((v, i) => (
                  <Table.Tr key={`${v.valideur?.id ?? i}`}>
                    <Table.Td>
                      {v.valideur?.nom}
                      {v.parDelegation && (
                        <Text size="xs" c="dimmed">
                          {t('depenses.parDelegation')}
                        </Text>
                      )}
                    </Table.Td>
                    <Table.Td>
                      {t(
                        v.decision === 'rejetee'
                          ? 'depenses.decision_rejetee'
                          : 'depenses.decision_approuvee',
                      )}
                      {v.motif && (
                        <Text size="xs" c="dimmed">
                          {v.motif}
                        </Text>
                      )}
                    </Table.Td>
                    <Table.Td>{formatDateHeure(v.date)}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          )}
        </Card>
      </SimpleGrid>

      <Card withBorder radius={12} padding="md">
        <Title order={2} size={16} mb="xs">
          {t('depenses.justificatifs')}
        </Title>
        {(d.piecesJointes ?? []).length === 0 ? (
          <Text size="sm" c="dimmed">
            {t('depenses.aucunJustificatif')}
          </Text>
        ) : (
          <Stack gap={4} role="list" aria-label={t('depenses.justificatifs')}>
            {(d.piecesJointes ?? []).map((p) => (
              <Group key={p.id} gap="xs" role="listitem">
                <Text size="sm">{p.mime}</Text>
                <Text size="xs" c="dimmed">
                  {Math.ceil(p.tailleOctets / 1024)} Ko —{' '}
                  {t(`depenses.piece_${p.statutUpload ?? 'en_attente'}`)}
                </Text>
                {p.statutUpload === 'recu' && peutLirePieces && (
                  <Button size="compact-xs" variant="subtle" onClick={() => void ouvrirPiece(p.id)}>
                    {t('depenses.ouvrir')}
                  </Button>
                )}
              </Group>
            ))}
          </Stack>
        )}
        {erreurPiece !== undefined && (
          <Alert color="red" role="alert" mt="xs">
            {messageErreur(erreurPiece)}
          </Alert>
        )}
        {peutCreer && (d.statut === 'soumise' || d.statut === 'validee') && (
          <Stack mt="sm">
            <EnvoiPieceJointe
              entiteType="depense"
              entiteId={d.id}
              libelle={t('depenses.ajouterJustificatif')}
              onEnvoyee={() => client.invalidateQueries({ queryKey: getGetDepensesIdQueryKey(d.id) })}
            />
          </Stack>
        )}
      </Card>
      {modification && <ModificationDepense depense={d} onFermer={() => setModification(false)} />}
    </Stack>
  );
}
