# Runbook — Incident de production

## 1. Déclencheurs

- Alerte de supervision (Prometheus/Alertmanager, GlitchTip) : taux d'erreur 5xx, `/health/ready` en échec,
  retard de réplication, âge de la dernière sauvegarde, taux d'échec de synchronisation, remise SMS < 90 %,
  `rls_violation_total` > 0 (docs/01 §8).
- Signalement d'une association (ticket, appel au support), d'un agent support ou d'un développeur.
- Suspicion de fuite ou d'accès non autorisé à des données personnelles.

## 2. Prérequis

- Astreinte joignable (nom et numéro : **à compléter par l'équipe**), canal de crise (groupe dédié), modèle de ticket.
- Accès : console plateforme (super-admin + TOTP), SSH bastion vers les VPS, Grafana/Loki, GlitchTip.
- Contacts : hébergeur VPS, fournisseurs SMS, responsable du traitement des données (association / éditeur),
  contact ARTCI pour les violations de données (**à compléter**, voir `docs/artci/`).

## 3. Triage (15 premières minutes)

1. **Ouvrir le ticket d'incident** : heure de détection, symptôme, déclencheur, premier intervenant.
2. **Qualifier la gravité** :

   | Niveau | Exemples | Réponse |
   | --- | --- | --- |
   | P1 | API indisponible, perte ou corruption de données, fuite de données, RLS contournée | Tout de suite, 24/7, communication sous 30 min |
   | P2 | Sync en échec pour plusieurs associations, SMS non remis, console très lente | Sous 2 h ouvrées |
   | P3 | Défaut fonctionnel isolé, contournement possible | Planifié |

3. **Constater** :
   ```bash
   curl -fsS https://api.<domaine>/health/ready
   docker service ls                                   # réplicas attendus : api 2/2, worker 1/1
   docker service ps assoflow-app_api --no-trunc       # redémarrages, erreurs de démarrage
   docker service logs --since 30m assoflow-app_api | grep '"level":50'   # erreurs pino
   ```
   Grafana : `http_request_duration_seconds`, `http_requests_total{statut=~"5.."}`, `sync_push_items_total{resultat}`,
   `jobs_total{statut="echec"}`, `sms_envoyes_total{statut}`, CPU/mémoire, connexions PostgreSQL.
4. **Corréler** avec le dernier déploiement (`docker service inspect assoflow-app_api --format '{{.Spec.TaskTemplate.ContainerSpec.Image}}'`),
   une migration, une panne d'hébergeur ou de fournisseur SMS.

## 4. Étapes de résolution selon la cause

| Cause | Action |
| --- | --- |
| Déploiement défectueux | `docker service rollback assoflow-app_api` puis `assoflow-app_worker` ; une migration *expand/contract* ne bloque pas le retour à N-1 (docs/01 §7) |
| Base indisponible ou corrompue | Runbook [restauration.md](restauration.md) |
| Saturation (CPU, connexions) | `docker service scale assoflow-app_api=3` si les ressources le permettent ; identifier les requêtes longues : `SELECT pid, now()-query_start, wait_event, left(query,120) FROM pg_stat_activity WHERE state <> 'idle' ORDER BY 2 DESC` |
| Fournisseur SMS | Runbook [panne-fournisseur-sms.md](panne-fournisseur-sms.md) |
| Redis indisponible | Les permissions sont relues en base (docs/04 §11) ; les files BullMQ sont suspendues : redémarrer Redis (AOF), vérifier la reprise des jobs |
| Fuite ou accès non autorisé | §5 |

## 5. Incident de sécurité ou violation de données

1. **Contenir** : révoquer les accès en cause (accès d'un utilisateur : `POST /v1/acces/{id}/revoquer` ; appareil :
   [revocation-appareil.md](revocation-appareil.md) ; association : [suspension-association.md](suspension-association.md)),
   faire tourner les secrets exposés ([rotation-secrets.md](rotation-secrets.md)).
2. **Préserver les preuves** : export de l'audit concerné (`GET /v1/plateforme/audit`, export tenant), logs Loki
   de la fenêtre, sans copie hors de Côte d'Ivoire. Vérifier l'intégrité de l'audit :
   `SELECT * FROM app_verifier_chaines_audit() WHERE premiere_rupture IS NOT NULL`.
3. **Évaluer** : données et personnes concernées, période, gravité pour les personnes.
4. **Notifier** : responsable du traitement et, selon l'évaluation, l'ARTCI et les personnes concernées. Délais et
   modalités de notification au titre de la loi n° 2013-450 : **à confirmer juridiquement** (voir `docs/artci/`).
5. Consigner dans le registre des violations (`docs/artci/registre-traitements.md` §4).

## 6. Communication

- Interne : point dans le canal de crise toutes les 30 min (P1) / 2 h (P2) : état, hypothèse, prochaine action.
- Associations touchées : SMS aux présidents + bandeau console (à défaut de page de statut) ; messages courts,
  factuels, sans jargon : ce qui ne marche pas, ce qu'il faut faire (« continuez à saisir hors ligne, l'application
  synchronisera au retour du service »), prochaine information à HH:MM.
- Fin d'incident : message de rétablissement, et si besoin la liste des opérations à vérifier.

## 7. Vérification

- `/health/ready` = 200 sur chaque réplica, taux 5xx revenu à la normale pendant 30 min.
- Files BullMQ vidées (`jobs_total{statut="en_attente"}` décroissant), SMS en attente envoyés.
- Rejets de synchronisation `ERREUR_INTERNE` résorbés (console plateforme, appareils).

## 8. Retour arrière

Chaque action corrective a son propre retour arrière (rollback de service, nouvelle restauration, réactivation
d'un accès révoqué). Noter dans le ticket l'état initial avant toute action.

## 9. Clôture

Post-mortem sans recherche de coupable sous 5 jours ouvrés pour tout P1/P2 : chronologie, cause racine, détection,
actions correctives (avec responsable et date), mise à jour des runbooks.

## 10. Journal d'exercice

| Date | Scénario simulé | Durée de détection | Durée de résolution | Opérateur | Écarts |
| --- | --- | --- | --- | --- | --- |
| _à compléter_ | | | | | |
