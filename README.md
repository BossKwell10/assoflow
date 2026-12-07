# AssoFlow CI

Gestion des associations et mutuelles de développement villageois (Côte d'Ivoire) : backend (API + workers) et console web.
L'application mobile offline-first viendra dans `apps/mobile`.

> Dépôt privé. Les spécifications de référence sont dans [`docs/`](docs/README.md).

## Contenu

| Dossier              | Rôle                                                                                             |
| -------------------- | ------------------------------------------------------------------------------------------------ |
| `apps/api`           | NestJS 12 + Fastify : API REST `/v1`, worker (`APP_ROLE=worker`)                                 |
| `apps/console`       | React 19 + Vite + Mantine : console association et plateforme                                    |
| `packages/contracts` | Schémas Zod, permissions, codes d'erreur partagés                                                |
| `packages/db`        | Migrations SQL (PostgreSQL 17, RLS) et script de migration                                       |
| `docs/`              | Dossier de développement : architecture, données, règles, API (`openapi.yaml`), console, backlog |
| `infra/`             | Infrastructure locale, test de restauration pgBackRest (production : Ansible + Swarm, à venir)   |
| `load/`              | Tests de charge k6 (synchronisation, saisie console) et préparation des données fictives         |

## Démarrer en local

Prérequis : Node ≥ 22.12 (24 recommandé, voir `.nvmrc`), pnpm 10 (`corepack enable`), Docker.

```bash
cp .env.example .env
pnpm install
pnpm infra:up                     # PostgreSQL 17 + Redis 7
DATABASE_URL=postgres://assoflow_owner:assoflow@localhost:5432/assoflow pnpm db:migrate
pnpm build
pnpm dev                          # API sur :3000, console sur :5173
```

- Santé : `GET http://localhost:3000/health/ready`
- Console : http://localhost:5173

### Jeu de démonstration

Pour tester la console à la main avec des données réalistes et fictives (docs/09 §1) :

```bash
pnpm --filter @assoflow/api seed:demo
```

- Environ 1 minute : 3 associations, 295 membres, 6 mois de cotisations et de paiements, trésorerie, dépenses à
  chaque étape de validation, réunions, documents, tickets et une demande d'association en attente.
- Relançable : une association déjà peuplée n'est pas modifiée. Pour repartir de zéro, recréer la base puis
  `pnpm db:migrate`. Refusé si `NODE_ENV=production`.
- Mot de passe de tous les comptes : `Demo-AssoFlow-2026` (ou `SEED_MOT_DE_PASSE`).
- TOTP : si `FIELD_ENCRYPTION_KEY` et `OTP_PEPPER` sont définis dans `.env` (par exemple
  `FIELD_ENCRYPTION_KEY=$(openssl rand -base64 32)`), tous les comptes partagent le secret
  `IFZXG32GNRXXOLKEMVWW6LKUJ5KFAIJB`, à saisir une fois dans l'application d'authentification. Sans ces clés, l'API en
  génère de nouvelles à chaque démarrage et chaque compte active son TOTP à la première connexion.
- Codes de secours (avec ces mêmes clés), communs à tous les comptes : `secur-aaaaa`, `secur-bbbbb`, `secur-ccccc`,
  `secur-ddddd`, `secur-eeeee`, `secur-fffff`, `secur-ggggg`, `secur-hhhhh`, `secur-jjjjj`, `secur-kkkkk`. Chacun ne
  sert qu'une fois par compte ; relancer `pnpm --filter @assoflow/api seed:demo` les restaure tous.

| Téléphone           | Compte                                    | À tester                                                                           |
| ------------------- | ----------------------------------------- | ---------------------------------------------------------------------------------- |
| +225 01 00 00 00 01 | Président, Mutuelle de Kossou (A)         | Association riche : membres, familles, cotisations, retards, dépenses à valider    |
| +225 01 00 00 00 02 | Trésorière (A)                            | Encaissements, dépenses ; pas de décision sur ses propres dépenses                 |
| +225 01 00 00 00 03 | Secrétaire (A)                            | Permissions réduites                                                               |
| +225 01 00 00 00 04 | Commissaire (A)                           | Compte verrouillé 30 jours (423), déverrouillage par le président ou la plateforme |
| +225 01 00 00 00 11 | Présidente de Gbolou (B) et agent support | Bascule entre l'espace plateforme et l'association                                 |
| +225 01 00 00 00 12 | Trésorier (B)                             | Petite association, cotisation annuelle                                            |
| +225 01 00 00 00 21 | Super administrateur                      | Espace plateforme complet, association suspendue (C), demande en attente           |
| +225 01 00 00 00 22 | Agent support                             | Espace plateforme restreint, tickets                                               |

Les dates métier (paiements, dépenses, adhésions, réunions) couvrent les 6 derniers mois, mais les horodatages
d'enregistrement et l'audit sont ceux du jour du seed : les indicateurs « 30 derniers jours » de la plateforme et le
compteur de SMS du mois comptent donc tout l'historique.

## Vérifications

```bash
pnpm lint && pnpm typecheck && pnpm test
```

Les tests d'intégration (isolation RLS, tables en ajout seul, chaîne d'audit) tournent quand `DATABASE_URL`
(propriétaire) et `DATABASE_APP_URL` (rôle `assoflow_app`) pointent vers une base migrée ; sinon ils sont ignorés.

## Règles du dépôt

- Branche `main` protégée ; tout passe par une pull request avec CI verte (`.github/workflows/ci.yml`).
- Commits au format Conventional Commits.
- Définition de « terminé » : `docs/09-qualite-tests-ci.md` §4.
- Aucun secret dans le dépôt ; aucune donnée réelle hors production.
