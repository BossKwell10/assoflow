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
  Stack,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useGetExercices } from '../../api/generated/association/association';
import {
  getDocumentsIdUrlTelechargement,
  getGetDocumentsQueryKey,
  patchDocumentsId,
  useGetDocuments,
} from '../../api/generated/fichiers/fichiers';
import { DocumentCategorie, type Document, type GetDocumentsParams } from '../../api/generated/modeles';
import { Si, useAuMoinsUnePermission } from '../../auth/Si';
import { t } from '../../i18n';
import { messageEnvoi } from '../../shared/EnvoiPieceJointe';
import { messageErreur } from '../../shared/erreurs';
import { formatDateHeure } from '../../shared/format';
import { sansVides, useRechercheTableau } from '../../shared/rechercheUrl';
import { Statut } from '../../shared/Statut';
import { TableauDonnees, type Colonne } from '../../shared/TableauDonnees';
import { envoyerDocument, MIMES_DOCUMENT } from './envoiDocument';
import type { RechercheDocuments } from './recherche';

const CATEGORIES = Object.values(DocumentCategorie);
const libelleCategorie = (c: string) => t(`documents.categories.${c as DocumentCategorie}`);
const taille = (octets: number) =>
  octets >= 1024 * 1024
    ? `${(octets / 1024 / 1024).toFixed(1).replace('.', ',')} Mo`
    : `${Math.ceil(octets / 1024)} Ko`;

function useExercices() {
  const lecture = useAuMoinsUnePermission('association.lire');
  return useGetExercices({ query: { enabled: lecture, staleTime: 5 * 60_000 } }).data ?? [];
}

/** Dépôt d'un nouveau document, ou d'une nouvelle version d'un document existant (`versionDe`). */
function DepotDocument({ versionDe, onFermer }: { versionDe?: Document; onFermer: () => void }) {
  const client = useQueryClient();
  const exercices = useExercices();
  const [fichier, setFichier] = useState<File | null>(null);
  const [titre, setTitre] = useState(versionDe?.titre ?? '');
  const [categorie, setCategorie] = useState<DocumentCategorie>(versionDe?.categorie ?? 'pv');
  const [exerciceId, setExerciceId] = useState(versionDe?.exerciceId ?? '');
  const [partage, setPartage] = useState(versionDe?.partageMembres ?? false);
  const [enCours, setEnCours] = useState(false);
  const [erreur, setErreur] = useState<string>();

  const deposer = async () => {
    if (!fichier || !titre.trim()) {
      setErreur(t('documents.champsRequis'));
      return;
    }
    setEnCours(true);
    setErreur(undefined);
    try {
      await envoyerDocument(
        fichier,
        { titre: titre.trim(), categorie, exerciceId: exerciceId || null, partageMembres: partage },
        versionDe?.id,
      );
      await client.invalidateQueries({ queryKey: getGetDocumentsQueryKey() });
      onFermer();
    } catch (e) {
      setErreur(messageEnvoi(e));
    } finally {
      setEnCours(false);
    }
  };

  return (
    <Modal
      opened
      onClose={onFermer}
      centered
      size="lg"
      title={
        versionDe ? t('documents.nouvelleVersionDe', { titre: versionDe.titre }) : t('documents.deposer')
      }
    >
      <Stack>
        <FileInput
          label={t('documents.fichier')}
          placeholder={t('pieceJointe.choisir')}
          accept={MIMES_DOCUMENT.join(',')}
          value={fichier}
          onChange={setFichier}
          required
          clearable
        />
        <Text size="xs" c="dimmed">
          {t('documents.aideFichier')}
        </Text>
        {!versionDe && (
          <>
            <TextInput
              label={t('documents.titreDocument')}
              required
              value={titre}
              onChange={(e) => setTitre(e.currentTarget.value)}
            />
            <NativeSelect
              label={t('documents.categorie')}
              value={categorie}
              onChange={(e) => setCategorie(e.currentTarget.value as DocumentCategorie)}
              data={CATEGORIES.map((c) => ({ value: c, label: libelleCategorie(c) }))}
            />
            <NativeSelect
              label={t('documents.exercice')}
              value={exerciceId}
              onChange={(e) => setExerciceId(e.currentTarget.value)}
              data={[
                { value: '', label: t('documents.sansExercice') },
                ...exercices.map((e) => ({ value: e.id ?? '', label: e.libelle })),
              ]}
            />
            <Checkbox
              label={t('documents.partager')}
              description={t('documents.partagerAide')}
              checked={partage}
              onChange={(e) => setPartage(e.currentTarget.checked)}
            />
          </>
        )}
        {erreur && (
          <Alert color="red" role="alert">
            {erreur}
          </Alert>
        )}
        <Group justify="flex-end">
          <Button variant="default" onClick={onFermer}>
            {t('commun.annuler')}
          </Button>
          <Button loading={enCours} onClick={() => void deposer()}>
            {t('documents.envoyer')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

/** Renommer et partager aux membres (RF-ADM-053). */
function EditionDocument({ document, onFermer }: { document: Document; onFermer: () => void }) {
  const client = useQueryClient();
  const [titre, setTitre] = useState(document.titre);
  const [partage, setPartage] = useState(document.partageMembres ?? false);
  const [enCours, setEnCours] = useState(false);
  const [erreur, setErreur] = useState<unknown>();

  const enregistrer = async () => {
    setEnCours(true);
    setErreur(undefined);
    try {
      await patchDocumentsId(document.id!, { titre: titre.trim(), partageMembres: partage });
      await client.invalidateQueries({ queryKey: getGetDocumentsQueryKey() });
      onFermer();
    } catch (e) {
      setErreur(e);
    } finally {
      setEnCours(false);
    }
  };

  return (
    <Modal opened onClose={onFermer} centered title={t('documents.modifierTitre')}>
      <Stack>
        <TextInput
          label={t('documents.titreDocument')}
          required
          value={titre}
          onChange={(e) => setTitre(e.currentTarget.value)}
        />
        <Checkbox
          label={t('documents.partager')}
          checked={partage}
          onChange={(e) => setPartage(e.currentTarget.checked)}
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
          <Button loading={enCours} disabled={!titre.trim()} onClick={() => void enregistrer()}>
            {t('commun.enregistrer')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

/**
 * A23 — Documents (RF-ADM-050 à 053) : classement par catégorie et exercice, dépôt par URL présignée,
 * versions, partage aux membres, consultation (PDF et images s'ouvrent dans le navigateur).
 */
export function Documents() {
  const { recherche, modifier, curseur, pagination } = useRechercheTableau<RechercheDocuments>();
  const exercices = useExercices();
  const [depot, setDepot] = useState(false);
  const [version, setVersion] = useState<Document>();
  const [edition, setEdition] = useState<Document>();
  const [erreur, setErreur] = useState<string>();
  const liste = useGetDocuments(
    sansVides<GetDocumentsParams>({
      categorie: recherche.categorie,
      exerciceId: recherche.exerciceId,
      limite: 50,
      curseur,
    }),
  );
  const libelleExercice = (id?: string | null) => exercices.find((e) => e.id === id)?.libelle ?? '—';

  const ouvrir = async (d: Document) => {
    setErreur(undefined);
    try {
      const u = await getDocumentsIdUrlTelechargement(d.id!);
      window.open(u.url, '_blank', 'noopener');
    } catch (e) {
      setErreur(messageErreur(e));
    }
  };

  const colonnes: Colonne<Document>[] = [
    {
      cle: 'titre',
      titre: t('documents.colTitre'),
      rendu: (d) => (
        <Stack gap={0}>
          <Text size="sm" fw={600}>
            {d.titre}
          </Text>
          <Text size="xs" c="dimmed">
            {d.mime} · {taille(d.tailleOctets)}
          </Text>
        </Stack>
      ),
    },
    { cle: 'categorie', titre: t('documents.colCategorie'), rendu: (d) => libelleCategorie(d.categorie) },
    { cle: 'exercice', titre: t('documents.colExercice'), rendu: (d) => libelleExercice(d.exerciceId) },
    {
      cle: 'version',
      titre: t('documents.colVersion'),
      rendu: (d) => (
        <Badge variant="light" radius="sm">
          {t('documents.version', { n: d.version ?? 1 })}
        </Badge>
      ),
    },
    {
      cle: 'partage',
      titre: t('documents.colPartage'),
      rendu: (d) =>
        d.partageMembres ? (
          <Statut ton="succes">{t('documents.partage')}</Statut>
        ) : (
          <Statut ton="neutre">{t('documents.prive')}</Statut>
        ),
    },
    {
      cle: 'statut',
      titre: t('documents.colStatut'),
      rendu: (d) =>
        d.statutUpload === 'recu' ? (
          <Statut ton="succes">{t('documents.recu')}</Statut>
        ) : (
          <Statut ton="attente">{t('documents.enAttente')}</Statut>
        ),
    },
    { cle: 'date', titre: t('documents.colDate'), rendu: (d) => formatDateHeure(d.createdAt) },
    {
      cle: 'actions',
      titre: t('documents.colActions'),
      rendu: (d) => (
        <Group gap={6} wrap="nowrap">
          <Button
            size="xs"
            variant="light"
            disabled={d.statutUpload !== 'recu'}
            onClick={() => void ouvrir(d)}
            aria-label={t('documents.ouvrirDocument', { titre: d.titre })}
          >
            {t('documents.ouvrir')}
          </Button>
          <Si permission="document.gerer">
            <Button
              size="xs"
              variant="default"
              onClick={() => setVersion(d)}
              aria-label={t('documents.nouvelleVersionDe', { titre: d.titre })}
            >
              {t('documents.nouvelleVersion')}
            </Button>
            <Button
              size="xs"
              variant="subtle"
              onClick={() => setEdition(d)}
              aria-label={t('documents.modifierDocument', { titre: d.titre })}
            >
              {t('commun.modifier')}
            </Button>
          </Si>
        </Group>
      ),
    },
  ];

  return (
    <Stack gap="lg" maw={1240}>
      <Group justify="space-between">
        <Title order={1} size={28}>
          {t('documents.titre')}
        </Title>
        <Si permission="document.gerer">
          <Button onClick={() => setDepot(true)}>{t('documents.deposer')}</Button>
        </Si>
      </Group>
      <Card withBorder radius={12} padding="md" style={{ borderColor: '#E3E6EA' }}>
        <Group align="flex-end">
          <NativeSelect
            label={t('documents.categorie')}
            value={recherche.categorie ?? ''}
            onChange={(e) => modifier({ categorie: e.currentTarget.value || undefined })}
            data={[
              { value: '', label: t('documents.toutesCategories') },
              ...CATEGORIES.map((c) => ({ value: c, label: libelleCategorie(c) })),
            ]}
          />
          <NativeSelect
            label={t('documents.exercice')}
            value={recherche.exerciceId ?? ''}
            onChange={(e) => modifier({ exerciceId: e.currentTarget.value || undefined })}
            data={[
              { value: '', label: t('documents.tousExercices') },
              ...exercices.map((e) => ({ value: e.id ?? '', label: e.libelle })),
            ]}
          />
        </Group>
      </Card>
      {erreur && (
        <Alert color="red" role="alert">
          {erreur}
        </Alert>
      )}
      <TableauDonnees
        libelle={t('documents.titre')}
        colonnes={colonnes}
        lignes={liste.data?.donnees}
        cleLigne={(d) => d.id ?? d.sha256}
        chargement={liste.isPending}
        erreur={liste.error}
        pagination={{ ...pagination, curseurSuivant: liste.data?.page.curseurSuivant }}
        messageVide={t('documents.aucun')}
      />
      {depot && <DepotDocument onFermer={() => setDepot(false)} />}
      {version && (
        <DepotDocument key={version.id} versionDe={version} onFermer={() => setVersion(undefined)} />
      )}
      {edition && (
        <EditionDocument key={edition.id} document={edition} onFermer={() => setEdition(undefined)} />
      )}
    </Stack>
  );
}
