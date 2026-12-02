# Dossier ARTCI — trame de déclaration du traitement (E10-07)

> **Document de travail, non validé juridiquement.** Cette trame prépare la formalité auprès de l'Autorité de
> Régulation des Télécommunications/TIC de Côte d'Ivoire (ARTCI), autorité de protection des données à caractère
> personnel au titre de la **loi n° 2013-450 du 19 juin 2013** relative à la protection des données à caractère
> personnel. Elle reprend les faits techniques du dossier de développement ; **toute qualification juridique**
> (régime de déclaration ou d'autorisation, rôles, base légale, durées, transferts) est marquée
> « **à confirmer juridiquement** » et doit être validée par un juriste avant dépôt. Le formulaire officiel et
> les pièces exigées par l'ARTCI priment sur cette trame.
>
> Légende : **[À COMPLÉTER]** = information à fournir par l'équipe ; **[À CONFIRMER JURIDIQUEMENT]** = proposition
> technique à faire valider.

Documents associés : [registre-traitements.md](registre-traitements.md) (registre des traitements, des demandes
et des violations), [../runbooks/donnees-personnelles.md](../runbooks/donnees-personnelles.md) (procédure
d'export et de suppression), [../04-securite-autorisations.md](../04-securite-autorisations.md) (mesures de sécurité),
[../03-regles-metier.md](../03-regles-metier.md) §10 (conservation).

## 1. Déclarant et responsabilités

| Rubrique | Contenu |
| --- | --- |
| Raison sociale de l'éditeur d'AssoFlow | **[À COMPLÉTER]** (forme juridique, RCCM, siège, représentant légal) |
| Contact protection des données / correspondant | **[À COMPLÉTER]** (nom, fonction, email, téléphone) |
| Rôle de l'éditeur | Proposition : **sous-traitant** pour les données des membres traitées pour le compte de chaque association (l'association, responsable du traitement, décide des finalités) ; **responsable du traitement** pour les comptes utilisateurs, la sécurité, l'audit plateforme, le support et la facturation **[À CONFIRMER JURIDIQUEMENT]** |
| Rôle des associations clientes | Responsables du traitement de leurs membres **[À CONFIRMER JURIDIQUEMENT]** ; conséquence à trancher : chaque association doit-elle effectuer sa propre formalité, ou l'éditeur une formalité couvrant la plateforme ? **[À CONFIRMER JURIDIQUEMENT]** |
| Régime de la formalité | Déclaration ou demande d'autorisation (données relatives à des personnes vulnérables ? numéros de téléphone, données financières) **[À CONFIRMER JURIDIQUEMENT]** |
| Contrat éditeur ↔ association | Conditions générales + clauses de sous-traitance (instructions, confidentialité, sécurité, sous-traitants ultérieurs, sort des données en fin de contrat) **[À COMPLÉTER]** |

## 2. Description du traitement

| Rubrique | Contenu |
| --- | --- |
| Dénomination | AssoFlow CI — gestion des associations et mutuelles de développement |
| Finalités | (1) tenue du fichier des membres et de leurs ayants droit ; (2) gestion des cotisations, paiements et reçus ; (3) trésorerie et dépenses avec validation ; (4) envoi de notifications (reçus, rappels, annonces) par SMS ; (5) rapports financiers et transparence envers les membres ; (6) gestion des accès, sécurité et traçabilité (journal d'audit) ; (7) support et administration de la plateforme |
| Fonctionnement | Application mobile (hors ligne puis synchronisation) pour le bureau et les membres, console web pour le bureau et la plateforme ; serveurs hébergés en Côte d'Ivoire (D-002) |
| Date de mise en œuvre prévue | **[À COMPLÉTER]** (pilote avec 2 associations, puis ouverture) |
| Volume prévisionnel | Cible MVP : 100 associations, 20 000 membres **[À COMPLÉTER : prévision réelle]** |

## 3. Personnes concernées

| Catégorie | Description |
| --- | --- |
| Membres des associations | Adhérents, y compris membres de la diaspora (`pays_residence` ≠ CI) |
| Ayants droit | Conjoints, enfants, parents déclarés par un membre (mineurs possibles) **[À CONFIRMER JURIDIQUEMENT : régime des données de mineurs]** |
| Membres du bureau | Président, trésorier, secrétaire, commissaire aux comptes (comptes utilisateurs) |
| Personnel de la plateforme | Super-administrateurs, agents de support |
| Demandeurs | Personnes qui déposent une demande de création d'association |

## 4. Catégories de données

| Catégorie | Données | Source |
| --- | --- | --- |
| Identification | Nom, prénoms, sexe, date de naissance, numéro de membre, photo (facultative), village d'origine | Saisie par le bureau, import, application |
| Coordonnées | Téléphone, indicateur WhatsApp, email, lieu et pays de résidence | Idem |
| Vie associative | Catégorie, famille, statut d'adhésion, état, date d'adhésion, ayants droit (nom, prénoms, lien, date de naissance) | Bureau |
| Données financières | Cotisations dues, paiements (montant, mode, opérateur mobile money, référence externe), reçus, dépenses, mouvements de trésorerie | Bureau, application |
| Authentification | Téléphone ou email, empreinte de mot de passe (argon2id), secret TOTP chiffré, codes de secours (empreintes), sessions, appareils enregistrés | Utilisateur |
| Traçabilité | Journal d'audit (auteur, action, date, avant/après), adresses IP des sessions et demandes d'OTP, logs techniques (téléphones masqués) | Système |
| Consentements | Type, version du texte, date, canal (console, papier, mobile), auteur de la saisie | Utilisateur ou bureau |
| Communications | Contenu des SMS envoyés (effacé après 13 mois), statut de remise | Système |

Données sensibles au sens de la loi (santé, opinions, religion, ethnie…) : **aucune collectée volontairement**. Le
champ libre `notes` et les motifs pourraient en recevoir : consigne d'usage à intégrer aux CGU et à l'aide
**[À CONFIRMER JURIDIQUEMENT]**. Le « village d'origine » peut-il révéler une origine ethnique ? **[À CONFIRMER
JURIDIQUEMENT]**.

## 5. Base légale

| Finalité | Base proposée |
| --- | --- |
| Fichier des membres, cotisations, reçus, trésorerie | Exécution du contrat d'adhésion / statuts de l'association et intérêt de l'association **[À CONFIRMER JURIDIQUEMENT]** |
| Notifications SMS (reçus, rappels) | Idem ; annonces : consentement ou intérêt légitime **[À CONFIRMER JURIDIQUEMENT]** |
| Comptes utilisateurs, sécurité, audit | Obligation de sécurité du responsable ; intérêt légitime **[À CONFIRMER JURIDIQUEMENT]** |
| Conservation des écritures financières 10 ans | Obligation légale comptable **[À CONFIRMER JURIDIQUEMENT : texte applicable aux associations]** |

Consentement recueilli et versionné (RF-SUP-054, table `consentements`) : CGU et traitement des données à la
première connexion ; consentement du membre à son enregistrement (console, papier saisi par le bureau, ou mobile).
Textes des CGU et de la notice d'information : **[À COMPLÉTER]**.

## 6. Destinataires

| Destinataire | Données | Motif |
| --- | --- | --- |
| Bureau de l'association (selon le rôle et les permissions, docs/04 §4) | Données de l'association uniquement (isolation par tenant, RLS) | Gestion |
| Membre | Ses propres données, journal public de l'association | Transparence |
| Commissaire aux comptes de l'association | Écritures et audit de l'association | Contrôle |
| Support de la plateforme | Lecture ou intervention **avec consentement du président**, limitée à 24 h, tracée (docs/04 §6) | Assistance |
| Super-administrateur | Données de la plateforme ; accès lecture sans consentement seulement pour incident de sécurité, président notifié | Exploitation, sécurité |
| Agrégateurs SMS | Numéro de téléphone et texte du message | Envoi des SMS — **[À COMPLÉTER : identité, pays de traitement, contrat]** |
| Hébergeur des VPS (Côte d'Ivoire) | Données chiffrées au repos | Hébergement — **[À COMPLÉTER : identité, contrat]** |
| Stockage objet S3 (Côte d'Ivoire) | Pièces jointes, photos, exports, sauvegardes chiffrées | Hébergement — **[À COMPLÉTER]** |
| Autorités | Sur réquisition légale | **[À CONFIRMER JURIDIQUEMENT]** |

## 7. Durées de conservation (docs/03 §10)

| Donnée | Durée | Ensuite |
| --- | --- | --- |
| Écritures financières, reçus, audit | 10 ans après clôture de l'exercice **[À CONFIRMER JURIDIQUEMENT]** | Archivage froid (non livré au MVP) |
| Membres désactivés | 5 ans après désactivation | Anonymisation automatique (RG-MBR-009, purge quotidienne) |
| Codes OTP | 24 h | Suppression |
| Sessions expirées ou révoquées | 90 jours | Suppression |
| Notifications envoyées | 13 mois | Contenu et destinataire effacés, compteurs conservés |
| Exports et rapports générés | 7 jours | Suppression du fichier |
| Demandes d'association rejetées | 365 jours | Suppression |
| Sauvegardes | 90 jours (RNF-011) | Rotation |
| Logs techniques | **[À COMPLÉTER : durée de rétention Loki]** | Suppression |

Les durées réglables sont des paramètres de la plateforme (docs/03 §10, précisions du sprint 8).

## 8. Transferts hors de Côte d'Ivoire

- **Hébergement de production en Côte d'Ivoire** (décision D-002) : base de données, stockage objet, sauvegardes,
  supervision et suivi des erreurs (GlitchTip auto-hébergé). Aucune donnée personnelle réelle hors production ; les
  environnements de développement et de recette (VPS en Europe) n'utilisent que des données fictives.
- Transferts possibles à examiner **[À COMPLÉTER / À CONFIRMER JURIDIQUEMENT]** :
  - agrégateurs SMS s'ils traitent hors de Côte d'Ivoire, et SMS vers des numéros étrangers (membres de la diaspora) ;
  - consultation de ses propres données par un membre de la diaspora depuis l'étranger (application, console) ;
  - publication des applications par les magasins d'applications (aucune donnée personnelle des membres transmise).

## 9. Mesures de sécurité (docs/04)

| Domaine | Mesures |
| --- | --- |
| Accès | Comptes nominatifs sur invitation ; mots de passe forts hachés en argon2id ; TOTP obligatoire pour le bureau sur la console et pour la plateforme ; appareil enregistré par OTP comme second facteur mobile ; verrouillage après 5 échecs ; sessions console expirant après 30 min d'inactivité |
| Habilitations | Permissions par rôle (président, trésorier, secrétaire, commissaire, membre), contrôlées à chaque requête, révocation immédiate |
| Cloisonnement | Isolation des associations par Row-Level Security PostgreSQL, rôle applicatif sans contournement, tests d'isolation automatisés |
| Traçabilité | Journal d'audit chaîné par empreintes SHA-256 (toute modification détectable, vérification `app_verifier_chaine_audit`), écrit dans la même transaction que l'opération |
| Chiffrement | TLS 1.2+ et HSTS ; volumes chiffrés LUKS ; sauvegardes chiffrées (AES-256) ; secret TOTP chiffré (AES-256-GCM) ; base locale de l'application chiffrée (SQLCipher) |
| Intégrité financière | Écritures en ajout seul, annulation par contre-écriture uniquement |
| Minimisation | Téléphones masqués dans les logs, aucun secret journalisé, QR des cartes sans donnée personnelle, exports privés à durée limitée |
| Continuité | Réplica PostgreSQL, sauvegardes continues (RPO ≤ 5 min), test de restauration mensuel chronométré, runbooks (`docs/runbooks/`) |
| Développement | Revue de code obligatoire, CI avec tests, audit des dépendances et scans de sécurité (Trivy), aucune donnée réelle hors production |
| Appareils perdus | Révocation à distance avec effacement de la base locale |

## 10. Droits des personnes

| Droit | Mise en œuvre |
| --- | --- |
| Information | Notice à la première connexion (CGU, traitement des données) ; information des membres sans smartphone par le bureau (consentement papier) **[À COMPLÉTER : texte de la notice]** |
| Accès | Le membre consulte ses données dans l'application ; sur demande, le bureau lui remet une copie |
| Rectification | Par le bureau (console) ; certains champs par le membre depuis l'application |
| Opposition / suppression | Anonymisation irréversible (RG-MBR-009), écritures financières conservées pendant la durée légale |
| Portabilité (association) | Export complet de l'association (ZIP JSON + fichiers + manifeste signé par empreintes) |
| Procédure | [../runbooks/donnees-personnelles.md](../runbooks/donnees-personnelles.md) ; registre des demandes ; délai de réponse **[À CONFIRMER JURIDIQUEMENT]** |
| Contact | **[À COMPLÉTER]** (adresse de contact affichée dans l'application et la console) |

## 11. Violations de données

Procédure : [../runbooks/incident-production.md](../runbooks/incident-production.md) §5. Obligation, délai et
forme de notification à l'ARTCI et aux personnes : **[À CONFIRMER JURIDIQUEMENT]**. Registre des violations :
[registre-traitements.md](registre-traitements.md) §4.

## 12. Pièces à joindre au dossier

- [ ] Formulaire ARTCI officiel rempli **[À COMPLÉTER]**
- [ ] Statuts / RCCM de l'éditeur, pièce d'identité du représentant **[À COMPLÉTER]**
- [ ] CGU, notice d'information, modèle de consentement papier **[À COMPLÉTER]**
- [ ] Contrats : hébergeur, stockage objet, agrégateurs SMS (clauses de confidentialité et de localisation) **[À COMPLÉTER]**
- [ ] Clauses de sous-traitance éditeur ↔ associations **[À COMPLÉTER]**
- [ ] Description des mesures de sécurité (§9, éventuellement annexe technique tirée de docs/04)
- [ ] Registre des traitements ([registre-traitements.md](registre-traitements.md))
- [ ] Preuve de paiement des frais de dossier, le cas échéant **[À CONFIRMER]**

## 13. Suivi

| Étape | Date | Responsable | Statut |
| --- | --- | --- | --- |
| Relecture juridique de la trame | | **[À COMPLÉTER]** | ☐ |
| Dépôt du dossier | | | ☐ |
| Récépissé / autorisation reçue (référence) | | | ☐ |
| Mise en production autorisée | | | ☐ |
