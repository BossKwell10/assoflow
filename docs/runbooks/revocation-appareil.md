# Runbook — Révocation d'un appareil perdu ou volé

Rappel (docs/04 §13, docs/05 §8) : la révocation d'un appareil révoque aussi ses sessions ; la requête suivante de
l'appareil reçoit `401 APPAREIL_REVOQUE`, et si la **purge** est demandée (`purger: true`) l'application efface sa
base locale chiffrée (SQLCipher) à la prochaine connexion au serveur.

## 1. Déclencheurs

- Un membre du bureau (souvent le trésorier) signale la perte ou le vol de son téléphone.
- Départ d'un trésorier ou fin de mandat avec un appareil qui ne sera pas restitué.
- Appareil suspect (rejets anormaux, activité hors des horaires habituels) repéré dans le tableau des appareils.

## 2. Prérequis

- Le **président** de l'association (permission `utilisateur.gerer`) agit depuis la console : écran Appareils
  (A32). La plateforme n'a pas de route de révocation directe : en cas d'urgence sans président joignable, le
  support demande un accès avec consentement (docs/04 §6) ou, pour un incident de sécurité, ouvre un accès lecture
  et contacte l'association ; la révocation reste un geste du tenant.
- Identifier l'appareil : nom, propriétaire, préfixe de reçu (`A01`, `A02`…), dernière synchronisation.

## 3. Étapes

1. **Évaluer les opérations non synchronisées** : dans la console, dernière synchronisation de l'appareil. Les
   paiements saisis hors ligne après cette date et jamais poussés **seront perdus** si la base locale est purgée.
   Demander au trésorier s'il a encaissé depuis (carnet papier, reçus provisoires `Axx-nnn` remis aux membres).
2. **Révoquer** (console, ou API) :
   ```bash
   curl -fsS -X POST "$API/v1/appareils/<appareilId>/revoquer" \
     -H "Authorization: Bearer $JETON_PRESIDENT" -H 'Content-Type: application/json' \
     -d '{"motif":"Téléphone volé le 02/12, signalé par le trésorier","purger":true}'
   ```
   `purger: true` pour un appareil perdu ou volé (données de l'association sur l'appareil) ; `false` si l'appareil
   est simplement remplacé et toujours en possession du trésorier.
3. **Si le compte lui-même est en cause** (mot de passe connu d'un tiers) : révoquer l'accès
   (`POST /v1/acces/{id}/revoquer`, révoque toutes les sessions du tenant) ou demander une réinitialisation du mot
   de passe par OTP (révoque toutes les sessions, docs/04 §2.2), puis rouvrir l'accès.
4. **Nouvel appareil** : le trésorier se connecte sur le nouveau téléphone, confirme par OTP ; un **nouveau préfixe**
   de reçu est attribué (un préfixe n'est jamais réutilisé, RG-NUM-003).
5. **Reprise des encaissements perdus** : ressaisir les paiements depuis le carnet ou les reçus provisoires sur le
   nouvel appareil ou la console ; noter dans le motif le numéro provisoire d'origine.
6. Si vol : conseiller au trésorier de déclarer le vol et de bloquer la SIM auprès de l'opérateur (risque de
   réception des OTP sur ce numéro).

## 4. Vérification

- L'appareil apparaît « révoqué » (date, motif, purge demandée) dans la liste des appareils ; action tracée dans
  l'audit (`appareil.revoque`, visible par le commissaire aux comptes).
- Toute requête avec l'ancien jeton reçoit `401 APPAREIL_REVOQUE` ; le refresh reçoit `401 SESSION_REVOQUEE`.
- Le nouvel appareil synchronise (pull complet) et pousse sans rejet.

## 5. Retour arrière

Une révocation est **définitive** pour cet enregistrement d'appareil (pas de « dé-révocation ») : si le téléphone
est retrouvé, il est réenregistré par OTP (avec `appareilId` pour un rattachement si l'app le propose, sinon nouvel
appareil et nouveau préfixe). Une purge déjà exécutée ne se rattrape pas : seules les données déjà synchronisées
sont sur le serveur.

## 6. Journal d'exercice

| Date | Association (exercice) | Purge | Opérations perdues | Opérateur |
| --- | --- | --- | --- | --- |
| _à compléter_ | | | | |
