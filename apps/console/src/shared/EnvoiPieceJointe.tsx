import { MIMES_PIECE_JOINTE, TAILLE_MAX_PIECE_JOINTE, uuidv7 } from '@assoflow/contracts';
import { Alert, Button, FileInput, Group, Stack, Text } from '@mantine/core';
import { useState } from 'react';
import {
  postPiecesJointes,
  postPiecesJointesIdConfirmer,
  postPiecesJointesIdUrlUpload,
} from '../api/generated/fichiers/fichiers';
import type { PieceJointe, PieceJointeEntiteType, PieceJointeMime } from '../api/generated/modeles';
import { t } from '../i18n';
import { messageErreur } from './erreurs';

const hex = (octets: ArrayBuffer) =>
  Array.from(new Uint8Array(octets), (o) => o.toString(16).padStart(2, '0')).join('');

/** Empreinte SHA-256 (hexadécimal) d'un contenu, vérifiée par le serveur à la confirmation. */
export const empreinteSha256 = async (contenu: ArrayBuffer) =>
  hex(await crypto.subtle.digest('SHA-256', contenu));

/**
 * Envoi d'une pièce jointe (docs/05 §7) : déclaration des métadonnées (type, taille, SHA-256), envoi direct
 * du fichier au stockage par l'URL présignée (`PUT`), puis confirmation par le serveur qui vérifie le contenu.
 */
export async function envoyerPieceJointe(
  fichier: File,
  entiteType: PieceJointeEntiteType,
  entiteId: string,
): Promise<PieceJointe> {
  if (!(MIMES_PIECE_JOINTE as readonly string[]).includes(fichier.type)) {
    throw new Error(t('pieceJointe.typeInvalide'));
  }
  if (fichier.size > TAILLE_MAX_PIECE_JOINTE) throw new Error(t('pieceJointe.tropGros'));
  const contenu = await fichier.arrayBuffer();
  const id = uuidv7();
  await postPiecesJointes({
    id,
    entiteType,
    entiteId,
    mime: fichier.type as PieceJointeMime,
    tailleOctets: fichier.size,
    sha256: await empreinteSha256(contenu),
  });
  const cible = await postPiecesJointesIdUrlUpload(id);
  const envoi = await fetch(cible.url, {
    method: 'PUT',
    headers: { ...(cible.entetes ?? {}) },
    body: contenu,
  });
  if (!envoi.ok) throw new Error(t('pieceJointe.envoiEchoue'));
  return postPiecesJointesIdConfirmer(id);
}

export const messageEnvoi = (e: unknown) =>
  e instanceof Error && !('probleme' in e) ? e.message : messageErreur(e);

/** Choix d'un justificatif (photo, PDF) et envoi immédiat ; `onEnvoyee` reçoit la pièce reçue. */
export function EnvoiPieceJointe({
  entiteType,
  entiteId,
  onEnvoyee,
  libelle = t('pieceJointe.ajouter'),
}: {
  entiteType: PieceJointeEntiteType;
  entiteId: string;
  onEnvoyee: (piece: PieceJointe) => void | Promise<void>;
  libelle?: string;
}) {
  const [fichier, setFichier] = useState<File | null>(null);
  const [enCours, setEnCours] = useState(false);
  const [erreur, setErreur] = useState<string>();

  const envoyer = async () => {
    if (!fichier) return;
    setEnCours(true);
    setErreur(undefined);
    try {
      const piece = await envoyerPieceJointe(fichier, entiteType, entiteId);
      setFichier(null);
      await onEnvoyee(piece);
    } catch (e) {
      setErreur(messageEnvoi(e));
    } finally {
      setEnCours(false);
    }
  };

  return (
    <Stack gap="xs">
      <Group align="flex-end">
        <FileInput
          label={libelle}
          placeholder={t('pieceJointe.choisir')}
          accept={MIMES_PIECE_JOINTE.join(',')}
          value={fichier}
          onChange={setFichier}
          clearable
          style={{ flex: 1 }}
        />
        <Button onClick={() => void envoyer()} disabled={!fichier} loading={enCours}>
          {t('pieceJointe.envoyer')}
        </Button>
      </Group>
      <Text size="xs" c="dimmed">
        {t('pieceJointe.aide')}
      </Text>
      {erreur && (
        <Alert color="red" role="alert">
          {erreur}
        </Alert>
      )}
    </Stack>
  );
}
