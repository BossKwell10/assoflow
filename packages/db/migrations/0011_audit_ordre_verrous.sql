-- =============================================================================
-- 0011 — Audit : ordre des verrous avec le compteur de synchronisation (sprint 7)
-- =============================================================================
-- Interblocage observé : une transaction qui trace dans l'audit (verrou consultatif de la chaîne du tenant) puis
-- écrit une table synchronisée (verrou de la ligne `associations` par app_next_sync_version) croisait une
-- transaction du même tenant qui faisait l'inverse → `deadlock detected` (erreur 500), par exemple l'ouverture de
-- l'accès app d'un membre pendant un paiement. Le trigger prend désormais la ligne `associations` du tenant AVANT
-- le verrou de chaîne : l'ordre « ligne associations → chaîne d'audit » est le même partout. Les deux étaient
-- déjà sérialisés par tenant ; aucune concurrence supplémentaire n'est introduite.
CREATE OR REPLACE FUNCTION trg_audit_chainage() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE prev text;
BEGIN
  IF NEW.association_id IS NOT NULL THEN
    PERFORM 1 FROM associations WHERE id = NEW.association_id FOR NO KEY UPDATE;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(coalesce(NEW.association_id::text, 'plateforme'), 42));
  NEW.id := nextval(pg_get_serial_sequence('public.audit_log', 'id'));
  SELECT a.hash INTO prev FROM audit_log a
   WHERE a.association_id IS NOT DISTINCT FROM NEW.association_id
   ORDER BY a.id DESC LIMIT 1;
  NEW.hash_precedent := coalesce(prev, repeat('0', 64));
  NEW.hash := encode(digest(
      NEW.hash_precedent || '|' || coalesce(NEW.association_id::text,'') || '|' ||
      coalesce(NEW.acteur_id::text,'') || '|' || NEW.action || '|' || NEW.entite_type || '|' ||
      coalesce(NEW.entite_id,'') || '|' || coalesce(NEW.avant::text,'') || '|' ||
      coalesce(NEW.apres::text,'') || '|' || NEW.created_at::text, 'sha256'), 'hex');
  RETURN NEW;
END $$;
