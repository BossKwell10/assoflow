import { formatMontant } from '@assoflow/contracts';
import {
  Alert,
  Button,
  Card,
  Group,
  NativeSelect,
  Progress,
  SimpleGrid,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { useState, type ReactNode } from 'react';
import { useGetExercices } from '../../api/generated/association/association';
import type {
  DemandeRapport,
  DemandeRapportFormat,
  GetRapportsRecouvrementParams,
  Tache,
} from '../../api/generated/modeles';
import { useGetRapportsRecouvrement, useGetTaches } from '../../api/generated/rapports/rapports';
import { Si, useAuMoinsUnePermission } from '../../auth/Si';
import { t } from '../../i18n';
import { messageErreur } from '../../shared/erreurs';
import { formatDate, formatDateHeure } from '../../shared/format';
import { Montant } from '../../shared/Montant';
import { BadgeStatut } from '../../shared/Statut';
import { TableauDonnees, type Colonne } from '../../shared/TableauDonnees';
import { BarreTaux, formatTaux } from '../cotisations/commun';
import { BoutonDemandeRapport, libelleTypeTache, ouvrirFichierTache } from './demandes';

function Section({ titre, children }: { titre: string; children: ReactNode }) {
  const id = `section-${titre.replace(/\W+/g, '-')}`;
  return (
    <Card withBorder radius="lg" padding="lg" component="section" aria-labelledby={id}>
      <Title order={2} size={20} id={id} mb="md">
        {titre}
      </Title>
      {children}
    </Card>
  );
}

/**
 * Recouvrement à l'écran (RF-075, RG-RAP-002) : période (par défaut l'exercice courant), taux global, barres par
 * mois et tableau par campagne ; les taux (ratios 0–1, null sans montant exigible) viennent de l'API.
 */
function Recouvrement() {
  const [periode, setPeriode] = useState<GetRapportsRecouvrementParams>({});
  const stats = useGetRapportsRecouvrement(periode);
  const r = stats.data;
  const maxMois = Math.max(1, ...(r?.parMois ?? []).map((m) => m.exigible ?? 0));

  return (
    <Section titre={t('rapports.recouvrement')}>
      <Stack>
        <Group align="flex-end">
          <TextInput
            type="date"
            label={t('rapports.du')}
            value={periode.du ?? ''}
            onChange={(e) => {
              const valeur = e.currentTarget.value || undefined;
              setPeriode((p) => ({ ...p, du: valeur }));
            }}
          />
          <TextInput
            type="date"
            label={t('rapports.au')}
            value={periode.au ?? ''}
            onChange={(e) => {
              const valeur = e.currentTarget.value || undefined;
              setPeriode((p) => ({ ...p, au: valeur }));
            }}
          />
        </Group>
        {stats.isError && (
          <Alert color="red" role="alert">
            {messageErreur(stats.error)}
          </Alert>
        )}
        {r && (
          <>
            <Text size="sm" c="dimmed">
              {t('rapports.periodeParDefaut', { debut: formatDate(r.debut), fin: formatDate(r.fin) })}
            </Text>
            <SimpleGrid cols={{ base: 1, sm: 3 }}>
              <Stack gap={2}>
                <Text size="sm" c="dimmed">
                  {t('rapports.exigible')}
                </Text>
                <Montant valeur={r.montantExigible ?? 0} size="lg" />
              </Stack>
              <Stack gap={2}>
                <Text size="sm" c="dimmed">
                  {t('rapports.recouvre')}
                </Text>
                <Montant valeur={r.montantRecouvre ?? 0} size="lg" />
              </Stack>
              <Stack gap={2}>
                <Text size="sm" c="dimmed">
                  {t('rapports.taux')}
                </Text>
                <BarreTaux taux={r.taux} />
              </Stack>
            </SimpleGrid>

            <Title order={3} size={16}>
              {t('rapports.parMois')}
            </Title>
            {(r.parMois ?? []).length === 0 ? (
              <Text c="dimmed">{t('commun.aucuneDonnee')}</Text>
            ) : (
              <Table aria-label={t('rapports.parMois')} verticalSpacing="xs">
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>{t('rapports.colMois')}</Table.Th>
                    <Table.Th>{t('rapports.colGraphique')}</Table.Th>
                    <Table.Th ta="right">{t('rapports.exigible')}</Table.Th>
                    <Table.Th ta="right">{t('rapports.recouvre')}</Table.Th>
                    <Table.Th ta="right">{t('rapports.taux')}</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {(r.parMois ?? []).map((m) => (
                    <Table.Tr key={m.mois}>
                      <Table.Td>{m.mois}</Table.Td>
                      <Table.Td w="40%">
                        <Progress.Root size="lg" aria-hidden>
                          <Progress.Section value={((m.recouvre ?? 0) / maxMois) * 100} color="teal" />
                          <Progress.Section
                            value={(Math.max(0, (m.exigible ?? 0) - (m.recouvre ?? 0)) / maxMois) * 100}
                            color="orange.2"
                          />
                        </Progress.Root>
                      </Table.Td>
                      <Table.Td ta="right">{formatMontant(m.exigible ?? 0)}</Table.Td>
                      <Table.Td ta="right">{formatMontant(m.recouvre ?? 0)}</Table.Td>
                      <Table.Td ta="right">{formatTaux(m.taux)}</Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            )}

            <Title order={3} size={16}>
              {t('rapports.parCampagne')}
            </Title>
            {(r.parCampagne ?? []).length === 0 ? (
              <Text c="dimmed">{t('commun.aucuneDonnee')}</Text>
            ) : (
              <Table aria-label={t('rapports.parCampagne')} verticalSpacing="xs">
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>{t('rapports.colCampagne')}</Table.Th>
                    <Table.Th ta="right">{t('rapports.exigible')}</Table.Th>
                    <Table.Th ta="right">{t('rapports.recouvre')}</Table.Th>
                    <Table.Th>{t('rapports.taux')}</Table.Th>
                    <Table.Th ta="right">{t('rapports.colEnRetard')}</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {(r.parCampagne ?? []).map((c) => (
                    <Table.Tr key={c.campagneId ?? c.libelle}>
                      <Table.Td>{c.libelle}</Table.Td>
                      <Table.Td ta="right">{formatMontant(c.exigible ?? 0)}</Table.Td>
                      <Table.Td ta="right">{formatMontant(c.recouvre ?? 0)}</Table.Td>
                      <Table.Td>
                        <BarreTaux taux={c.taux} />
                      </Table.Td>
                      <Table.Td ta="right">{c.echeancesEnRetard}</Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            )}
          </>
        )}
      </Stack>
    </Section>
  );
}

type TypePeriode = 'mois' | 'trimestre' | 'exercice' | 'personnalisee';
const aujourdHui = () => new Date().toISOString().slice(0, 10);
const finDeMois = (annee: number, mois: number) =>
  new Date(Date.UTC(annee, mois, 0)).toISOString().slice(0, 10);

/** Rapport financier (RF-071) : période (mois, trimestre, exercice, personnalisée) et format PDF / Excel. */
function RapportFinancier() {
  const lecture = useAuMoinsUnePermission('association.lire');
  const exercices = useGetExercices({ query: { enabled: lecture } });
  const [type, setType] = useState<TypePeriode>('mois');
  const [mois, setMois] = useState(aujourdHui().slice(0, 7));
  const [annee, setAnnee] = useState(aujourdHui().slice(0, 4));
  const [trimestre, setTrimestre] = useState('1');
  const [exerciceId, setExerciceId] = useState('');
  const [du, setDu] = useState('');
  const [au, setAu] = useState('');
  const [format, setFormat] = useState<DemandeRapportFormat>('pdf');
  const exercice = exerciceId || exercices.data?.find((e) => e.statut === 'ouvert')?.id || '';

  const parametres = (): DemandeRapport['parametres'] => {
    if (type === 'exercice') return { exerciceId: exercice };
    if (type === 'personnalisee') return { debut: du, fin: au };
    if (type === 'trimestre') {
      const premier = (Number(trimestre) - 1) * 3 + 1;
      return {
        debut: `${annee}-${String(premier).padStart(2, '0')}-01`,
        fin: finDeMois(Number(annee), premier + 2),
      };
    }
    const [a, m] = mois.split('-').map(Number);
    return { debut: `${mois}-01`, fin: finDeMois(a!, m!) };
  };
  const controler = () => {
    if (type === 'exercice' && !exercice) return t('rapports.exerciceRequis');
    if (type === 'personnalisee' && (!du || !au || du > au)) return t('rapports.periodeInvalide');
    if (type === 'mois' && !/^\d{4}-\d{2}$/.test(mois)) return t('rapports.periodeInvalide');
    if (type === 'trimestre' && !/^\d{4}$/.test(annee)) return t('rapports.periodeInvalide');
    return undefined;
  };

  return (
    <Stack>
      <Group align="flex-end" wrap="wrap">
        <NativeSelect
          label={t('rapports.periode')}
          value={type}
          onChange={(e) => setType(e.currentTarget.value as TypePeriode)}
          data={(['mois', 'trimestre', 'exercice', 'personnalisee'] as const).map((p) => ({
            value: p,
            label: t(`rapports.periodes.${p}`),
          }))}
        />
        {type === 'mois' && (
          <TextInput
            type="month"
            label={t('rapports.mois')}
            value={mois}
            onChange={(e) => setMois(e.currentTarget.value)}
          />
        )}
        {type === 'trimestre' && (
          <>
            <TextInput
              label={t('rapports.annee')}
              inputMode="numeric"
              value={annee}
              onChange={(e) => setAnnee(e.currentTarget.value)}
              w={100}
            />
            <NativeSelect
              label={t('rapports.trimestre')}
              value={trimestre}
              onChange={(e) => setTrimestre(e.currentTarget.value)}
              data={['1', '2', '3', '4'].map((n) => ({ value: n, label: `T${n}` }))}
            />
          </>
        )}
        {type === 'exercice' && (
          <NativeSelect
            label={t('rapports.exercice')}
            value={exercice}
            onChange={(e) => setExerciceId(e.currentTarget.value)}
            data={(exercices.data ?? []).map((e) => ({ value: e.id ?? '', label: e.libelle }))}
          />
        )}
        {type === 'personnalisee' && (
          <>
            <TextInput
              type="date"
              label={t('rapports.du')}
              value={du}
              onChange={(e) => setDu(e.currentTarget.value)}
            />
            <TextInput
              type="date"
              label={t('rapports.au')}
              value={au}
              onChange={(e) => setAu(e.currentTarget.value)}
            />
          </>
        )}
        <NativeSelect
          label={t('rapports.format')}
          value={format}
          onChange={(e) => setFormat(e.currentTarget.value as DemandeRapportFormat)}
          data={[
            { value: 'pdf', label: t('rapports.formats.pdf') },
            { value: 'xlsx', label: t('rapports.formats.xlsx') },
          ]}
        />
      </Group>
      <Group>
        <BoutonDemandeRapport
          libelle={t('rapports.generer')}
          variant="filled"
          avantEnvoi={controler}
          demande={() => ({ type: 'rapport_financier', format, parametres: parametres() })}
        />
      </Group>
    </Stack>
  );
}

function Exports() {
  return (
    <SimpleGrid cols={{ base: 1, sm: 2 }}>
      <BoutonDemandeRapport
        libelle={t('rapports.exportMembres')}
        demande={() => ({ type: 'export_membres', format: 'xlsx' })}
      />
      <BoutonDemandeRapport
        libelle={t('rapports.exportCotisants')}
        demande={() => ({ type: 'export_cotisants', format: 'xlsx' })}
      />
      <Si permission="audit.exporter">
        <BoutonDemandeRapport
          libelle={t('rapports.exportAudit')}
          demande={() => ({ type: 'export_audit', format: 'xlsx' })}
        />
      </Si>
      {/* Export complet de l'association : président (permission réservée association.modifier). */}
      <Si permission="association.modifier">
        <BoutonDemandeRapport
          libelle={t('rapports.exportComplet')}
          demande={() => ({ type: 'export_association_complet', format: 'zip' })}
        />
      </Si>
    </SimpleGrid>
  );
}

/** Dernières tâches de l'utilisateur (`GET /taches`) avec téléchargement du fichier produit. */
function DernieresTaches() {
  const taches = useGetTaches({ query: { refetchInterval: 10_000 } });
  const [erreur, setErreur] = useState<string>();
  const colonnes: Colonne<Tache>[] = [
    { cle: 'type', titre: t('rapports.colType'), rendu: (x) => libelleTypeTache(x.type) },
    { cle: 'date', titre: t('rapports.colDemandee'), rendu: (x) => formatDateHeure(x.createdAt) },
    {
      cle: 'statut',
      titre: t('rapports.colStatut'),
      rendu: (x) => <BadgeStatut domaine="tache" valeur={x.statut} />,
    },
    {
      cle: 'actions',
      titre: t('rapports.colActions'),
      rendu: (x) =>
        x.statut === 'terminee' ? (
          <Button
            size="xs"
            variant="light"
            aria-label={t('rapports.telechargerTache', { type: libelleTypeTache(x.type) })}
            onClick={() => {
              setErreur(undefined);
              ouvrirFichierTache(x.id).catch((e: unknown) =>
                setErreur(e instanceof Error && !('probleme' in e) ? e.message : messageErreur(e)),
              );
            }}
          >
            {t('rapports.telecharger')}
          </Button>
        ) : x.statut === 'echec' ? (
          <Text size="xs" c="dimmed">
            {x.erreur}
          </Text>
        ) : null,
    },
  ];
  return (
    <Stack gap="xs">
      {erreur && (
        <Alert color="red" role="alert">
          {erreur}
        </Alert>
      )}
      <TableauDonnees
        libelle={t('rapports.dernieresTaches')}
        colonnes={colonnes}
        lignes={taches.data}
        cleLigne={(x) => x.id}
        chargement={taches.isPending}
        erreur={taches.error}
        messageVide={t('rapports.aucuneTache')}
        largeurMin={600}
      />
      <Text size="xs" c="dimmed">
        {t('rapports.conservation')}
      </Text>
    </Stack>
  );
}

/** A24 — Rapports et exports (RF-071 à 075, RF-039). */
export function Rapports() {
  return (
    <Stack gap="lg" maw={1240}>
      <Title order={1} size={28}>
        {t('rapports.titre')}
      </Title>
      <Recouvrement />
      <Si permission="rapport.exporter">
        <Section titre={t('rapports.rapportFinancier')}>
          <RapportFinancier />
        </Section>
        <Section titre={t('rapports.exports')}>
          <Exports />
        </Section>
        <Section titre={t('rapports.dernieresTaches')}>
          <DernieresTaches />
        </Section>
      </Si>
    </Stack>
  );
}
