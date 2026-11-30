import { MIMES_PIECE_JOINTE, TAILLE_MAX_PIECE_JOINTE } from '@assoflow/contracts';
import {
  postDocuments,
  postDocumentsIdConfirmer,
  postDocumentsIdVersions,
} from '../../api/generated/fichiers/fichiers';
import type { Document, DocumentCategorie, DocumentCreationMime } from '../../api/generated/modeles';
import { t } from '../../i18n';
import { empreinteSha256 } from '../../shared/EnvoiPieceJointe';

/** Documents visualisables dans le navigateur (PDF, images) ; mêmes limites que les pièces jointes. */
export const MIMES_DOCUMENT = MIMES_PIECE_JOINTE.filter((m) => !m.startsWith('audio/'));

export interface MetaDocument {
  titre: string;
  categorie: DocumentCategorie;
  exerciceId?: string | null;
  partageMembres?: boolean;
}

/**
 * Dépôt d'un document (RF-ADM-050, RF-ADM-052) : déclaration (type, taille, SHA-256) par `POST /documents`
 * ou `POST /documents/{id}/versions`, envoi direct au stockage par l'URL présignée reçue, puis confirmation.
 */
export async function envoyerDocument(
  fichier: File,
  meta: MetaDocument,
  versionDe?: string,
): Promise<Document> {
  if (!(MIMES_DOCUMENT as readonly string[]).includes(fichier.type))
    throw new Error(t('documents.typeInvalide'));
  if (fichier.size > TAILLE_MAX_PIECE_JOINTE) throw new Error(t('pieceJointe.tropGros'));
  const contenu = await fichier.arrayBuffer();
  const fichierDeclare = {
    mime: fichier.type as DocumentCreationMime,
    tailleOctets: fichier.size,
    sha256: await empreinteSha256(contenu),
  };
  // Une nouvelle version garde la catégorie, l'exercice et le partage du document ; seul le titre peut changer.
  const { document, upload } = versionDe
    ? await postDocumentsIdVersions(versionDe, { titre: meta.titre, ...fichierDeclare })
    : await postDocuments({ ...meta, exerciceId: meta.exerciceId || null, ...fichierDeclare });
  if (!document?.id || !upload) throw new Error(t('pieceJointe.envoiEchoue'));
  const envoi = await fetch(upload.url, {
    method: upload.methode,
    headers: { ...(upload.entetes ?? {}) },
    body: contenu,
  });
  if (!envoi.ok) throw new Error(t('pieceJointe.envoiEchoue'));
  return postDocumentsIdConfirmer(document.id);
}
