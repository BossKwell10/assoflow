# Runbook — Restauration de la base PostgreSQL

Objectifs (D-009, docs/01) : **RPO ≤ 5 min**, **RTO ≤ 2 h** pour la perte d'un nœud, **≤ 8 h** pour la perte du site.
Sauvegardes pgBackRest chiffrées (`aes-256-cbc`, docs/04 §8), rétention 90 jours (RNF-011), dépôt S3 en Côte d'Ivoire.
Exemple de configuration : `infra/backup/pgbackrest.conf.exemple`.

## 1. Déclencheurs

| Situation | Procédure |
| --- | --- |
| Primaire perdu, réplica sain | §4.A — promotion du réplica (pas de restauration) |
| Primaire et réplica perdus, ou corruption répliquée | §4.B — restauration complète au dernier état |
| Erreur humaine (suppression, mise à jour massive) | §4.C — restauration à un instant (PITR) dans un environnement séparé, puis reprise ciblée |
| Test mensuel (docs/09 §1) | §3 — `infra/backup/test-restauration.sh` dans un environnement jetable |

## 2. Prérequis

- Accès au coffre : `pgbackrest.conf` complet (accès au dépôt S3 + `repo1-cipher-pass`). **Sans la phrase de passe
  du dépôt, aucune restauration n'est possible** : vérifier sa présence dans le coffre et dans l'enveloppe scellée.
- Un hôte en Côte d'Ivoire avec Docker, ≥ 2 × la taille de la base en disque libre, accès réseau au dépôt.
- Image `assoflow/restauration-pg17` (construite par le script) ou PostgreSQL 17 + pgBackRest de même version
  majeure que la production.
- Un chronomètre : noter l'heure de début (T0) dans le ticket. Les durées font partie du compte rendu.
- Communication : incident déclaré (runbook [incident-production.md](incident-production.md)) sauf test mensuel.

## 3. Test mensuel chronométré (procédure automatisée)

```bash
# Sur l'hôte de test (jetable, en CI) ; pgbackrest.conf avec un accès en LECTURE SEULE au dépôt
PGBACKREST_CONF=/etc/assoflow/pgbackrest-restauration.conf \
COMPTAGES_MIN="associations=2,users=10,paiements=100,audit_log=1000" \
RAPPORT=/var/log/assoflow/restauration-$(date +%Y%m).txt \
  infra/backup/test-restauration.sh
```

Le script : construit l'image si besoin, affiche `pgbackrest info`, restaure dans un conteneur neuf (`archive_mode=off`,
aucune écoute réseau), attend la fin du rejeu des WAL, mesure la durée, compte les lignes des tables principales,
vérifie **toutes** les chaînes d'audit (plateforme + chaque association) par `app_verifier_chaine_audit(uuid)`
(migration 0012 — dépendance : une sauvegarde antérieure à cette migration ne peut pas être vérifiée, voir
`VERIFIER_AUDIT=0`), puis supprime le conteneur. Code de sortie ≠ 0 si une vérification échoue ou si la durée
dépasse `RTO_SECONDES` (défaut 7200). Variables : voir l'en-tête du script (`CIBLE_TEMPS` pour un PITR,
`SET_SAUVEGARDE`, `VERIFIER_RPO=1`, `GARDER=1` pour inspecter).

Exécution locale de validation (sprint 8, dépôt posix local, base fictive de 34 Mo) : restauration au dernier état
en 20 s, PITR en 19 s, falsification d'une ligne d'audit détectée (`ligne 4 (hash)`, code de sortie 1).

Consigner dans le journal (§8) : date, sauvegarde restaurée, durée, comptages, résultat audit, écarts.

## 4. Étapes en production

### 4.A Primaire perdu, réplica sain (cible : < 30 min)

1. Confirmer que le primaire est réellement perdu (pas une coupure réseau) : `docker node ls`, console de l'hébergeur.
   **Ne jamais avoir deux primaires** : si le primaire peut revenir, l'isoler (arrêt du nœud) avant de promouvoir.
2. Arrêter les écritures : `docker service scale assoflow-app_api=0 assoflow-app_worker=0`.
3. Mesurer le retard du réplica (perte de données = RPO effectif) :
   ```bash
   docker exec <conteneur-replica> psql -U postgres -Atc \
     "SELECT now() - pg_last_xact_replay_timestamp(), pg_last_wal_receive_lsn(), pg_last_wal_replay_lsn()"
   ```
4. Promouvoir : `docker exec <conteneur-replica> psql -U postgres -c "SELECT pg_promote()"`, puis vérifier
   `SELECT pg_is_in_recovery()` = `f`.
5. Pointer l'application vers le nouveau primaire (secret `database_url` ou alias réseau du service, selon
   `infra/stacks/`), reconfigurer pgBackRest (`pg1-path`/`pg1-host`) et lancer `pgbackrest --stanza=assoflow check`.
6. Relancer : `docker service scale assoflow-app_api=2 assoflow-app_worker=1` ; vérifier `/health/ready`.
7. Programmer la reconstruction d'un réplica (pg_basebackup ou `pgbackrest restore --type=standby`) sous 24 h.

### 4.B Restauration complète au dernier état (cible : < 2 h nœud, < 8 h site)

1. T0. Arrêter l'application (`docker service scale assoflow-app_api=0 assoflow-app_worker=0`).
2. Vérifier le dépôt et choisir la sauvegarde : `pgbackrest --stanza=assoflow info`.
3. Sur le nouveau nœud primaire (volume LUKS monté, PostgreSQL arrêté, répertoire de données vide) :
   ```bash
   pgbackrest --stanza=assoflow --pg1-path=/var/lib/postgresql/data --log-level-console=info restore
   ```
   Restauration au dernier WAL archivé (perte ≤ RPO si l'archivage était à jour).
4. Démarrer PostgreSQL, attendre `SELECT pg_is_in_recovery()` = `f` (fin du rejeu), noter T1.
5. Vérifications (§5) **avant** de rouvrir le service.
6. Réactiver l'archivage vers le dépôt (`archive_mode=on`), `pgbackrest --stanza=assoflow check`, puis lancer
   immédiatement une sauvegarde complète : `pgbackrest --stanza=assoflow --type=full backup`.
7. Relancer l'application, vérifier `/health/ready`, noter T2. RTO effectif = T2 − T0.
8. Les appareils dont le curseur dépasse le compteur restauré refont une synchronisation complète
   (`reinitialiser: true`, docs/05 §11) : prévenir le support d'une hausse des pulls complets.

### 4.C Erreur humaine : restauration à un instant (PITR)

1. Déterminer l'instant **juste avant** l'erreur (audit : `GET /v1/plateforme/audit`, logs).
2. Restaurer dans un environnement **séparé** (jamais par-dessus la production) :
   `CIBLE_TEMPS="2026-12-01 10:41:00+00" GARDER=1 infra/backup/test-restauration.sh`.
3. Extraire les lignes perdues depuis le conteneur conservé, faire valider la reprise par le responsable technique,
   réinjecter par l'API ou par un script SQL relu (les tables financières sont en ajout seul : corriger par
   contre-écriture, jamais par mise à jour).
4. Supprimer le conteneur (`docker rm -f -v <nom>`) ; consigner la reprise dans le ticket et l'audit.

## 5. Vérification

- `SELECT pg_is_in_recovery()` = `f` ; `/health/ready` = 200.
- Chaînes d'audit intactes : `SELECT * FROM app_verifier_chaines_audit() WHERE premiere_rupture IS NOT NULL`
  (aucune ligne attendue).
- Comptages cohérents avec la veille (tableau de bord plateforme, `GET /v1/plateforme/statistiques`).
- Dernière écriture restaurée : `SELECT max(created_at) FROM audit_log` ; écart avec l'heure de l'incident ≤ RPO.
- Un paiement de test en recette n'est pas possible en production : vérifier un pull de synchronisation et une
  connexion console d'un compte d'exploitation.

## 6. Retour arrière

- Tant que l'application n'est pas relancée : abandonner le nœud restauré, revenir à l'ancien primaire s'il est sain.
- Après réouverture : pas de retour arrière automatique ; toute divergence passe par une nouvelle restauration PITR
  en environnement séparé (§4.C) et une reprise ciblée.

## 7. Communication

Annonce de maintenance aux présidents (SMS + bandeau console) si l'interruption dépasse 15 min ; message de fin
avec l'éventuelle fenêtre de données perdues (« les opérations saisies entre HH:MM et HH:MM doivent être
re-synchronisées depuis l'application »). Les appareils hors ligne conservent leurs opérations et les repoussent.

## 8. Journal d'exercice

| Date | Type (test mensuel / réel) | Sauvegarde | Durée totale | Audit | Opérateur | Écarts |
| --- | --- | --- | --- | --- | --- | --- |
| _à compléter_ | | | | | | |
