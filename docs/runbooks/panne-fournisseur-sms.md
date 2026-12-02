# Runbook — Panne d'un fournisseur SMS

Rappel (docs/06 §4.1 et §9) : `RouteurSms` essaie les fournisseurs dans l'ordre de `SMS_PROVIDERS` et **bascule sur
le suivant à toute erreur** ; un **disjoncteur** place en dernier un fournisseur dont le taux de remise sur 1 h est
< 90 % (au moins 20 messages, fonction `app_remise_fournisseur_sms`, cache 1 min). Les OTP et reçus ne sont jamais
bloqués par le quota.

## 1. Déclencheurs

- Alerte « remise SMS < 90 % » ou hausse de `sms_envoyes_total{statut="echec"}` pour un fournisseur.
- Jobs de la file `notifications` en échec répété (`jobs_total{file="notifications",statut="echec"}`).
- Signalements : OTP non reçus (connexion impossible), reçus de paiement non reçus.
- Annonce de maintenance ou d'incident d'un agrégateur.

## 2. Prérequis

- Accès : console plateforme (écran SMS : `GET /v1/plateforme/sms`), Grafana, manager Swarm.
- Contacts support des deux agrégateurs (**à compléter**), statut de leurs services.
- Second fournisseur opérationnel (jeton valide, crédit suffisant) — à vérifier chaque mois.

## 3. Étapes

1. **Qualifier** : un seul fournisseur ou les deux ? un seul préfixe (opérateur mobile) ? échec d'envoi (HTTP) ou
   non-remise (accusés `echec`, ou accusés absents = webhook cassé) ?
   ```bash
   docker service logs --since 30m assoflow-app_worker | grep -i '"SMS' | tail -50
   ```
   Requête de contrôle (propriétaire de la base) :
   ```sql
   SELECT fournisseur, statut, count(*) FROM notifications
    WHERE canal = 'sms' AND created_at > now() - interval '1 hour' GROUP BY 1, 2 ORDER BY 1, 2;
   ```
2. **Bascule automatique** : vérifier qu'elle a eu lieu (les envois récents partent du second fournisseur). Si oui,
   surveiller ; rien d'autre à faire tant que le second fournisseur remet correctement.
3. **Bascule forcée** (disjoncteur non déclenché, par ex. accusés absents ou panne partielle) : retirer le
   fournisseur défaillant de la liste, ou l'y mettre en dernier :
   ```bash
   docker service update --env-add SMS_PROVIDERS=agregateur_b,agregateur_a assoflow-app_worker
   docker service update --env-add SMS_PROVIDERS=agregateur_b,agregateur_a assoflow-app_api   # OTP envoyés par l'API
   ```
4. **Panne d'un préfixe** chez un fournisseur : restreindre ses préfixes (`SMS_AGREGATEUR_A_PREFIXES`) pour router
   ce préfixe vers l'autre, même commande `docker service update --env-add …`.
5. **Les deux fournisseurs en panne** : déclarer un incident P1/P2 ([incident-production.md](incident-production.md)).
   Les jobs sont repris par BullMQ (reprises avec délai) ; les membres du bureau déjà connectés ne sont pas
   bloqués ; les nouveaux appareils et réinitialisations de mot de passe le sont (OTP). Informer les présidents par
   un autre canal (appel, WhatsApp manuel). Ne **jamais** communiquer un OTP par un autre canal.
6. **Reprise des messages en échec** une fois le service rétabli : les reçus de paiement peuvent être renvoyés depuis
   la console (`POST /v1/paiements/{id}/renvoyer-recu`) ; relances : ré-exécution par la console (A10). Les OTP
   expirés ne se renvoient pas (l'utilisateur redemande).

## 4. Vérification

- Taux de remise du fournisseur actif ≥ 90 % sur 1 h ; OTP de test reçu en moins d'une minute (critère 2 du cahier).
- File `notifications` vidée, plus d'échecs en cours.
- Consommation et coûts : la bascule peut changer le prix unitaire ; prévenir la personne chargée de la facturation.

## 5. Retour arrière

Quand le fournisseur principal est rétabli (confirmation écrite + SMS de test sur un numéro de l'équipe) :
rétablir l'ordre nominal (`SMS_PROVIDERS=agregateur_a,agregateur_b`) sur api et worker. Le disjoncteur se referme
de lui-même quand le taux de remise remonte.

## 6. Exercice en recette

Le simulateur permet de répéter ce runbook sans envoi réel : `SMS_PROVIDERS=simulateur,simulateur_b` et
`SMS_SIMULATEUR_PANNE=transitoire` (ou `definitive`) sur staging ; vérifier la bascule vers `simulateur_b`.

## 7. Journal d'exercice

| Date | Fournisseur | Type de panne | Bascule (auto/forcée) | Durée | Opérateur |
| --- | --- | --- | --- | --- | --- |
| _à compléter_ | | | | | |
