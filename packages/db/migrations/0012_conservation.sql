-- =============================================================================
-- 0012 — Conservation des données et vérification de la chaîne d'audit (sprint 8, E10-04, E10-05)
-- Expand uniquement : colonnes nullables, index, trigger, fonctions. Aucune donnée financière ni d'audit modifiée.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Membres désactivés depuis plus de 5 ans → anonymisation (docs/03 §10, RG-MBR-009)
-- -----------------------------------------------------------------------------
-- Date de la dernière désactivation, tenue par trigger quel que soit le chemin (console, synchronisation, import) :
-- posée quand l'état devient `desactive`, effacée quand il le quitte.
ALTER TABLE membres ADD COLUMN desactive_at timestamptz;

CREATE OR REPLACE FUNCTION trg_membres_desactive_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.desactive_at := CASE WHEN NEW.etat = 'desactive' THEN coalesce(NEW.desactive_at, now()) END;
  ELSIF NEW.etat IS DISTINCT FROM OLD.etat THEN
    NEW.desactive_at := CASE WHEN NEW.etat = 'desactive' THEN now() END;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER membres_desactive_at BEFORE INSERT OR UPDATE OF etat ON membres
  FOR EACH ROW EXECUTE FUNCTION trg_membres_desactive_at();

-- Reprise de l'existant : dernière trace `membre.desactive` (ou `membre.anonymise`) de l'audit, sinon la dernière
-- modification de la fiche. Sans incrément de version de synchronisation (colonne non synchronisée).
ALTER TABLE membres DISABLE TRIGGER membres_sync_upd;
UPDATE membres m
   SET desactive_at = coalesce(
         (SELECT max(a.created_at) FROM audit_log a
           WHERE a.association_id = m.association_id AND a.entite_type = 'membre' AND a.entite_id = m.id::text
             AND a.action IN ('membre.desactive', 'membre.anonymise')),
         m.updated_at)
 WHERE m.etat = 'desactive';
ALTER TABLE membres ENABLE TRIGGER membres_sync_upd;

CREATE INDEX membres_desactives_idx ON membres (association_id, desactive_at)
  WHERE etat = 'desactive' AND anonymise_at IS NULL;

-- -----------------------------------------------------------------------------
-- Notifications envoyées depuis plus de 13 mois : contenu effacé, compteurs conservés
-- -----------------------------------------------------------------------------
ALTER TABLE notifications ADD COLUMN contenu_efface_at timestamptz;
CREATE INDEX notifications_purge_idx ON notifications (association_id, created_at)
  WHERE contenu_efface_at IS NULL AND statut <> 'en_attente';

-- Index des purges hors tenant.
CREATE INDEX otp_codes_purge_idx ON otp_codes (created_at);
CREATE INDEX sessions_purge_idx ON sessions ((coalesce(revoque_at, expire_at)));
CREATE INDEX idempotence_purge_idx ON idempotence (association_id, created_at);
CREATE INDEX idempotence_plateforme_purge_idx ON idempotence_plateforme (created_at);
CREATE INDEX demandes_association_rejetees_idx ON demandes_association (traite_at) WHERE statut = 'rejetee';

-- -----------------------------------------------------------------------------
-- Chaîne d'audit : représentation textuelle déterministe
-- -----------------------------------------------------------------------------
-- Le hash inclut `created_at::text`, dont le rendu dépend du fuseau et du style de date de la session. Le trigger
-- et la vérification sont figés sur UTC / ISO (valeurs par défaut du serveur, donc de toutes les lignes existantes) :
-- un client qui changerait son fuseau ne produit plus de chaîne invérifiable ailleurs.
ALTER FUNCTION trg_audit_chainage() SET timezone = 'UTC';
ALTER FUNCTION trg_audit_chainage() SET datestyle = 'ISO, MDY';

-- Vérification d'une chaîne (job `audit.verifier_chaine`, script de test de restauration, docs/06 §3) :
-- `p_association` NULL = chaîne plateforme. Renvoie le nombre de lignes, l'id de la première ligne en rupture
-- (hash_precedent différent du hash de la ligne précédente, ou hash recalculé différent) et le motif ; NULL si intacte.
-- Appel par l'application : super-admin (`app.role_plateforme`) ou tenant courant ; le propriétaire (scripts
-- d'exploitation) n'a pas de contexte à poser.
CREATE OR REPLACE FUNCTION app_verifier_chaine_audit(p_association uuid)
RETURNS TABLE (lignes bigint, premiere_rupture bigint, motif text)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public SET timezone = 'UTC' SET datestyle = 'ISO, MDY' AS $$
BEGIN
  IF session_user::text = 'assoflow_app' AND app_role_plateforme() <> 'super_admin'
     AND (p_association IS NULL OR p_association IS DISTINCT FROM app_association_id()) THEN
    RAISE EXCEPTION 'vérification de chaîne non autorisée' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  WITH chaine AS (
    SELECT a.id, a.hash, a.hash_precedent,
           coalesce(lag(a.hash) OVER (ORDER BY a.id), repeat('0', 64)) AS precedent_attendu,
           encode(digest(
             a.hash_precedent || '|' || coalesce(a.association_id::text,'') || '|' ||
             coalesce(a.acteur_id::text,'') || '|' || a.action || '|' || a.entite_type || '|' ||
             coalesce(a.entite_id,'') || '|' || coalesce(a.avant::text,'') || '|' ||
             coalesce(a.apres::text,'') || '|' || a.created_at::text, 'sha256'), 'hex') AS recalcule
      FROM audit_log a
     WHERE (p_association IS NULL AND a.association_id IS NULL) OR a.association_id = p_association
  ), ruptures AS (
    SELECT c.id, CASE WHEN c.hash_precedent <> c.precedent_attendu THEN 'hash_precedent' ELSE 'hash' END AS m
      FROM chaine c
     WHERE c.hash_precedent <> c.precedent_attendu OR c.hash <> c.recalcule
     ORDER BY c.id LIMIT 1
  )
  SELECT (SELECT count(*) FROM chaine), (SELECT r.id FROM ruptures r), (SELECT r.m FROM ruptures r);
END $$;
REVOKE ALL ON FUNCTION app_verifier_chaine_audit(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_verifier_chaine_audit(uuid) TO assoflow_app;

-- Toutes les chaînes (plateforme puis chaque association, y compris suspendues et archivées), pour les scripts
-- d'exploitation : `SELECT * FROM app_verifier_chaines_audit() WHERE premiere_rupture IS NOT NULL`.
CREATE OR REPLACE FUNCTION app_verifier_chaines_audit()
RETURNS TABLE (association_id uuid, lignes bigint, premiere_rupture bigint, motif text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF session_user::text = 'assoflow_app' AND app_role_plateforme() <> 'super_admin' THEN
    RAISE EXCEPTION 'vérification de chaîne non autorisée' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT NULL::uuid, v.lignes, v.premiere_rupture, v.motif FROM app_verifier_chaine_audit(NULL) v
  UNION ALL
  SELECT s.id, v.lignes, v.premiere_rupture, v.motif
    FROM (SELECT id FROM associations ORDER BY id) s, LATERAL app_verifier_chaine_audit(s.id) v;
END $$;
REVOKE ALL ON FUNCTION app_verifier_chaines_audit() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_verifier_chaines_audit() TO assoflow_app;
