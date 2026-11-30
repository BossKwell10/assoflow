import { ajustementSchema, formatMontant, TYPES_COMPTE, transfertSchema, uuidv7 } from '@assoflow/contracts';
import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  FileInput,
  Group,
  Modal,
  NativeSelect,
  Radio,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  TextInput,
  Title,
} from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { Compte, GetMouvementsParams, Mouvement } from '../../api/generated/modeles';
import {
  getGetComptesQueryKey,
  getGetMouvementsQueryKey,
  patchComptesId,
  postAjustements,
  postComptes,
  postTransferts,
  useGetComptes,
  useGetMouvements,
} from '../../api/generated/tresorerie/tresorerie';
import { Si } from '../../auth/Si';
import { t, type CleTexte } from '../../i18n';
import { ChampMontant } from '../../shared/ChampMontant';
import { envoyerPieceJointe } from '../../shared/EnvoiPieceJointe';
import { erreursDeChamps, messageErreur } from '../../shared/erreurs';
import { formatDate } from '../../shared/format';
import { Montant } from '../../shared/Montant';
import { useRechercheTableau } from '../../shared/rechercheUrl';
import { TableauDonnees, type Colonne } from '../../shared/TableauDonnees';
import type { RechercheJournal } from './recherche';

const ORIGINES = [
  'paiement',
  'annulation_paiement',
  'depense',
  'transfert',
  'ajustement',
  'solde_initial',
] as const;
const aujourdhui = () => new Date().toISOString().slice(0, 10);
const libelleType = (type: string) => t(`tresorerie.type_${type}` as CleTexte);
const libelleOrigine = (o: string) => t(`tresorerie.origine_${o}` as CleTexte);

/** Erreurs de validation Zod → message par champ (premier niveau). */
function erreursZod(issues: { path: PropertyKey[]; message: string }[]): Record<string, string> {
  const e: Record<string, string> = {};
  for (const i of issues) e[String(i.path[0])] ??= i.message;
  return e;
}

function useRafraichir() {
  const client = useQueryClient();
  return () =>
    Promise.all([
      client.invalidateQueries({ queryKey: getGetComptesQueryKey() }),
      client.invalidateQueries({ queryKey: getGetMouvementsQueryKey() }),
    ]);
}

/** Création (RF-043) ou modification d'un compte : le solde vient du journal, jamais d'une saisie. */
function FormulaireCompte({
  compte,
  ouvert,
  onFermer,
}: {
  compte?: Compte;
  ouvert: boolean;
  onFermer: () => void;
}) {
  const rafraichir = useRafraichir();
  const [champs, setChamps] = useState({
    type: compte?.type ?? 'caisse',
    libelle: compte?.libelle ?? '',
    banqueOuOperateur: compte?.banqueOuOperateur ?? '',
    numeroCompte: compte?.numeroCompte ?? '',
    soldeInitial: 0 as number | null,
    actif: compte?.actif ?? true,
  });
  const [erreurs, setErreurs] = useState<Record<string, string>>({});
  const [erreur, setErreur] = useState<unknown>();
  const [enCours, setEnCours] = useState(false);
  const maj = (c: Partial<typeof champs>) => setChamps((p) => ({ ...p, ...c }));

  const enregistrer = async () => {
    if (!champs.libelle.trim()) {
      setErreurs({ libelle: t('tresorerie.champRequis') });
      return;
    }
    setEnCours(true);
    setErreur(undefined);
    try {
      const corps = {
        type: champs.type,
        libelle: champs.libelle.trim(),
        banqueOuOperateur: champs.banqueOuOperateur || null,
        numeroCompte: champs.numeroCompte || null,
      };
      if (compte?.id) await patchComptesId(compte.id, { ...corps, actif: champs.actif });
      else await postComptes({ ...corps, soldeInitial: champs.soldeInitial ?? 0 });
      await rafraichir();
      onFermer();
    } catch (e) {
      setErreur(e);
      setErreurs(erreursDeChamps(e));
    } finally {
      setEnCours(false);
    }
  };

  return (
    <Modal
      opened={ouvert}
      onClose={onFermer}
      title={compte ? t('tresorerie.modifierCompte') : t('tresorerie.nouveauCompte')}
      centered
    >
      <Stack>
        <NativeSelect
          label={t('tresorerie.typeCompte')}
          value={champs.type}
          disabled={Boolean(compte)}
          onChange={(e) => maj({ type: e.currentTarget.value as Compte['type'] })}
          data={TYPES_COMPTE.map((ty) => ({ value: ty, label: libelleType(ty) }))}
        />
        <TextInput
          label={t('tresorerie.libelle')}
          required
          value={champs.libelle}
          error={erreurs.libelle}
          onChange={(e) => maj({ libelle: e.currentTarget.value })}
        />
        <TextInput
          label={t('tresorerie.banqueOuOperateur')}
          value={champs.banqueOuOperateur}
          onChange={(e) => maj({ banqueOuOperateur: e.currentTarget.value })}
        />
        <TextInput
          label={t('tresorerie.numeroCompte')}
          value={champs.numeroCompte}
          onChange={(e) => maj({ numeroCompte: e.currentTarget.value })}
        />
        {compte ? (
          <Checkbox
            label={t('tresorerie.compteActif')}
            checked={champs.actif}
            onChange={(e) => maj({ actif: e.currentTarget.checked })}
          />
        ) : (
          <ChampMontant
            label={t('tresorerie.soldeInitial')}
            value={champs.soldeInitial}
            onChange={(v) => maj({ soldeInitial: v })}
          />
        )}
        {erreur !== undefined && (
          <Alert color="red" role="alert">
            {messageErreur(erreur)}
          </Alert>
        )}
        <Group justify="flex-end">
          <Button variant="default" onClick={onFermer}>
            {t('commun.annuler')}
          </Button>
          <Button onClick={() => void enregistrer()} loading={enCours}>
            {t('commun.enregistrer')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

/** RG-TRE-002 : transfert entre deux comptes (sortie et entrée le même jour). */
function FormulaireTransfert({
  comptes,
  ouvert,
  onFermer,
}: {
  comptes: Compte[];
  ouvert: boolean;
  onFermer: () => void;
}) {
  const rafraichir = useRafraichir();
  const actifs = comptes.filter((c) => c.actif !== false);
  const [champs, setChamps] = useState({
    compteSourceId: actifs[0]?.id ?? '',
    compteDestId: actifs[1]?.id ?? '',
    montant: null as number | null,
    dateTransfert: aujourdhui(),
    libelle: '',
  });
  const [erreurs, setErreurs] = useState<Record<string, string>>({});
  const [erreur, setErreur] = useState<unknown>();
  const [enCours, setEnCours] = useState(false);
  const maj = (c: Partial<typeof champs>) => setChamps((p) => ({ ...p, ...c }));
  const options = actifs.map((c) => ({ value: c.id!, label: `${c.libelle} (${formatSolde(c)})` }));

  const transferer = async () => {
    const v = transfertSchema.safeParse({ ...champs, montant: champs.montant ?? undefined });
    if (!v.success) {
      setErreurs(erreursZod(v.error.issues));
      return;
    }
    setEnCours(true);
    setErreur(undefined);
    try {
      await postTransferts(v.data);
      await rafraichir();
      onFermer();
    } catch (e) {
      setErreur(e);
      setErreurs(erreursDeChamps(e));
    } finally {
      setEnCours(false);
    }
  };

  return (
    <Modal opened={ouvert} onClose={onFermer} title={t('tresorerie.transfert')} centered>
      <Stack>
        <NativeSelect
          label={t('tresorerie.compteSource')}
          value={champs.compteSourceId}
          onChange={(e) => maj({ compteSourceId: e.currentTarget.value })}
          data={options}
        />
        <NativeSelect
          label={t('tresorerie.compteDest')}
          value={champs.compteDestId}
          error={erreurs.compteDestId}
          onChange={(e) => maj({ compteDestId: e.currentTarget.value })}
          data={options}
        />
        <ChampMontant
          label={t('tresorerie.montant')}
          required
          value={champs.montant}
          error={erreurs.montant}
          onChange={(v) => maj({ montant: v })}
        />
        <TextInput
          type="date"
          label={t('tresorerie.date')}
          value={champs.dateTransfert}
          error={erreurs.dateTransfert}
          onChange={(e) => maj({ dateTransfert: e.currentTarget.value })}
        />
        <TextInput
          label={t('tresorerie.libelle')}
          required
          value={champs.libelle}
          error={erreurs.libelle}
          onChange={(e) => maj({ libelle: e.currentTarget.value })}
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
          <Button onClick={() => void transferer()} loading={enCours}>
            {t('tresorerie.transferer')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

/** RG-TRE-004 : ajustement avec motif et justificatif obligatoires (commissaire notifié). */
function FormulaireAjustement({
  comptes,
  ouvert,
  onFermer,
}: {
  comptes: Compte[];
  ouvert: boolean;
  onFermer: () => void;
}) {
  const rafraichir = useRafraichir();
  const [champs, setChamps] = useState({
    compteId: comptes[0]?.id ?? '',
    sens: 'entree' as 'entree' | 'sortie',
    montant: null as number | null,
    dateOperation: aujourdhui(),
    motif: '',
  });
  const [fichier, setFichier] = useState<File | null>(null);
  const [erreurs, setErreurs] = useState<Record<string, string>>({});
  const [erreur, setErreur] = useState<string>();
  const [enCours, setEnCours] = useState(false);
  const maj = (c: Partial<typeof champs>) => setChamps((p) => ({ ...p, ...c }));

  const ajuster = async () => {
    const id = uuidv7();
    const v = ajustementSchema.safeParse({
      ...champs,
      id,
      montant: champs.montant ?? undefined,
      pieceJointeId: id,
    });
    const e = v.success ? {} : erreursZod(v.error.issues);
    if (!fichier) e.piece = t('tresorerie.justificatifObligatoire');
    if (!v.success || !fichier) {
      setErreurs(e);
      return;
    }
    setEnCours(true);
    setErreur(undefined);
    try {
      const piece = await envoyerPieceJointe(fichier, 'ajustement', id);
      await postAjustements({ ...v.data, pieceJointeId: piece.id });
      await rafraichir();
      onFermer();
    } catch (x) {
      setErreur(x instanceof Error && !('probleme' in x) ? x.message : messageErreur(x));
      setErreurs(erreursDeChamps(x));
    } finally {
      setEnCours(false);
    }
  };

  return (
    <Modal opened={ouvert} onClose={onFermer} title={t('tresorerie.ajustement')} centered>
      <Stack>
        <Text size="sm" c="dimmed">
          {t('tresorerie.ajustementAide')}
        </Text>
        <NativeSelect
          label={t('tresorerie.compte')}
          value={champs.compteId}
          onChange={(e) => maj({ compteId: e.currentTarget.value })}
          data={comptes.map((c) => ({ value: c.id!, label: c.libelle }))}
        />
        <Radio.Group
          label={t('tresorerie.sens')}
          value={champs.sens}
          onChange={(v) => maj({ sens: v as 'entree' | 'sortie' })}
        >
          <Group mt="xs">
            <Radio value="entree" label={t('tresorerie.entree')} />
            <Radio value="sortie" label={t('tresorerie.sortie')} />
          </Group>
        </Radio.Group>
        <ChampMontant
          label={t('tresorerie.montant')}
          required
          value={champs.montant}
          error={erreurs.montant}
          onChange={(v) => maj({ montant: v })}
        />
        <TextInput
          type="date"
          label={t('tresorerie.date')}
          value={champs.dateOperation}
          onChange={(e) => maj({ dateOperation: e.currentTarget.value })}
        />
        <Textarea
          label={t('tresorerie.motif')}
          required
          value={champs.motif}
          error={erreurs.motif}
          onChange={(e) => maj({ motif: e.currentTarget.value })}
        />
        <FileInput
          label={t('tresorerie.justificatif')}
          required
          placeholder={t('pieceJointe.choisir')}
          value={fichier}
          error={erreurs.piece}
          onChange={setFichier}
        />
        {erreur && (
          <Alert color="red" role="alert">
            {erreur}
          </Alert>
        )}
        <Group justify="flex-end">
          <Button variant="default" onClick={onFermer}>
            {t('commun.annuler')}
          </Button>
          <Button onClick={() => void ajuster()} loading={enCours}>
            {t('tresorerie.ajuster')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

const formatSolde = (c: Compte) => formatMontant(c.solde ?? 0);

/**
 * A13 — Comptes et journal (RF-043, RF-046, RG-TRE-001 à 004) : soldes calculés depuis le journal,
 * journal chronologique filtrable, transferts et ajustements.
 */
export function Tresorerie() {
  const { recherche, modifier, curseur, pagination } = useRechercheTableau<RechercheJournal>();
  const comptes = useGetComptes();
  const [compteEdite, setCompteEdite] = useState<Compte | 'nouveau'>();
  const [transfert, setTransfert] = useState(false);
  const [ajustement, setAjustement] = useState(false);
  const parametres = Object.fromEntries(
    Object.entries({ ...recherche, curseurs: undefined, limite: 50, curseur }).filter(
      ([, v]) => v !== undefined && v !== '',
    ),
  ) as GetMouvementsParams;
  const mouvements = useGetMouvements(parametres);
  const listeComptes = comptes.data ?? [];

  const colonnes: Colonne<Mouvement>[] = [
    { cle: 'date', titre: t('tresorerie.colDate'), rendu: (m) => formatDate(m.dateOperation) },
    { cle: 'compte', titre: t('tresorerie.colCompte'), rendu: (m) => m.compteLibelle ?? '' },
    { cle: 'libelle', titre: t('tresorerie.colLibelle'), rendu: (m) => m.libelle ?? '' },
    {
      cle: 'montant',
      titre: t('tresorerie.colMontant'),
      rendu: (m) => <Montant valeur={m.sens === 'sortie' ? -(m.montant ?? 0) : (m.montant ?? 0)} />,
    },
    { cle: 'origine', titre: t('tresorerie.colOrigine'), rendu: (m) => libelleOrigine(m.origineType ?? '') },
    { cle: 'par', titre: t('tresorerie.colPar'), rendu: (m) => m.creePar ?? '—' },
  ];

  return (
    <Stack gap="lg" maw={1240}>
      <Group justify="space-between">
        <Title order={1} size={28}>
          {t('tresorerie.titre')}
        </Title>
        <Group>
          <Si permission="tresorerie.transferer">
            <Button variant="default" onClick={() => setCompteEdite('nouveau')}>
              {t('tresorerie.nouveauCompte')}
            </Button>
            <Button variant="default" onClick={() => setTransfert(true)} disabled={listeComptes.length < 2}>
              {t('tresorerie.transfert')}
            </Button>
          </Si>
          <Si permission="tresorerie.ajuster">
            <Button variant="default" onClick={() => setAjustement(true)} disabled={!listeComptes.length}>
              {t('tresorerie.ajustement')}
            </Button>
          </Si>
        </Group>
      </Group>

      {comptes.isError && (
        <Alert color="red" role="alert">
          {messageErreur(comptes.error)}
        </Alert>
      )}
      <SimpleGrid cols={{ base: 1, sm: 2, md: 3 }} aria-label={t('tresorerie.comptes')} role="list">
        {listeComptes.map((c) => (
          <Card key={c.id} withBorder radius={12} padding="md" role="listitem" aria-label={c.libelle}>
            <Group justify="space-between" align="flex-start">
              <Stack gap={2}>
                <Text fw={600}>{c.libelle}</Text>
                <Text size="xs" c="dimmed">
                  {libelleType(c.type)}
                  {c.banqueOuOperateur ? ` — ${c.banqueOuOperateur}` : ''}
                </Text>
              </Stack>
              {c.actif === false && <Badge color="gray">{t('tresorerie.inactif')}</Badge>}
            </Group>
            <Montant valeur={c.solde ?? 0} size="xl" mt="sm" />
            <Si permission="tresorerie.transferer">
              <Button size="xs" variant="subtle" mt="xs" onClick={() => setCompteEdite(c)}>
                {t('commun.modifier')}
              </Button>
            </Si>
          </Card>
        ))}
      </SimpleGrid>

      <Title order={2} size={20}>
        {t('tresorerie.journal')}
      </Title>
      <Card withBorder radius={12} padding="md" style={{ borderColor: '#E3E6EA' }}>
        <Group align="flex-end">
          <NativeSelect
            label={t('tresorerie.compte')}
            value={recherche.compteId ?? ''}
            onChange={(e) => modifier({ compteId: e.currentTarget.value || undefined })}
            data={[
              { value: '', label: t('tresorerie.tousComptes') },
              ...listeComptes.map((c) => ({ value: c.id!, label: c.libelle })),
            ]}
          />
          <TextInput
            type="date"
            label={t('tresorerie.du')}
            value={recherche.du ?? ''}
            onChange={(e) => modifier({ du: e.currentTarget.value || undefined })}
          />
          <TextInput
            type="date"
            label={t('tresorerie.au')}
            value={recherche.au ?? ''}
            onChange={(e) => modifier({ au: e.currentTarget.value || undefined })}
          />
          <NativeSelect
            label={t('tresorerie.origine')}
            value={recherche.origineType ?? ''}
            onChange={(e) => modifier({ origineType: e.currentTarget.value || undefined })}
            data={[
              { value: '', label: t('tresorerie.toutesOrigines') },
              ...ORIGINES.map((o) => ({ value: o, label: libelleOrigine(o) })),
            ]}
          />
        </Group>
      </Card>
      <TableauDonnees
        libelle={t('tresorerie.journal')}
        colonnes={colonnes}
        lignes={mouvements.data?.donnees}
        cleLigne={(m) => String(m.id)}
        chargement={mouvements.isPending}
        erreur={mouvements.error}
        pagination={{ ...pagination, curseurSuivant: mouvements.data?.page?.curseurSuivant }}
        messageVide={t('tresorerie.aucunMouvement')}
      />

      {compteEdite !== undefined && (
        <FormulaireCompte
          ouvert
          compte={compteEdite === 'nouveau' ? undefined : compteEdite}
          onFermer={() => setCompteEdite(undefined)}
        />
      )}
      {transfert && (
        <FormulaireTransfert ouvert comptes={listeComptes} onFermer={() => setTransfert(false)} />
      )}
      {ajustement && (
        <FormulaireAjustement ouvert comptes={listeComptes} onFermer={() => setAjustement(false)} />
      )}
    </Stack>
  );
}
