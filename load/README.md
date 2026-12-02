# Tests de charge (E10-01)

Scénarios [k6](https://grafana.com/docs/k6/) de la synchronisation mobile et de la saisie de paiements console,
alignés sur `docs/09-qualite-tests-ci.md` §1 (cible **10× MVP** : 1 000 associations, 200 appareils simultanés ;
**p95 push < 800 ms, 0 erreur 5xx**) et `docs/01-architecture-technique.md` §9.

> **Jamais en production** (D-002). Le script de préparation et les scénarios refusent de tourner si
> `NODE_ENV=production` ou si une URL ressemble à la production (`assoflow.ci`, `prod`). Cibles prévues : `local`,
> `dev`, `staging`. Toutes les données sont fictives (téléphones `+225 01 xx xx xx xx`).

| Fichier                    | Rôle                                                                                                 |
| -------------------------- | ---------------------------------------------------------------------------------------------------- |
| `preparer-donnees.mjs`     | Node : crée associations, présidents, appareils, membres, historique ; produit `donnees/jetons.json` |
| `sync.js`                  | k6 : pull initial, push de lots de paiements, pull incrémental (un VU = un appareil)                 |
| `console-paiements.js`     | k6 : saisie de paiements console à vitesse humaine + listes et tableau de bord (parcours 08 §8-1)    |
| `lib/commun.js`            | k6 : chargement des jetons, garde-fou production, compteur `erreurs_5xx`, UUIDv7                     |
| `donnees/` (non versionné) | `etat.json` (refresh tokens, secrets TOTP des comptes fictifs) et `jetons.json` (jetons d'accès)     |

## 1. Préparer les données

Prérequis : Node ≥ 22.12, API compilée (`pnpm --filter @assoflow/api build`), base **migrée** de l'environnement
visé, accès réseau à cette base (rôle `assoflow_app`).

```bash
# 1 000 associations × 20 membres × 2 paiements (≈ 1 000 appareils enregistrés, 60 000 lignes synchronisables)
DATABASE_APP_URL=postgres://assoflow_app:…@<hôte-staging>:5432/assoflow \
  node load/preparer-donnees.mjs preparer --env staging --associations 1000 --membres 20 --paiements 2 --concurrence 8
```

`preparer` démarre l'API **dans le processus** (`apps/api/dist`, `NODE_ENV=test`, SMS `journal`) pour lire les codes
OTP en mémoire : chaque association reçoit un président (mot de passe défini sans OTP, comme `seed:demo`), un
appareil enregistré (OTP `confirmation_appareil`, préfixe `A01`), des membres et un historique de paiements poussés
par `/v1/sync/push`. Durée indicative : 2 à 5 min pour 1 000 associations (hachage argon2). Pour viser le volume
`seed:charge` de docs/09 (20 000 membres, 400 000 paiements) : `--associations 1000 --membres 20 --paiements 20`.

```bash
# Juste avant CHAQUE exécution k6 : sessions émises par l'API réellement testée
node load/preparer-donnees.mjs jetons --env staging --api https://api.staging.exemple --appareils 200 --console 50
```

`jetons` renouvelle par HTTP les sessions mobiles des appareils (`POST /v1/auth/refresh`, rotation enregistrée dans
`etat.json`) et ouvre des sessions console (mot de passe + TOTP, activé à la première fois). Les jetons d'accès
durent **15 min (mobile) et 10 min (console)** (docs/04 §3) : les scénarios k6 refusent de démarrer si les jetons
expirent avant la fin prévue. Derrière Traefik, la limite « 10 connexions par IP et par minute » (docs/04 §9) impose
`--pause-connexion-ms 6500` pour les sessions console, ou une exécution depuis une IP exemptée.

Ne jamais réutiliser un ancien `etat.json` : le refresh token qu'il contient a tourné et sa réutilisation révoque la
session (détection de réutilisation, docs/04 §3). En cas de doute, relancer `preparer`.

## 2. Exécuter k6

Avec k6 installé (`k6 version` ≥ 0.50) :

```bash
cd load
k6 run -e BASE_URL=https://api.staging.exemple -e PROFIL=fumee sync.js         # câblage : 1 VU, 1 itération
k6 run -e BASE_URL=https://api.staging.exemple sync.js --out json=resultats/sync.json
k6 run -e BASE_URL=https://api.staging.exemple -e TRESORIERS=50 console-paiements.js
```

Sans installation, avec l'image officielle (l'utilisateur courant doit pouvoir lire `donnees/`, créé en mode 600) :

```bash
docker run --rm --user "$(id -u):$(id -g)" --network host -v "$PWD/load":/load -w /load \
  -e BASE_URL=http://localhost:3000 -e PROFIL=fumee grafana/k6:2.4.0 run sync.js
```

Variables :

| Variable                                                        | Défaut                                   | Effet                                                                                    |
| --------------------------------------------------------------- | ---------------------------------------- | ---------------------------------------------------------------------------------------- |
| `BASE_URL`                                                      | `http://localhost:3000`                  | API testée (doit être celle passée à `jetons --api`)                                     |
| `PROFIL`                                                        | `charge`                                 | `fumee` : 1 VU, 1 itération par scénario                                                 |
| `JETONS`                                                        | `../donnees/jetons.json`                 | Fichier de jetons (relatif à `lib/`)                                                     |
| `APPAREILS`                                                     | `200`                                    | `sync.js` : appareils simultanés (palier)                                                |
| `LOT`                                                           | `50`                                     | Paiements par push (docs/01 §9 : p95 mesuré sur des lots de 50)                          |
| `PAUSE_MIN`, `PAUSE_MAX`                                        | `5`, `15`                                | Pause entre deux cycles d'un appareil (s) ; ≥ 2 s pour rester sous 30 push/min (Traefik) |
| `PULL_INITIAL_PAR_MIN`                                          | `30`                                     | Pulls complets depuis zéro par minute (réinstallations)                                  |
| `MONTEE`, `PALIER`                                              | `2m`, `8m` (sync) ; `1m`, `6m` (console) | Durées ; total < durée de vie des jetons                                                 |
| `TRESORIERS`, `PAUSE`                                           | `50`, `20`                               | `console-paiements.js` : VU et secondes par paiement (docs/09 §5)                        |
| `SEUIL_PULL_INCREMENTAL`, `SEUIL_PULL_INITIAL`, `SEUIL_CONSOLE` | `800`, `2000`, `300`                     | Seuils p95 (ms)                                                                          |
| `REJETS_TOLERES`                                                | `0`                                      | Éléments poussés rejetés tolérés                                                         |

## 3. Interpréter

Seuils (k6 sort en code 99 si l'un d'eux est franchi) :

| Seuil                                                                       | Source                 | Nature                                                                               |
| --------------------------------------------------------------------------- | ---------------------- | ------------------------------------------------------------------------------------ |
| `http_req_duration{endpoint:push}` p95 < 800 ms                             | docs/09 §1, docs/01 §9 | **Contractuel**                                                                      |
| `erreurs_5xx` = 0                                                           | docs/09 §1             | **Contractuel** (5xx et erreurs réseau)                                              |
| `push_erreurs_internes` = 0                                                 | docs/05 §11            | **Contractuel** : `ERREUR_INTERNE` est une erreur serveur rendue en `200`            |
| `http_req_duration{endpoint:console}` et `{endpoint:paiement}` p95 < 300 ms | docs/01 §9             | Contractuel (console)                                                                |
| `pull_incremental` p95 < 800 ms, `pull_initial` p95 < 2 s par page          | —                      | Indicatif : pas d'objectif dans le dossier, à fixer après la première mesure         |
| `push_rejets` = 0, `checks` > 99 %                                          | —                      | Cohérence des données générées (un rejet signale un problème de données ou de règle) |

Lecture :

- **p95 push dépassé, CPU de l'API saturé** : chaque élément poussé est traité dans sa propre transaction
  (docs/05 §11) ; le coût croît linéairement avec `LOT`. Comparer `LOT=10` et `LOT=50`, puis profiler l'API.
- **p95 push dépassé, CPU bas** : attente sur la base (pool `pg` de 10 connexions par réplica, verrou par tenant
  sur `associations` et chaîne d'audit) : consulter `pg_stat_activity` (`wait_event`) pendant le palier.
- **5xx** : relier aux logs (`requestId`) et à GlitchTip ; un `deadlock detected` est un défaut bloquant.
- **401 en fin de test** : jetons expirés (palier trop long) ; relancer `jetons`, raccourcir `PALIER`.
- **429** : limites Traefik (docs/04 §9) ; augmenter `PAUSE_MIN` ou tester l'API sans Traefik.
- Conserver pour le compte rendu : sortie de résumé k6, `--out json`, tableaux Grafana (`http_request_duration_seconds`,
  `sync_push_items_total`, CPU/mémoire des services, connexions PostgreSQL) sur la fenêtre du test.

Mesure exploratoire du sprint 8 (poste de développement WSL, une instance de l'API, base locale partagée, build du
30/11) : push de 50 paiements ≈ 1,65 s à 1 appareil (≈ 33 ms par élément), p95 ≈ 4,5 s à 3 appareils ; console
p95 < 100 ms. **Non représentative de staging**, mais elle indique que l'objectif « p95 push < 800 ms » n'est pas
acquis : la campagne de staging doit trancher (optimisation du push ou révision de l'objectif).
