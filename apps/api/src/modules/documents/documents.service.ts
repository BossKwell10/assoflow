import { Inject, Injectable } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { AuthRequete } from '../../common/auth/auth-requete.js';
import { introuvable, invalide, referenceInvalide } from '../../common/base-de-donnees.js';
import { ErreurMetier } from '../../common/erreur-metier.js';
import { decoderCurseurTri, encoderCurseurTri } from '../../common/pagination.js';
import { DatabaseService, type Tx } from '../../infra/database.js';
import {
  DUREE_URL_ECRITURE_S,
  DUREE_URL_LECTURE_S,
  STOCKAGE_OBJETS,
  type StockageObjets,
} from '../../infra/stockage/stockage-objets.js';
import { AuditService } from '../audit/audit.service.js';
import { detecterTypePiece } from '../sync/pieces-jointes.service.js';

export const CATEGORIES_DOCUMENT = [
  'statuts',
  'reglement_interieur',
  'pv',
  'rapport',
  'justificatif',
  'autre',
] as const;

/**
 * Types acceptés (vérifiés sur les octets de signature à la confirmation). Les documents Office ne sont pas
 * acceptés au MVP : le stockage local de développement (`PUT /v1/fichiers`) n'accepte que les types des pièces jointes.
 */
export const TYPES_DOCUMENT = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'] as const;
/** Taille maximale d'un fichier envoyé par URL présignée (docs/04 §8). */
export const TAILLE_MAX_DOCUMENT = 10 * 1024 * 1024;

const fichier = {
  mime: z.enum(TYPES_DOCUMENT),
  tailleOctets: z.number().int().min(1).max(TAILLE_MAX_DOCUMENT),
  sha256: z.string().regex(/^[0-9a-fA-F]{64}$/, 'Empreinte SHA-256 hexadécimale attendue'),
};

export const documentCreationSchema = z.object({
  categorie: z.enum(CATEGORIES_DOCUMENT),
  titre: z.string().trim().min(1).max(200),
  exerciceId: z.uuid().nullish(),
  partageMembres: z.boolean().optional(),
  ...fichier,
});
export type DocumentCreation = z.infer<typeof documentCreationSchema>;

/** Nouvelle version : catégorie, exercice et partage sont ceux du document ; le titre peut changer. */
export const documentVersionSchema = z.object({
  titre: z.string().trim().min(1).max(200).optional(),
  ...fichier,
});
export type DocumentVersion = z.infer<typeof documentVersionSchema>;

export const documentMajSchema = z
  .object({
    titre: z.string().trim().min(1).max(200).optional(),
    partageMembres: z.boolean().optional(),
  })
  .refine((p) => p.titre !== undefined || p.partageMembres !== undefined, {
    message: 'Indiquez titre ou partageMembres',
  });
export type DocumentMaj = z.infer<typeof documentMajSchema>;

export const filtresDocumentsSchema = z.object({
  categorie: z.enum(CATEGORIES_DOCUMENT).optional(),
  exerciceId: z.uuid().optional(),
  toutesVersions: z.enum(['true', 'false']).optional(),
});

interface LigneDocument {
  id: string;
  categorie: string;
  titre: string;
  exercice_id: string | null;
  version: number;
  document_parent_id: string | null;
  cle_stockage: string;
  mime: string;
  taille_octets: string;
  sha256: string;
  partage_membres: boolean;
  statut_upload: 'en_attente' | 'recu' | 'rejete';
  depose_par: string;
  created_at: Date;
  created_at_texte: string;
}

const COLONNES = `d.id, d.categorie, d.titre, d.exercice_id, d.version, d.document_parent_id, d.cle_stockage, d.mime,
  d.taille_octets, d.sha256, d.partage_membres, d.statut_upload, d.depose_par, d.created_at,
  d.created_at::text AS created_at_texte`;

function versDto(l: LigneDocument) {
  return {
    id: l.id,
    categorie: l.categorie,
    titre: l.titre,
    exerciceId: l.exercice_id,
    version: l.version,
    documentParentId: l.document_parent_id,
    mime: l.mime,
    tailleOctets: Number(l.taille_octets),
    sha256: l.sha256,
    partageMembres: l.partage_membres,
    statutUpload: l.statut_upload,
    createdAt: l.created_at.toISOString(),
  };
}

/**
 * Documents de l'association (E8-05, RF-ADM-050 à 053, A23) : déclaration des métadonnées, envoi direct au stockage
 * par URL présignée (`PUT`, 10 min), confirmation par le serveur (taille, SHA-256, type réel), versions successives
 * (`document_parent_id` = première version), renommage et partage aux membres, téléchargement par URL de 5 min.
 */
@Injectable()
export class DocumentsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    @Inject(STOCKAGE_OBJETS) private readonly stockage: StockageObjets,
  ) {}

  private async ligne(tx: Tx, id: string, verrouiller = false): Promise<LigneDocument> {
    const r = await tx.query<LigneDocument>(
      `SELECT ${COLONNES} FROM documents d WHERE d.id = $1 AND d.deleted_at IS NULL ${verrouiller ? 'FOR UPDATE' : ''}`,
      [id],
    );
    if (!r.rows[0]) throw introuvable('Document introuvable');
    return r.rows[0];
  }

  /** Sans `document.gerer`, seuls les documents reçus sont visibles. */
  private visible(auth: AuthRequete, l: LigneDocument): LigneDocument {
    if (l.statut_upload !== 'recu' && !auth.permissions.includes('document.gerer')) {
      throw introuvable('Document introuvable');
    }
    return l;
  }

  private async urlEnvoi(l: { cle_stockage: string; mime: string }) {
    const { url, entetes } = await this.stockage.urlEcriture(l.cle_stockage, l.mime);
    return {
      url,
      methode: 'PUT' as const,
      entetes,
      expireAt: new Date(Date.now() + DUREE_URL_ECRITURE_S * 1000).toISOString(),
    };
  }

  lister(auth: AuthRequete, f: z.infer<typeof filtresDocumentsSchema>, limite: number, curseur?: string) {
    const position = decoderCurseurTri(curseur, 'documents');
    const gerer = auth.permissions.includes('document.gerer');
    return this.db.tx(async (tx) => {
      const params: unknown[] = [];
      const p = (v: unknown) => {
        params.push(v);
        return `$${params.length}`;
      };
      const base = ['d.deleted_at IS NULL'];
      if (!gerer) base.push(`d.statut_upload = 'recu'`);
      if (f.categorie) base.push(`d.categorie = ${p(f.categorie)}`);
      if (f.exerciceId) base.push(`d.exercice_id = ${p(f.exerciceId)}::uuid`);
      // Par défaut, une ligne par document : la dernière version reçue, sinon la dernière déclarée.
      const source =
        f.toutesVersions === 'true'
          ? `SELECT ${COLONNES} FROM documents d WHERE ${base.join(' AND ')}`
          : `SELECT DISTINCT ON (coalesce(d.document_parent_id, d.id)) ${COLONNES}
               FROM documents d WHERE ${base.join(' AND ')}
              ORDER BY coalesce(d.document_parent_id, d.id), (d.statut_upload = 'recu') DESC, d.version DESC`;
      const apres = position
        ? `WHERE (x.created_at, x.id) < (${p(position.valeur)}::timestamptz, ${p(position.id)}::uuid)`
        : '';
      const r = await tx.query<LigneDocument>(
        `SELECT * FROM (${source}) x ${apres} ORDER BY x.created_at DESC, x.id DESC LIMIT ${p(limite + 1)}`,
        params,
      );
      const lignes = r.rows.slice(0, limite);
      const derniere = r.rows.length > limite ? lignes[lignes.length - 1]! : null;
      return {
        donnees: lignes.map(versDto),
        page: {
          curseurSuivant: derniere
            ? encoderCurseurTri({ tri: 'documents', valeur: derniere.created_at_texte, id: derniere.id })
            : null,
          total: null,
        },
      };
    });
  }

  async declarer(auth: AuthRequete, p: DocumentCreation) {
    const id = randomUUID();
    const l = await this.db.tx(async (tx) => {
      if (p.exerciceId) {
        const e = await tx.query(`SELECT 1 FROM exercices WHERE id = $1`, [p.exerciceId]);
        if (!e.rows[0]) throw referenceInvalide('exerciceId', 'Exercice introuvable');
      }
      await tx.query(
        `INSERT INTO documents (id, association_id, categorie, titre, exercice_id, cle_stockage, mime, taille_octets,
                                sha256, partage_membres, depose_par)
         VALUES ($1, app_association_id(), $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          id,
          p.categorie,
          p.titre,
          p.exerciceId ?? null,
          `documents/${auth.associationId}/${id}`,
          p.mime,
          p.tailleOctets,
          p.sha256.toLowerCase(),
          p.partageMembres ?? false,
          auth.userId,
        ],
      );
      await this.audit.tracer(tx, {
        associationId: auth.associationId!,
        action: 'document.declare',
        entiteType: 'document',
        entiteId: id,
        apres: {
          categorie: p.categorie,
          titre: p.titre,
          exerciceId: p.exerciceId ?? null,
          mime: p.mime,
          tailleOctets: p.tailleOctets,
          partageMembres: p.partageMembres ?? false,
        },
      });
      return this.ligne(tx, id);
    });
    return { document: versDto(l), upload: await this.urlEnvoi(l) };
  }

  /** RF-ADM-052 : nouvelle version rattachée à la première version du document. */
  async nouvelleVersion(auth: AuthRequete, id: string, p: DocumentVersion) {
    const nouvelId = randomUUID();
    const l = await this.db.tx(async (tx) => {
      const courant = await this.ligne(tx, id);
      const racineId = courant.document_parent_id ?? courant.id;
      const racine = await this.ligne(tx, racineId, true); // sérialise les versions d'un même document
      const derniere = await tx.query<{ version: number; titre: string }>(
        `SELECT version, titre FROM documents
          WHERE (id = $1 OR document_parent_id = $1) AND deleted_at IS NULL
          ORDER BY version DESC LIMIT 1`,
        [racineId],
      );
      const version = (derniere.rows[0]?.version ?? racine.version) + 1;
      const titre = p.titre ?? derniere.rows[0]?.titre ?? racine.titre;
      await tx.query(
        `INSERT INTO documents (id, association_id, categorie, titre, exercice_id, version, document_parent_id,
                                cle_stockage, mime, taille_octets, sha256, partage_membres, depose_par)
         VALUES ($1, app_association_id(), $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [
          nouvelId,
          racine.categorie,
          titre,
          racine.exercice_id,
          version,
          racineId,
          `documents/${auth.associationId}/${nouvelId}`,
          p.mime,
          p.tailleOctets,
          p.sha256.toLowerCase(),
          racine.partage_membres,
          auth.userId,
        ],
      );
      await this.audit.tracer(tx, {
        associationId: auth.associationId!,
        action: 'document.version_ajoutee',
        entiteType: 'document',
        entiteId: nouvelId,
        apres: { documentParentId: racineId, version, titre, mime: p.mime, tailleOctets: p.tailleOctets },
      });
      return this.ligne(tx, nouvelId);
    });
    return { document: versDto(l), upload: await this.urlEnvoi(l) };
  }

  /** Nouvelle URL d'envoi (l'URL de la déclaration expire après 10 min). */
  async urlUpload(id: string) {
    const l = await this.db.tx((tx) => this.ligne(tx, id));
    if (l.statut_upload !== 'en_attente') {
      throw new ErreurMetier(
        'ETAT_INCOMPATIBLE',
        'Fichier déjà reçu ou rejeté : déclarez une nouvelle version',
      );
    }
    return this.urlEnvoi(l);
  }

  /**
   * Vérifie le fichier envoyé : absent → 422 (le document reste en attente) ; taille, empreinte ou type différents →
   * document `rejete`, objet supprimé, 422.
   */
  async confirmer(auth: AuthRequete, id: string) {
    const l = await this.db.tx((tx) => this.ligne(tx, id));
    if (l.statut_upload === 'recu') return versDto(l);
    if (l.statut_upload === 'rejete') {
      throw new ErreurMetier('ETAT_INCOMPATIBLE', 'Document rejeté : déclarez une nouvelle version');
    }
    const contenu = await this.stockage.contenu(l.cle_stockage);
    if (!contenu)
      throw invalide('fichier', 'FICHIER_ABSENT', 'Aucun fichier reçu : renvoyez-le puis confirmez');
    const sha = createHash('sha256').update(contenu).digest('hex');
    const type = detecterTypePiece(contenu);
    const defaut =
      contenu.length !== Number(l.taille_octets)
        ? {
            code: 'TAILLE_DIFFERENTE',
            message: `Taille reçue ${contenu.length} ≠ ${l.taille_octets} octets déclarés`,
          }
        : sha !== l.sha256
          ? { code: 'EMPREINTE_DIFFERENTE', message: 'Empreinte SHA-256 différente de celle déclarée' }
          : type !== l.mime
            ? { code: 'TYPE_FICHIER_INVALIDE', message: `Type réel ${type ?? 'inconnu'} ≠ ${l.mime}` }
            : null;
    const dto = await this.db.tx(async (tx) => {
      const maj = await tx.query(
        `UPDATE documents SET statut_upload = $2, updated_at = now() WHERE id = $1 AND statut_upload = 'en_attente'`,
        [id, defaut ? 'rejete' : 'recu'],
      );
      if (maj.rowCount === 0) return versDto(await this.ligne(tx, id)); // confirmé en parallèle
      await this.audit.tracer(tx, {
        associationId: auth.associationId!,
        action: defaut ? 'document.rejete' : 'document.recu',
        entiteType: 'document',
        entiteId: id,
        apres: defaut ? { code: defaut.code } : { tailleOctets: contenu.length, version: l.version },
      });
      return versDto(await this.ligne(tx, id));
    });
    if (defaut) {
      await this.stockage.supprimer(l.cle_stockage).catch(() => undefined);
      throw invalide('fichier', defaut.code, defaut.message);
    }
    return dto;
  }

  /** RF-ADM-053 : renommer ou partager ; s'applique à toutes les versions du document. */
  modifier(auth: AuthRequete, id: string, p: DocumentMaj) {
    return this.db.tx(async (tx) => {
      const l = await this.ligne(tx, id, true);
      const racineId = l.document_parent_id ?? l.id;
      const avant: Record<string, unknown> = {};
      const apres: Record<string, unknown> = {};
      if (p.titre !== undefined && p.titre !== l.titre) {
        avant.titre = l.titre;
        apres.titre = p.titre;
      }
      if (p.partageMembres !== undefined && p.partageMembres !== l.partage_membres) {
        avant.partageMembres = l.partage_membres;
        apres.partageMembres = p.partageMembres;
      }
      if (Object.keys(apres).length > 0) {
        await tx.query(
          `UPDATE documents SET titre = coalesce($2, titre), partage_membres = coalesce($3, partage_membres),
                  updated_at = now()
            WHERE (id = $1 OR document_parent_id = $1) AND deleted_at IS NULL`,
          [racineId, apres.titre ?? null, apres.partageMembres ?? null],
        );
        await this.audit.tracer(tx, {
          associationId: auth.associationId!,
          action: 'document.modifie',
          entiteType: 'document',
          entiteId: racineId,
          avant,
          apres,
        });
      }
      return versDto(await this.ligne(tx, id));
    });
  }

  async urlTelechargement(auth: AuthRequete, id: string) {
    const l = this.visible(auth, await this.db.tx((tx) => this.ligne(tx, id)));
    if (l.statut_upload !== 'recu') throw new ErreurMetier('ETAT_INCOMPATIBLE', 'Fichier pas encore reçu');
    return {
      url: await this.stockage.urlLecture(l.cle_stockage),
      methode: 'GET' as const,
      entetes: {},
      expireAt: new Date(Date.now() + DUREE_URL_LECTURE_S * 1000).toISOString(),
    };
  }
}
