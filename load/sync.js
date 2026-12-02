// Test de charge de la synchronisation mobile (E10-01, docs/05, docs/09 §1).
//
// Scénarios :
//   appareils     : chaque VU est un appareil de trésorier (un par association) : pull initial à la première
//                   itération, puis en boucle push d'un lot de paiements → pull incrémental → pause.
//   pull_initial  : réinstallations / nouveaux appareils : pull complet depuis le curseur 0 (pages enchaînées),
//                   à débit constant.
//
// Profils (PROFIL) : `fumee` (1 VU, 1 itération par scénario, vérifie le câblage) ; `charge` (défaut : cible
// 10× MVP, 200 appareils simultanés). Voir load/README.md pour les variables.
import { check, sleep } from 'k6';
import exec from 'k6/execution';
import http from 'k6/http';
import { Counter } from 'k6/metrics';
import {
  appareils,
  auHasard,
  BASE_URL,
  compterErreurServeur,
  dureeEtapes,
  entetes,
  montantFictif,
  uuidv7,
  verifierValidite,
} from './lib/commun.js';

const PROFIL = __ENV.PROFIL || 'charge';
const VUS = Number(__ENV.APPAREILS || 200);
const LOT = Number(__ENV.LOT || 50); // docs/01 §9 : p95 push mesuré sur des lots de 50
const PAUSE_MIN = Number(__ENV.PAUSE_MIN || 5);
const PAUSE_MAX = Number(__ENV.PAUSE_MAX || 15);
const PULL_INITIAL_PAR_MIN = Number(__ENV.PULL_INITIAL_PAR_MIN || 30);
const VERSION_SCHEMA = Number(__ENV.VERSION_SCHEMA || 1);
const VERSION_APP = __ENV.VERSION_APP || '1.0.0';
const MAX_PAGES = 50;

const ETAPES = [
  { duration: __ENV.MONTEE || '2m', target: VUS },
  { duration: __ENV.PALIER || '8m', target: VUS },
  { duration: '1m', target: 0 },
];
const DUREE_PALIER = dureeEtapes(ETAPES);

const scenarios =
  PROFIL === 'fumee'
    ? {
        appareils: { executor: 'per-vu-iterations', vus: 1, iterations: 1, exec: 'appareil' },
        pull_initial: { executor: 'per-vu-iterations', vus: 1, iterations: 1, exec: 'pullInitial' },
      }
    : {
        appareils: {
          executor: 'ramping-vus',
          startVUs: 0,
          stages: ETAPES,
          exec: 'appareil',
          gracefulRampDown: '30s',
        },
        pull_initial: {
          executor: 'constant-arrival-rate',
          rate: PULL_INITIAL_PAR_MIN,
          timeUnit: '1m',
          duration: `${DUREE_PALIER - 60}s`,
          preAllocatedVUs: 10,
          maxVUs: 50,
          exec: 'pullInitial',
        },
      };

export const options = {
  scenarios,
  setupTimeout: '30s',
  thresholds: {
    // Seuils contractuels (docs/09 §1, docs/01 §9).
    'http_req_duration{endpoint:push}': ['p(95)<800'],
    erreurs_5xx: ['count==0'],
    push_erreurs_internes: ['count==0'],
    // Seuils indicatifs (pas d'objectif chiffré dans le dossier) : à ajuster après la première mesure.
    'http_req_duration{endpoint:pull_incremental}': [`p(95)<${__ENV.SEUIL_PULL_INCREMENTAL || 800}`],
    'http_req_duration{endpoint:pull_initial}': [`p(95)<${__ENV.SEUIL_PULL_INITIAL || 2000}`],
    'checks{scenario:appareils}': ['rate>0.99'],
    push_rejets: [`count<=${__ENV.REJETS_TOLERES || 0}`],
  },
  summaryTrendStats: ['avg', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
};

const pushRejets = new Counter('push_rejets');
const pushErreursInternes = new Counter('push_erreurs_internes');
const pushElements = new Counter('push_elements');

export function setup() {
  verifierValidite(appareils, PROFIL === 'fumee' ? 60 : DUREE_PALIER + 60, 'appareils');
  if (PROFIL !== 'fumee' && appareils.length < VUS) {
    console.warn(`${appareils.length} appareils pour ${VUS} VU : plusieurs VU partageront un appareil.`);
  }
}

function tirer(appareil, curseur, endpoint) {
  const r = http.post(
    `${BASE_URL}/v1/sync/pull`,
    JSON.stringify({ curseur, versionSchema: VERSION_SCHEMA, versionApp: VERSION_APP }),
    { headers: entetes(appareil.accessToken), tags: { endpoint, name: 'POST /v1/sync/pull' } },
  );
  compterErreurServeur(r);
  const ok = check(r, { [`${endpoint} : 200`]: (x) => x.status === 200 });
  return ok ? r.json() : null;
}

/** Pull enchaîné jusqu'à `complet` ; renvoie le curseur final (ou null en cas d'échec). */
function pullComplet(appareil, curseur, endpoint) {
  for (let page = 0; page < MAX_PAGES; page++) {
    const corps = tirer(appareil, curseur, endpoint);
    if (!corps) return null;
    curseur = corps.curseur;
    if (corps.complet) return curseur;
  }
  return curseur;
}

// État propre à chaque VU (chaque VU = un appareil).
let curseurVu = null;

export function appareil() {
  const a = appareils[(exec.vu.idInTest - 1) % appareils.length];
  if (curseurVu === null) {
    curseurVu = pullComplet(a, 0, 'pull_initial');
    if (curseurVu === null) {
      sleep(PAUSE_MIN);
      return;
    }
  }

  const paiements = [];
  for (let i = 0; i < LOT; i++) {
    paiements.push({
      id: uuidv7(),
      membre_id: auHasard(a.membreIds),
      montant: montantFictif(),
      mode: 'especes',
      compte_id: a.compteId,
      date_paiement: Date.now() - Math.floor(Math.random() * 3600 * 1000),
      // Préfixe de l'appareil exigé (RG-NUM-003) ; compteur de 1 à 9 chiffres (NUMERO_PROVISOIRE).
      numero_recu_provisoire: `${a.prefixeRecu}-${1 + Math.floor(Math.random() * 999_999_998)}`,
      campagne_id: null,
    });
  }
  const r = http.post(
    `${BASE_URL}/v1/sync/push`,
    JSON.stringify({
      curseurBase: curseurVu,
      versionSchema: VERSION_SCHEMA,
      versionApp: VERSION_APP,
      changes: { paiements: { created: paiements, updated: [], deleted: [] } },
    }),
    { headers: entetes(a.accessToken), tags: { endpoint: 'push', name: 'POST /v1/sync/push' } },
  );
  compterErreurServeur(r);
  const corps = r.status === 200 ? r.json() : null;
  check(r, {
    'push : 200': (x) => x.status === 200,
    'push : un résultat par élément': () => corps !== null && corps.resultats.length === LOT,
  });
  if (corps) {
    pushElements.add(corps.resultats.length);
    for (const res of corps.resultats) {
      if (res.statut === 'rejete') {
        pushRejets.add(1, { code: res.code });
        // Erreur inattendue côté serveur masquée en 200 (docs/05 §11) : comptée comme une erreur serveur.
        if (res.code === 'ERREUR_INTERNE') pushErreursInternes.add(1);
      }
    }
  }

  const suite = pullComplet(a, curseurVu, 'pull_incremental');
  if (suite !== null) curseurVu = suite;

  sleep(PAUSE_MIN + Math.random() * Math.max(0, PAUSE_MAX - PAUSE_MIN));
}

export function pullInitial() {
  pullComplet(auHasard(appareils), 0, 'pull_initial');
}
