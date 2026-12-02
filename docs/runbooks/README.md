# Runbooks d'exploitation (E10-03)

Procédures d'exploitation de la plateforme AssoFlow CI. Statut : **rédigées au sprint 8, à valider en exercice**
sur les VPS réels (une procédure n'est « validée » qu'après une exécution réelle consignée dans son journal
d'exercice, avec date, durée et opérateur).

| Runbook | Déclencheur principal | Validé en exercice |
| --- | --- | --- |
| [restauration.md](restauration.md) | Perte du primaire, corruption, erreur humaine, test mensuel | ☐ |
| [incident-production.md](incident-production.md) | Alerte, indisponibilité, fuite de données suspectée | ☐ |
| [rotation-secrets.md](rotation-secrets.md) | Rotation planifiée, départ d'un administrateur, compromission | ☐ |
| [panne-fournisseur-sms.md](panne-fournisseur-sms.md) | Échecs d'envoi, taux de remise < 90 %, fournisseur injoignable | ☐ |
| [revocation-appareil.md](revocation-appareil.md) | Téléphone perdu ou volé, départ d'un trésorier | ☐ |
| [suspension-association.md](suspension-association.md) | Impayé, abus, demande de l'association, litige | ☐ |
| [donnees-personnelles.md](donnees-personnelles.md) | Demande d'export, de rectification ou de suppression (RF-SUP-055) | ☐ |

## Conventions

- Chaque runbook suit le même plan : **déclencheur, prérequis, étapes (avec commandes), vérification, retour
  arrière**, puis un journal d'exercice.
- `$API` = URL de l'API (`https://api.<domaine>`), `$JETON` = jeton d'accès d'un super-administrateur (console
  plateforme, TOTP), obtenu par la console ou `POST /v1/auth/connexion` + `POST /v1/auth/totp`. Les commandes `curl`
  sont données pour les cas où la console n'est pas disponible ; la console reste le chemin normal.
- Commandes Swarm à exécuter sur un nœud manager ; commandes PostgreSQL sur le nœud primaire (`docker exec` dans le
  conteneur de la stack `assoflow-data`). Les noms de services (`assoflow-app_api`, `assoflow-data_postgres`…)
  sont ceux attendus des fichiers `infra/stacks/` **à confirmer à la livraison de l'infrastructure**.
- Toute action sur des données de production est tracée : par l'API (audit) ou, à défaut, dans le ticket
  d'incident (qui, quand, quoi, pourquoi). Aucune donnée de production ne sort de Côte d'Ivoire (D-002).
- Objectifs (D-009) : **RPO ≤ 5 min**, **RTO ≤ 2 h (nœud) / ≤ 8 h (site)**, disponibilité 99 % mensuelle.
