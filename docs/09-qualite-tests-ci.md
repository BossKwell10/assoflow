# 09 — Qualité, tests et CI/CD

## 1. Stratégie de test

| Niveau | Outil | Portée | Seuil |
| --- | --- | --- | --- |
| Unitaire | Vitest | Règles pures : imputation (RG-COT-020/021), génération d'échéancier (RG-COT-011), calcul de validations requises, formatage, numérotation | 90 % de lignes sur `modules/*/domain` |
| Intégration backend | Vitest + Testcontainers (PostgreSQL 17, Redis 7) | Services + base réelle avec RLS, triggers, transactions ; un test par règle `RG-xxx` (nom du test = identifiant) | Toutes les règles `RG` couvertes |
| Contrat API | Test de conformité : chaque route NestJS ↔ opération `openapi.yaml` (méthode, chemin, statuts, schéma de réponse validé avec Ajv sur les tests d'intégration) | Backend | 100 % des opérations |
| Isolation multi-tenant | `isolation.spec.ts` : pour chaque opération, jeton du tenant B sur ressource du tenant A → 404 ; écriture croisée → refus | Backend | 100 % des opérations avec `{id}` |
| Sync | Scénarios de 05-synchronisation §10 (rejeu, concurrence, dépendances rejetées, longue période hors ligne) | Backend | Tous |
| Composants console | Vitest + Testing Library + MSW | Formulaires, affichage selon permissions, mapping d'erreurs | Composants partagés 80 % |
| Bout en bout | Playwright sur staging | Parcours critiques de 08 §8 | Tous verts avant mise en production |
| Charge | k6 | Sync push/pull à 10× la cible MVP (1 000 associations simulées, 200 appareils simultanés) | p95 push < 800 ms, 0 erreur 5xx |
| Sécurité | `pnpm audit`, Trivy (images), Semgrep (règles OWASP), ZAP baseline sur staging | Tous | Aucune vulnérabilité critique/haute non traitée |
| Restauration | Job mensuel : restauration pgBackRest dans un environnement jetable + comptages + vérification chaîne d'audit | Infra | Durée mesurée ≤ RTO |

### Jeux de données

- `seed:demo` : 2 associations réalistes (noms fictifs) et 1 association suspendue, environ 300 membres,
  campagnes mensuelle, exceptionnelle et annuelle, 6 mois d'historique ; un compte par rôle, voir README
  (« Jeu de démonstration »). Données créées par les services de l'API (RLS, audit chaîné intact).
- `seed:charge` : 100 associations, 20 000 membres, 400 000 paiements (staging, tests de charge).
- Aucune donnée réelle hors production (D-002). Générateur de noms et de téléphones fictifs (`+225 01 00 00 00 xx` pour les comptes,
  `+225 01 98/99 xx xx xx` pour les membres du jeu de démo).

## 2. Règles de code

- TypeScript `strict`, ESLint (dont règle interdisant l'import de `users`/`sessions`/`otp_codes` hors module `auth`,
  et l'accès direct à `db` hors `TenantContext`), Prettier.
- Montants : type `Montant` (alias `bigint` côté serveur, `number` entier côté JSON) ; lint interdisant `parseFloat`
  et `toFixed` dans les modules financiers.
- Pas de logique métier dans les contrôleurs : contrôleur → service → repository.
- Chaque règle `RG-xxx` implémentée porte un commentaire `// RG-xxx` à l'endroit de l'implémentation.
- Commits : Conventional Commits ; pull request obligatoire, 1 relecture minimum, 2 pour `packages/db/migrations`,
  `modules/auth`, `modules/sync`, `modules/tresorerie`.

## 3. Pipeline CI/CD (GitHub Actions)

Le dépôt est hébergé sur GitHub (dépôt privé). Le pipeline de référence est `.github/workflows/ci.yml` :

| Job | Déclencheur | Contenu |
| --- | --- | --- |
| `verifier` | chaque push et pull request | install figée, Prettier, migrations sur PostgreSQL 17 vierge (deux fois, pour l'idempotence), lint, typecheck, tests (dont intégration RLS), build |
| `images` | push sur `main` et tags `v*` | build des images `api` et `console`, publication sur GitHub Container Registry (`ghcr.io/<owner>/assoflow/<app>`), tags SHA court et version, scan Trivy (HIGH/CRITICAL bloquants) |
| `dependances` (`securite.yml`) | mêmes déclencheurs + lundi 04:30 UTC + manuel | `pnpm audit --prod --audit-level high` (bloquant) ; audit de toutes les dépendances pour information |
| `trivy` (`securite.yml`) | idem | Trivy `fs` du dépôt : dépendances, configuration (Dockerfile, IaC), secrets ; HIGH/CRITICAL corrigeables bloquants |
| `deployer_*` | à ajouter avec l'infrastructure | dev automatique sur `main`, staging sur tag `vX.Y.Z-rcN`, production manuelle (environnement GitHub protégé avec approbation) sur tag `vX.Y.Z` |

Le déploiement exécute `infra/deploy.sh <env> <version>` : migration one-shot, puis
`docker service update --image … --update-failure-action rollback` sur `api` puis `worker`, et vérification de
`/health/ready`. Toutes les images (node, postgres, nginx, trivy) sont épinglées par version ; Dependabot propose
les mises à jour (`.github/dependabot.yml`).

## 4. Définition de « terminé »

Une story est terminée quand :

- [ ] le code et les tests sont fusionnés sur `main`, pipeline vert ;
- [ ] chaque règle `RG` concernée a son test d'intégration nommé par son identifiant ;
- [ ] `openapi.yaml` est à jour et le client console régénéré ;
- [ ] les écritures sensibles sont tracées dans l'audit (vérifié par test) ;
- [ ] le test d'isolation couvre les nouveaux endpoints ;
- [ ] les textes de la console sont dans `fr.json` ; les états vide, chargement, erreur sont traités ;
- [ ] les métriques et logs utiles sont présents (sans donnée personnelle en clair) ;
- [ ] la documentation de ce dossier est mise à jour si une règle ou un contrat a changé ;
- [ ] démontrée sur l'environnement dev.

## 5. Critères d'acceptation du cahier → preuves

| Critère (cahier §12) | Preuve automatisée |
| --- | --- |
| 1. 20 cotisations en moins de 10 min | Playwright A12 chronométré (saisie simulée à vitesse humaine : 20 s par paiement) + test mobile équivalent |
| 2. Reçu SMS en moins d'1 min | Métrique `notification_delai_envoi_seconds` p95 < 10 s en staging ; mesure de remise sur le pilote |
| 3. Président valide une dépense sur téléphone | Test e2e mobile (hors de ce dossier) + test API `POST /depenses/{id}/decision` |
| 4. Commissaire consulte l'audit complet | Test permissions `audit.lire` + export |
| 5. 100 % hors ligne pour la caisse | Tests mobile en mode avion + tests sync §10 |
| 6. Créer une association en 5 min | Playwright P4 |
| 7. Toutes les exigences Must couvertes et testées | Matrice de traçabilité générée depuis 10-backlog-mvp (RF → story → tests) |

## 6. Outillage de durcissement (sprint 8, E10)

Au sprint 8, les outils sont livrés ; les campagnes sur les VPS réels (charge sur staging, restauration en
environnement jetable en Côte d'Ivoire), la recette avec les pilotes et le dépôt ARTCI restent à mener par l'équipe.

| Story | Outil | Lancer | État |
| --- | --- | --- | --- |
| E10-01 Charge | `load/` : `preparer-donnees.mjs` (données fictives + jetons, refuse la production), scénarios k6 `sync.js` (pull initial, push de lots de 50, pull incrémental) et `console-paiements.js` ; seuils k6 = p95 push < 800 ms, 0 erreur 5xx, 0 `ERREUR_INTERNE` | `load/README.md` | Fumée k6 vérifiée en local ; campagne 10× sur staging **à faire** |
| E10-02 Sécurité | Workflow `.github/workflows/securite.yml` (§3) | automatique ; local : `pnpm audit --prod --audit-level high`, `docker run --rm -v "$PWD":/src aquasec/trivy:0.77.0 fs --scanners vuln,secret,misconfig --severity HIGH,CRITICAL --skip-dirs '**/node_modules' /src` | En place ; Semgrep et ZAP baseline **non livrés** |
| E10-03 Restauration | `infra/backup/test-restauration.sh` (+ `Dockerfile.restauration`, `pgbackrest.conf.exemple`) : restauration pgBackRest dans un conteneur jetable, durée vs RTO, comptages, chaînes d'audit (`app_verifier_chaine_audit`, migration 0012) ; runbooks `docs/runbooks/` | `docs/runbooks/restauration.md` §3 | Validé sur un dépôt local (dernier état, PITR, falsification détectée) ; job mensuel sur l'infrastructure **à planifier** |
| E10-06 Recette | `docs/recette/cahier-recette-pilotes.md` (parcours 08 §8, critères §5, hors ligne, colonnes résultat / anomalie / décision) | avec les pilotes | **À mener** |
| E10-07 ARTCI | `docs/artci/` : trame de déclaration et registre (champs à compléter, qualifications à confirmer juridiquement) | — | **Relecture juridique et dépôt à faire** |

Résultats du sprint 8 (poste de développement, à refaire sur staging) :

- `pnpm audit --prod` : aucune vulnérabilité haute ; 1 modérée (`uuid` < 11.1.1 via `exceljs`, correction = montée
  majeure non compatible, à suivre avec `exceljs`). Toutes dépendances : 1 critique de développement
  (`cross-spawn` 7.0.6 via ESLint) corrigée par `overrides` dans `pnpm-workspace.yaml` (7.1.2).
- Trivy `fs` (0.77.0) : 0 vulnérabilité, 0 secret, 0 mauvaise configuration HIGH/CRITICAL.
- k6 en local (une instance de l'API, base partagée) : push de 50 paiements ≈ 1,65 s (≈ 33 ms par élément),
  p95 ≈ 4,5 s à 3 appareils ; console p95 < 100 ms. **L'objectif « p95 push < 800 ms » n'est pas acquis** : la
  campagne sur staging doit le confirmer ou l'infirmer (piste : traitement par élément en transaction séparée,
  docs/05 §11).
