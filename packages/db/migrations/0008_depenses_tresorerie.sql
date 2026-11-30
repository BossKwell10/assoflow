-- =============================================================================
-- 0008 — Dépenses, validation, trésorerie, délégations (sprint 6)
-- Expand : colonne, table, index ; la contrainte du type d'entité des pièces jointes est élargie.
-- =============================================================================

-- Idempotence des dépenses créées avec l'id du client (docs/07 §5, push mobile docs/05 §5.2).
ALTER TABLE depenses ADD COLUMN empreinte_creation text;
CREATE INDEX depenses_liste_idx ON depenses (association_id, date_depense DESC, id DESC);
CREATE INDEX validations_depense_idx ON validations_depense (depense_id);

-- Ajustements de trésorerie (RG-TRE-004) : une ligne par ajustement, motif et pièce obligatoires ; le
-- mouvement correspondant porte `origine_type = 'ajustement'` et `origine_id = ajustements.id`.
CREATE TABLE ajustements (
  id               uuid PRIMARY KEY,
  association_id   uuid NOT NULL REFERENCES associations(id),
  compte_id        uuid NOT NULL REFERENCES comptes_tresorerie(id),
  sens             text NOT NULL CHECK (sens IN ('entree', 'sortie')),
  montant          bigint NOT NULL CHECK (montant > 0),
  date_operation   date NOT NULL,
  motif            text NOT NULL,
  piece_jointe_id  uuid NOT NULL REFERENCES pieces_jointes(id),
  saisi_par        uuid NOT NULL REFERENCES users(id),
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER ajustements_append_only BEFORE UPDATE OR DELETE ON ajustements
  FOR EACH ROW EXECUTE FUNCTION trg_append_only();
ALTER TABLE ajustements ENABLE ROW LEVEL SECURITY;
ALTER TABLE ajustements FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ajustements USING (association_id = app_association_id())
  WITH CHECK (association_id = app_association_id());
GRANT SELECT, INSERT ON ajustements TO assoflow_app;

-- La pièce justificative d'un ajustement est déclarée avant l'ajustement (entité `ajustement`).
ALTER TABLE pieces_jointes DROP CONSTRAINT IF EXISTS pieces_jointes_entite_type_check;
ALTER TABLE pieces_jointes ADD CONSTRAINT pieces_jointes_entite_type_check
  CHECK (entite_type IN ('depense', 'projet', 'paiement', 'membre', 'ajustement'));

-- Journal des mouvements (RF-046) et transferts.
CREATE INDEX mouvements_journal_idx ON mouvements (association_id, date_operation DESC, id DESC);
CREATE INDEX transferts_liste_idx ON transferts (association_id, created_at DESC);

-- Délégations (RF-ADM-032) : liste et délégations actives d'un délégataire.
CREATE INDEX delegations_liste_idx ON delegations (association_id, debut DESC);
CREATE INDEX delegations_actives_idx ON delegations (association_id, delegataire_id, permission)
  WHERE annulee_at IS NULL;
