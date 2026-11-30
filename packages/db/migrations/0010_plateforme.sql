-- =============================================================================
-- 0010 — Super-admin minimal (sprint 7, E9) : demandes publiques, idempotence plateforme, tickets sous RLS,
-- lectures inter-tenants de la plateforme par fonctions SECURITY DEFINER (l'application garde la RLS).
-- Expand uniquement : colonne nullable, nouvelle table, index, politiques et fonctions.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Demandes de création (E9-05) : anti-abus par IP et par téléphone, file de traitement.
-- -----------------------------------------------------------------------------
ALTER TABLE demandes_association ADD COLUMN ip inet;
CREATE INDEX demandes_association_liste_idx ON demandes_association (created_at DESC, id DESC);
CREATE INDEX demandes_association_tel_idx ON demandes_association (demandeur_tel, created_at DESC);
CREATE INDEX demandes_association_ip_idx ON demandes_association (ip, created_at DESC);

-- -----------------------------------------------------------------------------
-- Idempotence des POST plateforme (création de tenant, `Idempotency-Key`, docs/07 §5) : la table
-- `idempotence` est rattachée à un tenant, la plateforme n'en a pas.
-- -----------------------------------------------------------------------------
CREATE TABLE idempotence_plateforme (
  user_id            uuid NOT NULL REFERENCES users(id),
  cle                text NOT NULL,
  empreinte_requete  text NOT NULL,
  statut_http        smallint NOT NULL,
  reponse            jsonb NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, cle)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON idempotence_plateforme TO assoflow_app;

-- -----------------------------------------------------------------------------
-- Tickets de support (E9-08) : un tenant ne voit que ses tickets ; la plateforme voit tout.
-- Les notes internes (`interne`) ne sont visibles que de la plateforme.
-- -----------------------------------------------------------------------------
CREATE INDEX tickets_support_assoc_idx ON tickets_support (association_id, created_at DESC, id DESC);
CREATE INDEX tickets_support_liste_idx ON tickets_support (created_at DESC, id DESC);
CREATE INDEX messages_ticket_idx ON messages_ticket (ticket_id, created_at, id);

ALTER TABLE tickets_support ENABLE ROW LEVEL SECURITY;
ALTER TABLE tickets_support FORCE ROW LEVEL SECURITY;
CREATE POLICY tickets_acces ON tickets_support
  USING (association_id = app_association_id() OR app_role_plateforme() IN ('super_admin', 'support'))
  WITH CHECK (association_id = app_association_id() OR app_role_plateforme() IN ('super_admin', 'support'));

ALTER TABLE messages_ticket ENABLE ROW LEVEL SECURITY;
ALTER TABLE messages_ticket FORCE ROW LEVEL SECURITY;
CREATE POLICY messages_ticket_acces ON messages_ticket
  USING (EXISTS (SELECT 1 FROM tickets_support t WHERE t.id = ticket_id)
         AND (NOT interne OR app_role_plateforme() IN ('super_admin', 'support')))
  WITH CHECK (EXISTS (SELECT 1 FROM tickets_support t WHERE t.id = ticket_id)
              AND (NOT interne OR app_role_plateforme() IN ('super_admin', 'support')));

-- -----------------------------------------------------------------------------
-- Lectures inter-tenants de la plateforme (RF-SUP-001, 003, 010, 031, 033). Chaque fonction vérifie le rôle
-- plateforme posé par l'API (`app.role_plateforme`) ; aucune n'écrit.
-- -----------------------------------------------------------------------------

-- Indicateurs par association (liste P2, fiche P3) : réservé au super-admin (`pf.associations.gerer`).
CREATE OR REPLACE FUNCTION plateforme_resume_associations(p_ids uuid[])
RETURNS TABLE (association_id uuid, membres_actifs bigint, utilisateurs bigint,
               derniere_activite timestamptz, sms_mois bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF app_role_plateforme() <> 'super_admin' THEN
    RAISE EXCEPTION 'réservé au super-administrateur' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT a.id,
         (SELECT count(*) FROM membres m
           WHERE m.association_id = a.id AND m.etat = 'actif' AND m.deleted_at IS NULL),
         (SELECT count(*) FROM acces_association x WHERE x.association_id = a.id AND x.statut = 'actif'),
         (SELECT max(l.created_at) FROM audit_log l WHERE l.association_id = a.id),
         coalesce((SELECT c.unites::bigint FROM consommation_sms c
                    WHERE c.association_id = a.id
                      AND c.mois = date_trunc('month', now() AT TIME ZONE 'UTC')::date), 0)
    FROM associations a
   WHERE a.id = ANY(p_ids);
END $$;

-- Statistiques globales complètes (P1) : super-admin et support (`pf.statistiques.lire`).
CREATE OR REPLACE FUNCTION plateforme_statistiques_globales()
RETURNS TABLE (associations_actives bigint, membres_actifs bigint, paiements_30j bigint, montant_30j bigint,
               sms_mois bigint, appareils_actifs_7j bigint, rejets_sync_7j bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF app_role_plateforme() NOT IN ('super_admin', 'support') THEN
    RAISE EXCEPTION 'réservé à la plateforme' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT (SELECT count(*) FROM associations WHERE statut = 'active'),
         (SELECT count(*) FROM membres WHERE etat = 'actif' AND deleted_at IS NULL),
         (SELECT count(*) FROM paiements WHERE type = 'paiement' AND recu_serveur_at > now() - interval '30 days'),
         (SELECT coalesce(sum(montant), 0)::bigint FROM paiements
           WHERE type = 'paiement' AND recu_serveur_at > now() - interval '30 days'),
         (SELECT coalesce(sum(unites), 0)::bigint FROM consommation_sms
           WHERE mois = date_trunc('month', now() AT TIME ZONE 'UTC')::date),
         (SELECT count(*) FROM appareils
           WHERE revoque_at IS NULL AND derniere_sync > now() - interval '7 days'),
         (SELECT count(*) FROM rejets_sync WHERE created_at > now() - interval '7 days');
END $$;

-- Consommation SMS du mois par association (P8) et taux de remise : super-admin et support.
CREATE OR REPLACE FUNCTION plateforme_sms()
RETURNS TABLE (association_id uuid, nom text, quota integer, unites bigint, remises bigint, envoyees bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF app_role_plateforme() NOT IN ('super_admin', 'support') THEN
    RAISE EXCEPTION 'réservé à la plateforme' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT a.id, a.nom, a.quota_sms_mensuel,
         coalesce(c.unites, 0)::bigint,
         (SELECT count(*) FROM notifications n
           WHERE n.association_id = a.id AND n.canal = 'sms' AND n.statut = 'remise'
             AND n.envoyee_at >= date_trunc('month', now() AT TIME ZONE 'UTC')),
         (SELECT count(*) FROM notifications n
           WHERE n.association_id = a.id AND n.canal = 'sms' AND n.statut IN ('envoyee', 'remise', 'echec')
             AND n.envoyee_at >= date_trunc('month', now() AT TIME ZONE 'UTC'))
    FROM associations a
    LEFT JOIN consommation_sms c
      ON c.association_id = a.id AND c.mois = date_trunc('month', now() AT TIME ZONE 'UTC')::date
   WHERE a.statut <> 'archivee'
   ORDER BY coalesce(c.unites, 0) DESC, a.nom;
END $$;

-- Appareils de tous les tenants (P7), pagination par (created_at, id) décroissants : super-admin et support.
CREATE OR REPLACE FUNCTION plateforme_appareils(
  p_association uuid, p_avec_rejets boolean, p_inactifs_jours integer,
  p_apres_ts timestamptz, p_apres_id uuid, p_limite integer)
RETURNS TABLE (id uuid, association_id uuid, association_nom text, nom text, plateforme text, version_app text,
               prefixe_recu text, user_id uuid, user_nom text, derniere_sync timestamptz,
               elements_en_attente integer, rejets_non_acquittes bigint, revoque_at timestamptz,
               purge_demandee boolean, created_at timestamptz, curseur_ts text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF app_role_plateforme() NOT IN ('super_admin', 'support') THEN
    RAISE EXCEPTION 'réservé à la plateforme' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT x.* FROM (
    SELECT ap.id, ap.association_id, s.nom AS association_nom, ap.nom, ap.plateforme, ap.version_app,
           ap.prefixe_recu, u.id AS user_id, u.prenoms || ' ' || u.nom AS user_nom, ap.derniere_sync,
           ap.elements_en_attente,
           (SELECT count(*) FROM rejets_sync r
             WHERE r.appareil_id = ap.id AND r.acquitte_at IS NULL) AS rejets_non_acquittes,
           ap.revoque_at, ap.purge_demandee, ap.created_at, ap.created_at::text AS curseur_ts
      FROM appareils ap
      JOIN associations s ON s.id = ap.association_id
      JOIN users u ON u.id = ap.user_id
     WHERE (p_association IS NULL OR ap.association_id = p_association)
       AND (p_inactifs_jours IS NULL
            OR ap.derniere_sync IS NULL
            OR ap.derniere_sync < now() - make_interval(days => p_inactifs_jours))
       AND (p_apres_ts IS NULL OR (ap.created_at, ap.id) < (p_apres_ts, p_apres_id))
  ) x
   WHERE (p_avec_rejets IS NOT TRUE OR x.rejets_non_acquittes > 0)
   ORDER BY x.created_at DESC, x.id DESC
   LIMIT p_limite;
END $$;

-- Accès actifs d'utilisateurs, tous tenants (P6) : réservé au super-admin (`pf.utilisateurs.gerer`).
CREATE OR REPLACE FUNCTION plateforme_acces_utilisateurs(p_users uuid[])
RETURNS TABLE (user_id uuid, association_id uuid, association_nom text, role_code text, role_libelle text,
               permissions text[])
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF app_role_plateforme() <> 'super_admin' THEN
    RAISE EXCEPTION 'réservé au super-administrateur' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT a.user_id, a.association_id, s.nom, r.code, r.libelle, r.permissions
    FROM acces_association a
    JOIN associations s ON s.id = a.association_id
    JOIN roles r ON r.id = a.role_id
   WHERE a.user_id = ANY(p_users) AND a.statut = 'actif'
   ORDER BY s.nom;
END $$;

REVOKE ALL ON FUNCTION plateforme_resume_associations(uuid[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION plateforme_statistiques_globales() FROM PUBLIC;
REVOKE ALL ON FUNCTION plateforme_sms() FROM PUBLIC;
REVOKE ALL ON FUNCTION plateforme_appareils(uuid, boolean, integer, timestamptz, uuid, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION plateforme_acces_utilisateurs(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION plateforme_resume_associations(uuid[]) TO assoflow_app;
GRANT EXECUTE ON FUNCTION plateforme_statistiques_globales() TO assoflow_app;
GRANT EXECUTE ON FUNCTION plateforme_sms() TO assoflow_app;
GRANT EXECUTE ON FUNCTION plateforme_appareils(uuid, boolean, integer, timestamptz, uuid, integer) TO assoflow_app;
GRANT EXECUTE ON FUNCTION plateforme_acces_utilisateurs(uuid[]) TO assoflow_app;
