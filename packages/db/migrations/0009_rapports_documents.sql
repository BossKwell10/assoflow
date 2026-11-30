-- =============================================================================
-- 0009 — Rapports, audit côté association, documents (sprint 7)
-- Expand uniquement : colonnes avec valeur par défaut, index.
-- =============================================================================

-- Documents (E8-05, RF-ADM-050 à 053) : fichier envoyé par URL présignée puis confirmé par le serveur, comme les
-- pièces jointes (docs/05 §7). Les lignes antérieures (seeds) sont réputées reçues.
ALTER TABLE documents ADD COLUMN statut_upload text NOT NULL DEFAULT 'recu'
  CHECK (statut_upload IN ('en_attente', 'recu', 'rejete'));
ALTER TABLE documents ALTER COLUMN statut_upload SET DEFAULT 'en_attente';
CREATE INDEX documents_liste_idx ON documents (association_id, categorie, created_at DESC, id DESC)
  WHERE deleted_at IS NULL;
CREATE INDEX documents_famille_idx ON documents (association_id, coalesce(document_parent_id, id), version DESC)
  WHERE deleted_at IS NULL;

-- Journal d'audit du tenant (A26) : pagination par identifiant décroissant (ordre de chaînage, 0006).
CREATE INDEX audit_assoc_id_idx ON audit_log (association_id, id DESC);

-- Purge des fichiers d'export après 7 jours (docs/03 §10, docs/06 §7).
CREATE INDEX taches_purge_idx ON taches (association_id, termine_at) WHERE statut = 'terminee';
