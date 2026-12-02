// Test de charge de la saisie de paiements depuis la console (E10-01, parcours critique 1 de docs/08 §8).
//
// Chaque VU est un trésorier connecté à la console (session console + TOTP ouverte par
// `preparer-donnees.mjs jetons`) qui enchaîne : saisie d'un paiement → liste des paiements → recherche de
// membres → tableau de bord, à vitesse humaine (20 s par paiement, docs/09 §5).
//
// Profils (PROFIL) : `fumee` (1 VU, 1 itération) ; `charge` (défaut). Voir load/README.md.
import { check, sleep } from 'k6';
import exec from 'k6/execution';
import http from 'k6/http';
import {
  auHasard,
  BASE_URL,
  comptesConsole,
  compterErreurServeur,
  dureeEtapes,
  entetes,
  montantFictif,
  uuidv7,
  verifierValidite,
} from './lib/commun.js';

const PROFIL = __ENV.PROFIL || 'charge';
const VUS = Number(__ENV.TRESORIERS || 50);
const PAUSE = Number(__ENV.PAUSE || 20);

const ETAPES = [
  { duration: __ENV.MONTEE || '1m', target: VUS },
  { duration: __ENV.PALIER || '6m', target: VUS },
  { duration: '30s', target: 0 },
];

export const options = {
  scenarios:
    PROFIL === 'fumee'
      ? { tresoriers: { executor: 'per-vu-iterations', vus: 1, iterations: 1 } }
      : { tresoriers: { executor: 'ramping-vus', startVUs: 0, stages: ETAPES, gracefulRampDown: '20s' } },
  setupTimeout: '30s',
  thresholds: {
    // docs/01 §9 : p95 latence serveur des endpoints console < 300 ms ; docs/09 §1 : 0 erreur 5xx.
    'http_req_duration{endpoint:console}': [`p(95)<${__ENV.SEUIL_CONSOLE || 300}`],
    'http_req_duration{endpoint:paiement}': [`p(95)<${__ENV.SEUIL_CONSOLE || 300}`],
    erreurs_5xx: ['count==0'],
    checks: ['rate>0.99'],
  },
  summaryTrendStats: ['avg', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
};

export function setup() {
  verifierValidite(comptesConsole, PROFIL === 'fumee' ? 60 : dureeEtapes(ETAPES) + 30, 'sessions console');
}

function lire(chemin, jeton, nom) {
  const r = http.get(`${BASE_URL}${chemin}`, {
    headers: entetes(jeton),
    tags: { endpoint: 'console', name: nom },
  });
  compterErreurServeur(r);
  check(r, { [`${nom} : 200`]: (x) => x.status === 200 });
  return r;
}

export default function () {
  const t = comptesConsole[(exec.vu.idInTest - 1) % comptesConsole.length];

  const r = http.post(
    `${BASE_URL}/v1/paiements`,
    JSON.stringify({
      id: uuidv7(),
      membreId: auHasard(t.membreIds),
      montant: montantFictif(),
      mode: 'especes',
      compteId: t.compteId,
      datePaiement: new Date().toISOString(),
    }),
    { headers: entetes(t.accessToken), tags: { endpoint: 'paiement', name: 'POST /v1/paiements' } },
  );
  compterErreurServeur(r);
  check(r, {
    'paiement : 201': (x) => x.status === 201,
    'paiement : reçu numéroté': (x) => x.status === 201 && Boolean(x.json('numeroRecu')),
  });

  lire('/v1/paiements?limite=20', t.accessToken, 'GET /v1/paiements');
  lire('/v1/membres?limite=20&q=Membre', t.accessToken, 'GET /v1/membres');
  lire('/v1/tableau-de-bord', t.accessToken, 'GET /v1/tableau-de-bord');

  sleep(PROFIL === 'fumee' ? 0 : PAUSE * (0.75 + Math.random() * 0.5));
}
