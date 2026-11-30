import { formatMontant } from '@assoflow/contracts';
import {
  Alert,
  Anchor,
  Button,
  Card,
  Group,
  List,
  NativeSelect,
  Progress,
  SimpleGrid,
  Skeleton,
  Stack,
  Table,
  Text,
  Title,
} from '@mantine/core';
import { Link } from '@tanstack/react-router';
import { useState, type ReactNode } from 'react';
import { useGetExercices } from '../../api/generated/association/association';
import type { TableauDeBord as Donnees, TableauDeBordAlertesItem } from '../../api/generated/modeles';
import { useGetTableauDeBord } from '../../api/generated/rapports/rapports';
import { Si, useAuMoinsUnePermission } from '../../auth/Si';
import { t } from '../../i18n';
import { messageErreur } from '../../shared/erreurs';
import { formatDateHeure } from '../../shared/format';
import { Montant } from '../../shared/Montant';
import { Statut } from '../../shared/Statut';
import { BarreTaux } from '../cotisations/commun';

function Carte({ titre, children }: { titre: string; children: ReactNode }) {
  return (
    <Card withBorder radius="lg" padding="lg">
      <Stack gap={4}>
        <Text size="sm" c="dimmed">
          {titre}
        </Text>
        {children}
      </Stack>
    </Card>
  );
}

function Section({ id, titre, children }: { id: string; titre: string; children: ReactNode }) {
  return (
    <Card withBorder radius="lg" padding="lg" component="section" aria-labelledby={id}>
      <Title order={2} size={18} id={id} mb="sm">
        {titre}
      </Title>
      {children}
    </Card>
  );
}

/** Lien interne (chemin de la console) ou texte simple. */
function LienOuTexte({ lien, children }: { lien?: string; children: ReactNode }) {
  if (lien?.startsWith('/') && !lien.startsWith('//')) {
    const [chemin, requete] = lien.split('?');
    const recherche = requete ? Object.fromEntries(new URLSearchParams(requete)) : undefined;
    return (
      <Anchor component={Link} to={chemin} search={recherche as never}>
        {children}
      </Anchor>
    );
  }
  return <Text span>{children}</Text>;
}

/** Comparaisons sous un montant : mois en cours, mois précédent, même période de l'année précédente. */
function Comparaison({ courant, precedent, annee }: { courant: number; precedent: number; annee: number }) {
  return (
    <Stack gap={0}>
      {[
        t('tableauDeBord.moisCourant', { montant: formatMontant(courant) }),
        t('tableauDeBord.moisPrecedent', { montant: formatMontant(precedent) }),
        t('tableauDeBord.anneePrecedente', { montant: formatMontant(annee) }),
      ].map((texte) => (
        <Text key={texte} size="xs" c="dimmed">
          {texte}
        </Text>
      ))}
    </Stack>
  );
}

/**
 * Écran de la console correspondant à une alerte calculée par l'API (RG-RAP-001). Le lien de l'API est indicatif :
 * la console le remplace par sa propre route ; la file de validation n'est proposée qu'avec `depense.valider`.
 */
function lienAlerte(a: TableauDeBordAlertesItem, peutValider: boolean): string | undefined {
  switch (a.code) {
    case 'cotisations_en_retard':
      return '/cotisations/echeances?situation=en_retard';
    case 'depenses_a_valider':
      return peutValider ? '/tresorerie/a-valider' : undefined;
    case 'projets_en_depassement':
      return '/projets';
    case 'solde_sous_seuil': {
      const compteId = new URLSearchParams(a.lien.split('?')[1] ?? '').get('compteId');
      return compteId ? `/tresorerie?compteId=${compteId}` : '/tresorerie';
    }
    case 'quota_sms':
      return '/communication';
    case 'rejets_synchronisation':
      return '/parametres/appareils';
    default:
      return undefined;
  }
}

function Alertes({ donnees }: { donnees: Donnees }) {
  const peutValider = useAuMoinsUnePermission('depense.valider');
  return (
    <Section id="titre-alertes" titre={t('tableauDeBord.alertes')}>
      {donnees.alertes.length === 0 ? (
        <Text c="dimmed">{t('tableauDeBord.aucuneAlerte')}</Text>
      ) : (
        <List spacing={6}>
          {donnees.alertes.map((a, i) => (
            <List.Item key={`${a.code}-${i}`}>
              <LienOuTexte lien={lienAlerte(a, peutValider)}>{a.message}</LienOuTexte>
            </List.Item>
          ))}
        </List>
      )}
      {donnees.projetsDepassement.length > 0 && (
        <Table mt="sm" aria-label={t('tableauDeBord.projetsDepassement')}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{t('tableauDeBord.colProjet')}</Table.Th>
              <Table.Th ta="right">{t('tableauDeBord.colBudget')}</Table.Th>
              <Table.Th ta="right">{t('tableauDeBord.colDepense')}</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {donnees.projetsDepassement.map((p) => (
              <Table.Tr key={p.projetId}>
                <Table.Td>{p.nom}</Table.Td>
                <Table.Td ta="right">{formatMontant(p.budget)}</Table.Td>
                <Table.Td ta="right">
                  <Text span c="#A11B1B" fw={600}>
                    {formatMontant(p.depense)}
                  </Text>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
    </Section>
  );
}

/** Recettes et dépenses par mois de l'exercice : barres proportionnelles au plus grand montant, valeurs écrites. */
function ParMois({ donnees }: { donnees: Donnees }) {
  const mois = donnees.parMois;
  const max = Math.max(1, ...mois.flatMap((m) => [m.recettes, m.depenses]));
  return (
    <Section id="titre-par-mois" titre={t('tableauDeBord.parMois')}>
      {mois.length === 0 ? (
        <Text c="dimmed">{t('tableauDeBord.aucunMouvement')}</Text>
      ) : (
        <Table aria-label={t('tableauDeBord.parMois')} verticalSpacing={6}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{t('tableauDeBord.colMois')}</Table.Th>
              <Table.Th>{t('tableauDeBord.colGraphique')}</Table.Th>
              <Table.Th ta="right">{t('tableauDeBord.colRecettes')}</Table.Th>
              <Table.Th ta="right">{t('tableauDeBord.colDepenses')}</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {mois.map((m) => (
              <Table.Tr key={m.mois}>
                <Table.Td>{m.mois}</Table.Td>
                <Table.Td w="45%">
                  <Stack gap={3} aria-hidden>
                    <Progress value={(m.recettes / max) * 100} color="teal" size="md" />
                    <Progress value={(m.depenses / max) * 100} color="orange" size="md" />
                  </Stack>
                </Table.Td>
                <Table.Td ta="right">{formatMontant(m.recettes)}</Table.Td>
                <Table.Td ta="right">{formatMontant(m.depenses)}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      <Group gap="md" mt="xs">
        <Group gap={6}>
          <Progress value={100} color="teal" w={16} size="md" aria-hidden />
          <Text size="xs">{t('tableauDeBord.colRecettes')}</Text>
        </Group>
        <Group gap={6}>
          <Progress value={100} color="orange" w={16} size="md" aria-hidden />
          <Text size="xs">{t('tableauDeBord.colDepenses')}</Text>
        </Group>
      </Group>
    </Section>
  );
}

function Raccourcis() {
  return (
    <Group gap="sm">
      <Si permission="paiement.enregistrer">
        <Button component={Link} to="/cotisations/paiements/saisie" variant="light">
          {t('tableauDeBord.saisirPaiements')}
        </Button>
      </Si>
      <Si permission="depense.creer">
        <Button component={Link} to="/tresorerie/depenses" variant="light">
          {t('tableauDeBord.nouvelleDepense')}
        </Button>
      </Si>
      <Si permission="membre.creer">
        <Button component={Link} to="/membres/nouveau" variant="light">
          {t('tableauDeBord.nouveauMembre')}
        </Button>
      </Si>
      <Si permission="rapport.exporter">
        <Button component={Link} to="/rapports" variant="light">
          {t('tableauDeBord.rapportMensuel')}
        </Button>
      </Si>
    </Group>
  );
}

/**
 * A1 — Tableau de bord (RF-070, RF-ADM-001 à 004, RG-RAP-001) : indicateurs de l'exercice et comparaisons, alertes
 * calculées par l'API, recettes et dépenses par mois, soldes par compte, activité récente.
 */
export function TableauDeBord() {
  const lectureAssociation = useAuMoinsUnePermission('association.lire');
  const exercices = useGetExercices({ query: { enabled: lectureAssociation, staleTime: 5 * 60_000 } });
  const [exerciceId, setExerciceId] = useState('');
  const tableau = useGetTableauDeBord(exerciceId ? { exerciceId } : undefined);
  const d = tableau.data;
  const listeExercices = [...(exercices.data ?? [])].sort((a, b) => b.dateDebut.localeCompare(a.dateDebut));

  return (
    <Stack gap="lg" maw={1240}>
      <Group justify="space-between" align="flex-end">
        <Stack gap={0}>
          <Title order={1} size={28}>
            {t('tableauDeBord.titre')}
          </Title>
          {d?.exercice && (
            <Text c="dimmed">{t('tableauDeBord.exerciceAffiche', { libelle: d.exercice.libelle })}</Text>
          )}
        </Stack>
        {listeExercices.length > 0 && (
          <NativeSelect
            label={t('tableauDeBord.exercice')}
            value={exerciceId}
            onChange={(e) => setExerciceId(e.currentTarget.value)}
            data={[
              { value: '', label: t('tableauDeBord.exerciceCourant') },
              ...listeExercices.map((e) => ({ value: e.id ?? '', label: e.libelle })),
            ]}
          />
        )}
      </Group>
      <Raccourcis />

      {tableau.isError && (
        <Alert color="red" role="alert">
          {messageErreur(tableau.error)}
        </Alert>
      )}
      {tableau.isPending && <Skeleton h={120} radius="lg" aria-label={t('commun.chargement')} />}

      {d && (
        <>
          <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }}>
            <Carte titre={t('tableauDeBord.recettes')}>
              <Montant valeur={d.recettes} size="xl" />
              <Comparaison
                courant={d.comparaison.recettesMoisCourant}
                precedent={d.comparaison.recettesMoisPrecedent}
                annee={d.comparaison.recettesAnneePrecedente}
              />
            </Carte>
            <Carte titre={t('tableauDeBord.depenses')}>
              <Montant valeur={d.depenses} size="xl" />
              <Comparaison
                courant={d.comparaison.depensesMoisCourant}
                precedent={d.comparaison.depensesMoisPrecedent}
                annee={d.comparaison.depensesAnneePrecedente}
              />
            </Carte>
            <Carte titre={t('tableauDeBord.solde')}>
              <Montant valeur={d.soldeTotal} size="xl" />
            </Carte>
            <Carte titre={t('tableauDeBord.membresActifs')}>
              <Text fw={600} size="xl">
                {d.membresActifs}
              </Text>
              {d.membresEnRetard > 0 && (
                <Text size="xs" c="dimmed">
                  {t('tableauDeBord.dontEnRetard', { n: d.membresEnRetard })}
                </Text>
              )}
            </Carte>
            <Carte titre={t('tableauDeBord.tauxRecouvrement')}>
              <BarreTaux taux={d.tauxRecouvrement} largeur={160} />
              <Text size="xs" c="dimmed">
                {t('tableauDeBord.recouvreSur', {
                  recouvre: formatMontant(d.montantRecouvre),
                  exigible: formatMontant(d.montantExigible),
                })}
              </Text>
            </Carte>
            <Carte titre={t('tableauDeBord.depensesEnCours')}>
              <Text size="sm">
                {t('tableauDeBord.aValiderMontant', {
                  n: d.depensesAValider,
                  montant: formatMontant(d.depensesAValiderMontant),
                })}
              </Text>
              <Text size="sm">
                {t('tableauDeBord.aPayerMontant', {
                  n: d.depensesAPayer,
                  montant: formatMontant(d.depensesAPayerMontant),
                })}
              </Text>
            </Carte>
          </SimpleGrid>

          <SimpleGrid cols={{ base: 1, lg: 2 }}>
            <Alertes donnees={d} />
            <Section id="titre-soldes" titre={t('tableauDeBord.soldesParCompte')}>
              {d.soldes.length === 0 ? (
                <Text c="dimmed">{t('tableauDeBord.aucunCompte')}</Text>
              ) : (
                <Table aria-label={t('tableauDeBord.soldesParCompte')}>
                  <Table.Tbody>
                    {d.soldes.map((c) => (
                      <Table.Tr key={c.compteId}>
                        <Table.Td>{c.libelle}</Table.Td>
                        <Table.Td>
                          {c.sousSeuil && <Statut ton="alerte">{t('tableauDeBord.sousSeuil')}</Statut>}
                        </Table.Td>
                        <Table.Td ta="right">
                          <Montant valeur={c.solde} />
                        </Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              )}
            </Section>
          </SimpleGrid>

          <ParMois donnees={d} />

          <Section id="titre-activite" titre={t('tableauDeBord.activiteRecente')}>
            {d.activiteRecente.length === 0 ? (
              <Text c="dimmed">{t('tableauDeBord.aucuneActivite')}</Text>
            ) : (
              <Table aria-label={t('tableauDeBord.activiteRecente')}>
                <Table.Tbody>
                  {d.activiteRecente.slice(0, 10).map((e, i) => (
                    <Table.Tr key={`${e.date ?? ''}-${i}`}>
                      <Table.Td w={160}>{formatDateHeure(e.date)}</Table.Td>
                      <Table.Td>{e.libelle}</Table.Td>
                      <Table.Td ta="right">
                        {e.montant !== null && e.montant !== undefined ? (
                          <Montant valeur={e.montant} />
                        ) : null}
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            )}
          </Section>
        </>
      )}
    </Stack>
  );
}
