# Runbook — Suspension et réactivation d'une association

Rappel (RG-ASS-004, docs/07 §4) : une association **suspendue** reste consultable mais passe en **lecture seule** :
toute requête autre que `GET` répond `423 TENANT_SUSPENDU`, sauf l'authentification (dont l'enregistrement
d'appareil), `POST /sync/pull` et le contact du support (`POST /tickets`). Le push mobile est refusé : les
opérations saisies hors ligne **restent sur les appareils** et seront poussées après réactivation. Une association
**archivée** n'a plus d'accès actif (`403 ACCES_REVOQUE`) et n'est visible que du super-admin.

## 1. Déclencheurs

- Décision de la plateforme : impayé d'abonnement, abus (usage frauduleux, contenus illicites), demande d'une
  autorité. Le motif et le décideur doivent être écrits **avant** l'action.
- Demande de l'association (litige interne au bureau, contestation d'élection) : suspension conservatoire.
- Incident de sécurité ciblant ce tenant ([incident-production.md](incident-production.md)).
- Fin de contrat ou dissolution : archivage, après export des données ([donnees-personnelles.md](donnees-personnelles.md)).

## 2. Prérequis

- Super-admin connecté à la console plateforme (permission `pf.associations.gerer`, TOTP) ; ticket ouvert.
- Information préalable du président (sauf urgence de sécurité) : date d'effet, motif, conséquences, voie de recours.
- Vérifier les opérations en attente : appareils de l'association et date de dernière synchronisation
  (`GET /v1/plateforme/appareils?associationId=<id>`) ; demander aux trésoriers de synchroniser avant l'effet.

## 3. Étapes

### Suspendre

Console plateforme > Associations > fiche > « Suspendre » (motif obligatoire), ou :

```bash
curl -fsS -X POST "$API/v1/plateforme/associations/<id>/suspendre" \
  -H "Authorization: Bearer $JETON" -H 'Content-Type: application/json' \
  -d '{"motif":"Abonnement impayé depuis 60 jours — ticket T-2027-0142"}'
```

Puis informer le président (SMS ou appel) : l'association peut consulter, exporter ses rapports et contacter le
support, mais ne peut plus rien enregistrer.

### Réactiver

Après levée du motif (paiement reçu, décision écrite) :

```bash
curl -fsS -X POST "$API/v1/plateforme/associations/<id>/reactiver" \
  -H "Authorization: Bearer $JETON" -H 'Content-Type: application/json' \
  -d '{"motif":"Régularisation reçue le 05/12 — ticket T-2027-0142"}'
```

Demander aux trésoriers d'ouvrir l'application pour pousser les opérations accumulées hors ligne.

### Archiver (fin de vie)

Uniquement après export complet remis à l'association et décision écrite :
`POST /v1/plateforme/associations/<id>/archiver` (motif). Les durées de conservation continuent de s'appliquer
(docs/03 §10 ; la purge traite aussi les associations archivées).

## 4. Vérification

- Statut affiché dans la console plateforme et dans l'historique de l'association (`GET /v1/plateforme/associations/<id>/historique`) ;
  action tracée dans l'audit plateforme avec le motif.
- Suspension : une écriture console de l'association reçoit `423 TENANT_SUSPENDU` ; un push mobile aussi ; le pull
  fonctionne.
- Réactivation : écriture possible ; dans les heures qui suivent, les pushes en attente arrivent sans rejet
  (tableau des rejets de synchronisation).

## 5. Retour arrière

Suspension ⇄ réactivation sont symétriques (motif obligatoire à chaque fois). L'archivage n'a pas de retour arrière
par l'API au MVP : une réouverture exigerait une intervention en base, décidée et tracée comme un incident.

## 6. Journal d'exercice

| Date | Association | Action | Motif | Décideur | Opérateur |
| --- | --- | --- | --- | --- | --- |
| _à compléter_ | | | | | |
