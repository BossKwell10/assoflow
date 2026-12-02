# Registre des traitements, des demandes et des violations

> Document de travail, **non validé juridiquement** (voir [README.md](README.md)). Le registre doit être tenu à
> jour par l'équipe ; les entrées marquées **[À COMPLÉTER]** sont à fournir, celles marquées
> **[À CONFIRMER JURIDIQUEMENT]** à faire valider.

## 1. Fiche registre — vue d'ensemble

| Champ | Valeur |
| --- | --- |
| Responsable / sous-traitant | **[À COMPLÉTER]** (voir README §1, rôles **[À CONFIRMER JURIDIQUEMENT]**) |
| Contact protection des données | **[À COMPLÉTER]** |
| Référence de la formalité ARTCI | **[À COMPLÉTER après dépôt]** |
| Dernière mise à jour du registre | **[À COMPLÉTER]** |

## 2. Traitements

| N° | Traitement | Finalité | Personnes | Données | Base légale | Destinataires | Durée | Hébergement | Mesures |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| T1 | Fichier des membres | Tenue des adhésions, familles et ayants droit | Membres, ayants droit | Identification, coordonnées, vie associative, photo | Adhésion / statuts **[À CONFIRMER JURIDIQUEMENT]** | Bureau selon permissions ; membre (sa fiche) | Active ; 5 ans après désactivation puis anonymisation | Côte d'Ivoire | RLS, permissions, audit |
| T2 | Cotisations et paiements | Appels de cotisation, encaissements, reçus | Membres | Montants, modes, références mobile money, reçus | Adhésion ; obligation comptable **[À CONFIRMER JURIDIQUEMENT]** | Bureau, commissaire, membre (ses paiements) | 10 ans après clôture de l'exercice **[À CONFIRMER JURIDIQUEMENT]** | Côte d'Ivoire | Ajout seul, contre-écriture, audit chaîné |
| T3 | Trésorerie et dépenses | Dépenses, validations, mouvements, transparence | Membres du bureau, bénéficiaires de dépenses | Montants, libellés, justificatifs | Statuts, obligation comptable **[À CONFIRMER JURIDIQUEMENT]** | Bureau, commissaire, journal public (agrégé) | 10 ans **[À CONFIRMER JURIDIQUEMENT]** | Côte d'Ivoire | Validation à plusieurs, audit |
| T4 | Notifications SMS | Reçus, rappels, annonces, OTP | Membres, utilisateurs | Téléphone, texte du message, statut de remise | Exécution ; consentement pour les annonces **[À CONFIRMER JURIDIQUEMENT]** | Agrégateurs SMS **[À COMPLÉTER]** | Contenu 13 mois ; OTP 24 h | Côte d'Ivoire + agrégateurs **[À COMPLÉTER]** | Masquage dans les logs, quotas |
| T5 | Comptes et authentification | Accès sécurisé à l'application et à la console | Utilisateurs (bureau, membres, plateforme) | Téléphone, email, empreintes de mot de passe, TOTP chiffré, sessions, appareils, IP | Sécurité / intérêt légitime **[À CONFIRMER JURIDIQUEMENT]** | Plateforme | Sessions 90 j après fin ; comptes : **[À COMPLÉTER]** | Côte d'Ivoire | argon2id, TOTP, verrouillage, révocation |
| T6 | Journal d'audit | Traçabilité et contrôle des opérations | Utilisateurs, membres concernés | Auteur, action, avant/après (téléphones masqués) | Obligation de sécurité, contrôle **[À CONFIRMER JURIDIQUEMENT]** | Président, commissaire, super-admin | 10 ans **[À CONFIRMER JURIDIQUEMENT]** | Côte d'Ivoire | Chaînage SHA-256, vérification |
| T7 | Support | Assistance aux associations | Utilisateurs, membres | Selon l'accès accordé, tickets | Intérêt légitime / consentement du président **[À CONFIRMER JURIDIQUEMENT]** | Agents de support | Tickets : **[À COMPLÉTER]** | Côte d'Ivoire | Consentement, 24 h max, bandeau, audit |
| T8 | Demandes de création d'association | Instruction des demandes | Demandeurs | Identité, coordonnées, pièces | Mesures précontractuelles **[À CONFIRMER JURIDIQUEMENT]** | Super-admin | Rejetées : 365 j | Côte d'Ivoire | Accès restreint |
| T9 | Sauvegardes | Continuité d'activité | Toutes | Toutes (chiffrées) | Obligation de sécurité | Exploitation | 90 jours | Côte d'Ivoire | AES-256, accès restreint, test mensuel |
| T10 | Logs et supervision | Exploitation, détection d'incidents | Utilisateurs | Identifiants techniques, IP, téléphones masqués | Intérêt légitime **[À CONFIRMER JURIDIQUEMENT]** | Exploitation | **[À COMPLÉTER]** | Côte d'Ivoire | Pas de secret ni de donnée en clair |

## 3. Registre des demandes des personnes

Procédure : [../runbooks/donnees-personnelles.md](../runbooks/donnees-personnelles.md).

| N° | Date de réception | Demandeur (sans donnée superflue) | Association | Type (accès, rectification, suppression, portabilité, opposition) | Identité vérifiée par | Date de réponse | Suite donnée | Ticket |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| _à compléter_ | | | | | | | | |

## 4. Registre des violations de données

Procédure : [../runbooks/incident-production.md](../runbooks/incident-production.md) §5.

| N° | Date de détection | Nature (confidentialité, intégrité, disponibilité) | Données et personnes concernées (nombre) | Conséquences probables | Mesures prises | Notification ARTCI (date) **[À CONFIRMER JURIDIQUEMENT]** | Information des personnes | Ticket |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| _à compléter_ | | | | | | | | |

## 5. Sous-traitants ultérieurs

| Prestataire | Service | Données | Localisation | Contrat / clauses | Statut |
| --- | --- | --- | --- | --- | --- |
| **[À COMPLÉTER]** | Hébergement VPS | Toutes (chiffrées au repos) | Côte d'Ivoire | **[À COMPLÉTER]** | ☐ |
| **[À COMPLÉTER]** | Stockage objet S3 | Fichiers, exports, sauvegardes | Côte d'Ivoire | **[À COMPLÉTER]** | ☐ |
| **[À COMPLÉTER]** | Agrégateur SMS A | Téléphone, texte | **[À COMPLÉTER]** | **[À COMPLÉTER]** | ☐ |
| **[À COMPLÉTER]** | Agrégateur SMS B | Téléphone, texte | **[À COMPLÉTER]** | **[À COMPLÉTER]** | ☐ |
