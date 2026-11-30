import {
  depenseCreationSchema,
  formatMontant,
  STATUTS_DEPENSE,
  uuidv7,
  validationsRequises,
} from '@assoflow/contracts';
import {
  Alert,
  Anchor,
  Button,
  Card,
  Group,
  Modal,
  NativeSelect,
  Select,
  Stack,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { useGetAssociation } from '../../api/generated/association/association';
import {
  getGetDepensesQueryKey,
  postDepenses,
  useGetCategoriesDepense,
  useGetDepenses,
} from '../../api/generated/depenses/depenses';
import { useGetMembres } from '../../api/generated/membres/membres';
import type { Depense, GetDepensesParams } from '../../api/generated/modeles';
import { useGetComptes } from '../../api/generated/tresorerie/tresorerie';
import { Si, useAuMoinsUnePermission } from '../../auth/Si';
import { t } from '../../i18n';
import { ChampMontant } from '../../shared/ChampMontant';
import { erreursDeChamps, messageErreur } from '../../shared/erreurs';
import { formatDate } from '../../shared/format';
import { Montant } from '../../shared/Montant';
import { useRechercheTableau } from '../../shared/rechercheUrl';
import { BadgeStatut } from '../../shared/Statut';
import { TableauDonnees, type Colonne } from '../../shared/TableauDonnees';
import { nomMembre } from '../membres/commun';
import type { RechercheDepenses } from './recherche';

const aujourdhui = () => new Date().toISOString().slice(0, 10);

/** Validations reçues / requises (RG-DEP-002). */
export function avancementValidations(d: Depense): string {
  const approuvees = (d.validations ?? []).filter((v) => v.decision === 'approuvee').length;
  return `${approuvees}/${d.validationsRequises ?? 1}`;
}

/** Création d'une dépense (RF-040, RF-044, RG-DEP-001, 002) : statut soumise, valideurs notifiés. */
function NouvelleDepense({ ouvert, onFermer }: { ouvert: boolean; onFermer: () => void }) {
  const client = useQueryClient();
  const naviguer = useNavigate();
  const categories = useGetCategoriesDepense();
  const comptes = useGetComptes();
  const association = useGetAssociation();
  const [champs, setChamps] = useState({
    libelle: '',
    montant: null as number | null,
    dateDepense: aujourdhui(),
    categorieId: '',
    beneficiaire: '',
    beneficiaireMembreId: null as string | null,
    compteId: '',
  });
  const [q, setQ] = useState('');
  const [qDiffere] = useDebouncedValue(q, 250);
  const membres = useGetMembres({ q: qDiffere, limite: 8 }, { query: { enabled: qDiffere.length >= 2 } });
  const [erreurs, setErreurs] = useState<Record<string, string>>({});
  const [erreur, setErreur] = useState<unknown>();
  const [enCours, setEnCours] = useState(false);
  const maj = (c: Partial<typeof champs>) => setChamps((p) => ({ ...p, ...c }));
  const actives = (categories.data ?? []).filter((c) => c.actif !== false);
  const comptesActifs = (comptes.data ?? []).filter((c) => c.actif !== false);
  const seuil = association.data?.seuilDoubleValidation;
  const doubleValidation =
    champs.montant !== null && seuil !== undefined && validationsRequises(champs.montant, seuil) === 2;

  const creer = async () => {
    const corps = {
      ...champs,
      id: uuidv7(),
      montant: champs.montant ?? undefined,
      categorieId: champs.categorieId || actives[0]?.id || '',
      compteId: champs.compteId || comptesActifs[0]?.id || '',
    };
    const v = depenseCreationSchema.safeParse(corps);
    if (!v.success) {
      const e: Record<string, string> = {};
      for (const i of v.error.issues) e[String(i.path[0])] ??= i.message;
      setErreurs(e);
      return;
    }
    setEnCours(true);
    setErreur(undefined);
    try {
      const d = await postDepenses(v.data);
      await client.invalidateQueries({ queryKey: getGetDepensesQueryKey() });
      onFermer();
      void naviguer({ to: `/tresorerie/depenses/${d.id}` });
    } catch (e) {
      setErreur(e);
      setErreurs(erreursDeChamps(e));
    } finally {
      setEnCours(false);
    }
  };

  return (
    <Modal opened={ouvert} onClose={onFermer} title={t('depenses.nouvelle')} centered size="lg">
      <Stack>
        <TextInput
          label={t('depenses.libelle')}
          required
          value={champs.libelle}
          error={erreurs.libelle}
          onChange={(e) => maj({ libelle: e.currentTarget.value })}
        />
        <ChampMontant
          label={t('depenses.montant')}
          required
          value={champs.montant}
          error={erreurs.montant}
          onChange={(v) => maj({ montant: v })}
        />
        {doubleValidation && (
          <Alert color="blue" role="status">
            {t('depenses.doubleValidation', { seuil: formatMontant(seuil) })}
          </Alert>
        )}
        <TextInput
          type="date"
          label={t('depenses.date')}
          required
          value={champs.dateDepense}
          error={erreurs.dateDepense}
          onChange={(e) => maj({ dateDepense: e.currentTarget.value })}
        />
        <NativeSelect
          label={t('depenses.categorie')}
          required
          value={champs.categorieId || actives[0]?.id || ''}
          error={erreurs.categorieId}
          onChange={(e) => maj({ categorieId: e.currentTarget.value })}
          data={actives.map((c) => ({ value: c.id!, label: c.libelle }))}
        />
        <TextInput
          label={t('depenses.beneficiaire')}
          required
          value={champs.beneficiaire}
          error={erreurs.beneficiaire}
          onChange={(e) => maj({ beneficiaire: e.currentTarget.value })}
        />
        <Select
          label={t('depenses.membreBeneficiaire')}
          placeholder={t('depenses.rechercherMembre')}
          searchable
          clearable
          searchValue={q}
          onSearchChange={setQ}
          value={champs.beneficiaireMembreId}
          onChange={(v) => maj({ beneficiaireMembreId: v })}
          data={(membres.data?.donnees ?? []).map((m) => ({
            value: m.id,
            label: `${nomMembre(m)} (${m.numero})`,
          }))}
          nothingFoundMessage={qDiffere.length >= 2 ? t('depenses.aucunMembre') : undefined}
        />
        <NativeSelect
          label={t('depenses.compte')}
          required
          value={champs.compteId || comptesActifs[0]?.id || ''}
          error={erreurs.compteId}
          onChange={(e) => maj({ compteId: e.currentTarget.value })}
          data={comptesActifs.map((c) => ({ value: c.id!, label: c.libelle }))}
        />
        {erreur !== undefined && (
          <Alert color="red" role="alert">
            {messageErreur(erreur)}
          </Alert>
        )}
        <Group justify="flex-end">
          <Button variant="default" onClick={onFermer}>
            {t('commun.annuler')}
          </Button>
          <Button onClick={() => void creer()} loading={enCours}>
            {t('depenses.soumettre')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

/** A14 — Dépenses (RF-040, RF-044) : liste filtrable, création. */
export function Depenses() {
  const { recherche, modifier, curseur, pagination } = useRechercheTableau<RechercheDepenses>();
  const [creation, setCreation] = useState(false);
  const categories = useGetCategoriesDepense();
  const peutValider = useAuMoinsUnePermission('depense.valider');
  const parametres = Object.fromEntries(
    Object.entries({ ...recherche, curseurs: undefined, limite: 50, curseur }).filter(
      ([, v]) => v !== undefined && v !== '',
    ),
  ) as GetDepensesParams;
  const depenses = useGetDepenses(parametres);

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
    { cle: 'categorie', titre: t('depenses.colCategorie'), rendu: (d) => d.categorieLibelle ?? '' },
    { cle: 'montant', titre: t('depenses.colMontant'), rendu: (d) => <Montant valeur={d.montant} /> },
    { cle: 'demandeur', titre: t('depenses.colDemandeur'), rendu: (d) => d.demandeur?.nom ?? '' },
    { cle: 'validations', titre: t('depenses.colValidations'), rendu: (d) => avancementValidations(d) },
    {
      cle: 'statut',
      titre: t('depenses.colStatut'),
      rendu: (d) => <BadgeStatut domaine="depense" valeur={d.statut ?? 'soumise'} />,
    },
  ];

  return (
    <Stack gap="lg" maw={1240}>
      <Group justify="space-between">
        <Title order={1} size={28}>
          {t('depenses.titre')}
        </Title>
        <Group>
          {peutValider && (
            <Button component={Link} to="/tresorerie/a-valider" variant="default">
              {t('depenses.aValider')}
            </Button>
          )}
          <Si permission="depense.creer">
            <Button onClick={() => setCreation(true)}>{t('depenses.nouvelle')}</Button>
          </Si>
        </Group>
      </Group>
      <Card withBorder radius={12} padding="md" style={{ borderColor: '#E3E6EA' }}>
        <Group align="flex-end">
          <NativeSelect
            label={t('depenses.statut')}
            value={recherche.statut ?? ''}
            onChange={(e) => modifier({ statut: e.currentTarget.value || undefined })}
            data={[
              { value: '', label: t('depenses.tousStatuts') },
              ...STATUTS_DEPENSE.map((s) => ({ value: s, label: t(`depenses.statut_${s}`) })),
            ]}
          />
          <NativeSelect
            label={t('depenses.categorie')}
            value={recherche.categorieId ?? ''}
            onChange={(e) => modifier({ categorieId: e.currentTarget.value || undefined })}
            data={[
              { value: '', label: t('depenses.toutesCategories') },
              ...(categories.data ?? []).map((c) => ({ value: c.id!, label: c.libelle })),
            ]}
          />
          <TextInput
            type="date"
            label={t('depenses.du')}
            value={recherche.du ?? ''}
            onChange={(e) => modifier({ du: e.currentTarget.value || undefined })}
          />
          <TextInput
            type="date"
            label={t('depenses.au')}
            value={recherche.au ?? ''}
            onChange={(e) => modifier({ au: e.currentTarget.value || undefined })}
          />
        </Group>
      </Card>
      <TableauDonnees
        libelle={t('depenses.titre')}
        colonnes={colonnes}
        lignes={depenses.data?.donnees}
        cleLigne={(d) => d.id}
        chargement={depenses.isPending}
        erreur={depenses.error}
        pagination={{ ...pagination, curseurSuivant: depenses.data?.page?.curseurSuivant }}
        messageVide={t('depenses.aucune')}
      />
      <Text size="xs" c="dimmed">
        {t('depenses.aide')}
      </Text>
      {creation && <NouvelleDepense ouvert onFermer={() => setCreation(false)} />}
    </Stack>
  );
}
