# Runbook — Demandes d'export ou de suppression de données (RF-SUP-055)

Procédure de traitement des demandes des personnes concernées et des associations. Le cadre juridique (loi
ivoirienne n° 2013-450, rôle de responsable de traitement ou de sous-traitant, délais) est décrit dans
`docs/artci/` et reste **à confirmer juridiquement** ; ce runbook décrit le geste technique.

## 1. Déclencheurs

| Demande | Demandeur | Traitement |
| --- | --- | --- |
| Accès / copie de ses données | Membre | §3.1 — par l'association (situation, historique) |
| Rectification | Membre | Par l'association : modification de la fiche (console, `PATCH /v1/membres/{id}`) |
| Suppression (« droit à l'effacement ») | Membre | §3.2 — anonymisation RG-MBR-009 |
| Portabilité de toute l'association | Président | §3.3 — export complet (E10-05) |
| Fin de contrat, dissolution | Président / plateforme | §3.3 puis archivage ([suspension-association.md](suspension-association.md)) |

## 2. Prérequis

- Demande écrite (ticket support, courrier, message) **avec vérification d'identité** : pour un membre, par le
  bureau de son association (qui le connaît) ; pour une association, par le président en exercice (accès actif).
- Délai de réponse : **à confirmer juridiquement** (objectif interne proposé : 30 jours).
- Enregistrer la demande dans le registre des demandes (`docs/artci/registre-traitements.md` §3).

## 3. Étapes

### 3.1 Accès d'un membre à ses données

Le bureau consulte la fiche et la situation du membre dans la console (`GET /v1/membres/{id}`,
`/situation`, `/historique`) et lui remet une copie ; le membre ayant l'application voit déjà ses données
(`moi.situation`). Un export ciblé par membre n'existe pas au MVP (export des membres de l'association en Excel).

### 3.2 Suppression d'un membre → anonymisation (RG-MBR-009)

Les écritures financières sont conservées 10 ans (obligation de traçabilité, docs/03 §10, **à confirmer
juridiquement**) : la suppression d'un membre est donc une **anonymisation irréversible** — nom, prénoms,
téléphone, email, photo, date de naissance effacés ou remplacés ; numéro, paiements et imputations conservés.

1. Si le membre a un accès à l'application : révoquer d'abord son accès (sinon la purge automatique l'ignore aussi).
2. Le président (permission `membre.anonymiser`) anonymise depuis la fiche, ou :
   ```bash
   curl -fsS -X POST "$API/v1/membres/<membreId>/anonymiser" \
     -H "Authorization: Bearer $JETON_PRESIDENT" -H 'Content-Type: application/json' \
     -d '{"motif":"Demande de suppression du 02/12 (ticket T-2027-0150)"}'
   ```
3. Les ayants droit enregistrés par ce membre : à traiter selon la demande (suppression par la fiche).
4. Le compte utilisateur (`users`) du membre, s'il existe et n'a plus aucun accès : désactivation par le
   super-admin (`POST /v1/plateforme/utilisateurs/{id}/desactiver`). **Écart** : pas d'anonymisation du compte
   utilisateur au MVP (téléphone conservé) — à traiter avant le pilote si la demande vise aussi le compte.
5. Les sauvegardes (90 jours) contiennent encore les données jusqu'à leur rotation : le mentionner dans la réponse.

### 3.3 Export complet d'une association (portabilité, E10-05)

1. Le président (permission `association.modifier`) demande l'export complet depuis la console (Rapports), ou
   `POST /v1/rapports` avec le type `export_association_complet` (contrat exact : `docs/openapi.yaml`). Tâche
   asynchrone : suivre `GET /v1/taches/{id}`.
2. Contenu (docs/06 §9) : ZIP avec `donnees/<table>.json`, fichiers stockés et `manifeste.json` (SHA-256 par
   fichier). Exclus : secrets d'authentification, sessions, appareils.
3. Le lien de téléchargement est une URL présignée de 5 min ; le fichier est supprimé après 7 jours. L'export est
   tracé dans l'audit (`export.association_complet_genere`).
4. Vérifier l'intégrité côté destinataire avec les SHA-256 du manifeste.

### 3.4 Suppression de toute une association

Pas de suppression physique au MVP (écritures financières et audit conservés 10 ans) : export complet (§3.3),
puis archivage ([suspension-association.md](suspension-association.md)), puis anonymisation des membres selon la
demande. La suppression définitive à l'échéance de conservation (archivage froid) **n'est pas livrée**.

## 4. Vérification

- Anonymisation : la fiche n'affiche plus de donnée personnelle ; audit `membre.anonymise` (numéro et motif, sans
  donnée personnelle) ; la carte de membre est refusée (`409`).
- Export : archive téléchargée, manifeste vérifié, demande close dans le registre avec la date de réponse.

## 5. Retour arrière

Aucun pour l'anonymisation (irréversible par conception) : en cas d'erreur de fiche, seule une restauration PITR
en environnement séparé permettrait de retrouver les données ([restauration.md](restauration.md) §4.C), sur
décision du responsable du traitement. L'export n'a pas d'effet sur les données.

## 6. Journal d'exercice

| Date | Type de demande | Délai de traitement | Opérateur | Remarques |
| --- | --- | --- | --- | --- |
| _à compléter_ | | | | |
