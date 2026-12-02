# Cahier de recette — associations pilotes (E10-06)

Recette du MVP avec les **2 associations pilotes** (cahier des charges §9), sur l'environnement **staging**
(données fictives saisies par les pilotes : aucune donnée réelle hors production, D-002), puis contrôle de
quelques parcours en production au démarrage du pilote.

| Champ | Valeur |
| --- | --- |
| Version testée | **[À COMPLÉTER]** (tag `vX.Y.Z-rcN`, image `api` / `console`) |
| Application mobile | **[À COMPLÉTER]** (version, appareils Android utilisés) |
| Pilote P1 | **[À COMPLÉTER]** (association, président, trésorier) |
| Pilote P2 | **[À COMPLÉTER]** |
| Animateur de recette / support | **[À COMPLÉTER]** |
| Période | **[À COMPLÉTER]** |

## 1. Mode opératoire

1. Préparation (équipe) : comptes du bureau créés par le super-admin (parcours 8), exercice ouvert, catégories,
   comptes de trésorerie, campagne mensuelle prête à activer, 2 téléphones Android par pilote, fournisseur SMS
   `simulateur` (ou réel sur numéros de l'équipe et des pilotes volontaires).
2. Chaque cas est joué **par les pilotes eux-mêmes**, l'animateur observe sans guider (noter les hésitations :
   elles sont des anomalies d'ergonomie).
3. Colonnes : **Résultat** = `OK`, `KO` ou `Partiel` (+ durée si chronométré) ; **Anomalie** = référence du ticket
   (`REC-nn`) ; **Décision** = `Accepté`, `Accepté avec réserve`, `Correctif avant pilote`, `Reporté (phase 2)`.
4. Gravité d'une anomalie : **bloquante** (perte ou erreur de données, sécurité, parcours impossible),
   **majeure** (contournement pénible), **mineure** (cosmétique, libellé).
5. Critère de sortie de recette : aucun KO bloquant ouvert, toutes les décisions prises et signées (§6).

## 2. Parcours critiques (docs/08 §8)

| N° | Parcours et étapes | Résultat attendu | Résultat P1 | Résultat P2 | Anomalie | Décision |
| --- | --- | --- | --- | --- | --- | --- |
| PC-01 | Connexion du trésorier sur la console avec TOTP (activation à la première connexion), saisie de **20 paiements en série**, chronométrée | Reçus numérotés **sans trou**, SMS de reçu en file puis remis ; durée ≤ 10 min (critère 1) | | | | |
| PC-02 | Le trésorier crée une dépense de 150 000 FCFA (seuil 100 000) → le président approuve → le second valideur approuve → le trésorier paie | Solde de caisse diminué, mouvement au journal, statuts successifs visibles | | | | |
| PC-03 | Le demandeur ouvre sa propre dépense | Pas de bouton de validation ; une tentative par l'API est refusée (`AUTO_VALIDATION_INTERDITE`) | | | | |
| PC-04 | Création d'une campagne mensuelle → aperçu → activation → échéancier généré → paiement partiel d'un membre | Échéancier conforme ; situation du membre « partielle » | | | | |
| PC-05 | Annulation d'un paiement (motif) | Contre-écriture visible, reçu d'annulation (SMS), solde du membre recalculé | | | | |
| PC-06 | Import de 500 membres (fichier fourni, 3 doublons et 2 erreurs) | Rapport d'import exact (3 doublons signalés, 2 lignes en erreur) → confirmation → membres créés | | | | |
| PC-07 | Le président révoque l'accès du trésorier pendant qu'il est connecté | La requête suivante du trésorier est refusée ; son appareil ne synchronise plus | | | | |
| PC-08 | Le super-admin crée l'association et son président, chronométré | Moins de 5 minutes (critère 6) ; le président reçoit l'invitation SMS | | | | |
| PC-09 | Un agent support en mode lecture (après consentement du président) | Bandeau rouge visible, toute modification refusée, actions visibles dans l'audit de l'association | | | | |
| PC-10 | Un utilisateur de P1 tente d'ouvrir l'URL d'une ressource de P2 (membre, paiement) | `404` / page introuvable ; aucune donnée de P2 affichée | | | | |

## 3. Critères d'acceptation du cahier (cahier §12, docs/09 §5)

| N° | Critère | Méthode en recette | Résultat P1 | Résultat P2 | Anomalie | Décision |
| --- | --- | --- | --- | --- | --- | --- |
| CA-1 | 20 cotisations en moins de 10 min | PC-01 chronométré, sur console **et** sur mobile | | | | |
| CA-2 | Reçu SMS en moins d'1 min | Heure de saisie vs heure de réception sur le téléphone du membre (5 mesures) | | | | |
| CA-3 | Le président valide une dépense sur son téléphone | PC-02 joué depuis l'application mobile du président | | | | |
| CA-4 | Le commissaire consulte l'audit complet | Connexion commissaire : journal d'audit, filtres, export | | | | |
| CA-5 | 100 % hors ligne pour la caisse | §4 ci-dessous | | | | |
| CA-6 | Créer une association en 5 min | PC-08 | | | | |
| CA-7 | Exigences Must couvertes et testées | Matrice de traçabilité (docs/10 §4) relue avec les pilotes : chaque besoin exprimé a un écran | | | | |

## 4. Hors ligne et synchronisation (docs/05 §10)

| N° | Scénario | Résultat attendu | Résultat P1 | Résultat P2 | Anomalie | Décision |
| --- | --- | --- | --- | --- | --- | --- |
| HL-01 | Mode avion : enregistrer 10 paiements et 2 nouveaux membres, puis rétablir le réseau | Reçus provisoires (préfixe de l'appareil) remis aux membres ; à la synchronisation, numéros définitifs, aucun doublon | | | | |
| HL-02 | Deux trésoriers encaissent en même temps hors ligne sur la même association, puis synchronisent | Tous les paiements présents, numérotation sans trou | | | | |
| HL-03 | Paiement hors ligne daté dans un exercice clôturé | Rejet visible dans « À corriger » sur l'appareil et dans la console | | | | |
| HL-04 | Téléphone éteint 3 jours avec opérations en attente | Synchronisation complète au rallumage, sans perte | | | | |
| HL-05 | Appareil déclaré perdu : révocation avec purge ([runbook](../runbooks/revocation-appareil.md)) | Appareil bloqué, base locale effacée, nouvel appareil avec nouveau préfixe | | | | |

## 5. Contrôles complémentaires

| N° | Contrôle | Résultat attendu | Résultat P1 | Résultat P2 | Anomalie | Décision |
| --- | --- | --- | --- | --- | --- | --- |
| CC-01 | Rapport financier de l'exercice (PDF) et export Excel des cotisants | Totaux identiques au tableau de bord et au journal de caisse | | | | |
| CC-02 | Membre avec l'application : consulte sa situation et ses paiements | Données exactes, rien d'autre que les siennes | | | | |
| CC-03 | Anonymisation d'un membre à sa demande ([runbook](../runbooks/donnees-personnelles.md)) | Fiche anonymisée, paiements conservés, audit sans donnée personnelle | | | | |
| CC-04 | Export complet de l'association (E10-05) | Archive téléchargée, manifeste lisible, contenu cohérent | | | | |
| CC-05 | Lisibilité des SMS (accents, longueur) et des reçus PDF | Messages compréhensibles, 1 unité SMS pour un reçu | | | | |
| CC-06 | Connexion sur réseau 3G faible (console et application) | Écrans utilisables (p95 < 2 s visé, docs/01 §9) | | | | |
| CC-07 | Vocabulaire et libellés (français, termes de l'association) | Compris sans explication | | | | |

## 6. Anomalies

| Réf. | Cas | Description | Gravité | Ticket | Correctif (version) | Revérifié le | Statut |
| --- | --- | --- | --- | --- | --- | --- | --- |
| REC-01 | | | | | | | |

## 7. Procès-verbal de recette

| Décision globale | ☐ Recette prononcée ☐ Prononcée avec réserves (listées) ☐ Ajournée |
| --- | --- |
| Réserves | **[À COMPLÉTER]** |
| Date | |
| Pour P1 (président) | Nom, signature |
| Pour P2 (président) | Nom, signature |
| Pour l'équipe AssoFlow | Nom, signature |
