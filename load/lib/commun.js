// Outils partagés des scénarios k6 (E10-01). Exécuté par k6 (goja), pas par Node.
import crypto from 'k6/crypto';
import { SharedArray } from 'k6/data';
import { Counter } from 'k6/metrics';

export const BASE_URL = (__ENV.BASE_URL || 'http://localhost:3000').replace(/\/$/, '');
/** Chemin du fichier produit par `preparer-donnees.mjs jetons`, relatif au dossier load/. */
const FICHIER_JETONS = __ENV.JETONS || '../donnees/jetons.json';

/** Garde-fou : jamais contre la production (D-002), même par erreur de variable. */
const MOTIFS_PRODUCTION = [/assoflow\.ci\b/i, /\bprod(uction)?\b/i, /[-_.]prod[-_.]/i];
if (MOTIFS_PRODUCTION.some((m) => m.test(BASE_URL))) {
  throw new Error(`BASE_URL=${BASE_URL} ressemble à la production : test de charge refusé.`);
}

function lireJetons() {
  try {
    return JSON.parse(open(FICHIER_JETONS));
  } catch (e) {
    throw new Error(
      `Fichier de jetons illisible (${FICHIER_JETONS}) : lancez « node load/preparer-donnees.mjs jetons … » (${e})`,
    );
  }
}

export const appareils = new SharedArray('appareils', () => lireJetons().appareils || []);
export const comptesConsole = new SharedArray('console', () => lireJetons().console || []);

/** Erreurs serveur : le seuil de docs/09 §1 est « 0 erreur 5xx ». */
export const erreurs5xx = new Counter('erreurs_5xx');

export function compterErreurServeur(reponse) {
  if (reponse.status >= 500 || reponse.status === 0)
    erreurs5xx.add(1, { url: reponse.request.url.split('?')[0] });
}

export function entetes(jeton) {
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${jeton}`,
    'Accept-Encoding': 'gzip, br',
    'User-Agent': 'assoflow-charge-k6/1.0',
  };
}

/** UUIDv7 (identifiants générés par l'appareil, docs/05 §1). */
export function uuidv7() {
  const o = new Uint8Array(crypto.randomBytes(16));
  let ms = Date.now();
  for (let i = 5; i >= 0; i--) {
    o[i] = ms % 256;
    ms = Math.floor(ms / 256);
  }
  o[6] = (o[6] & 0x0f) | 0x70;
  o[8] = (o[8] & 0x3f) | 0x80;
  let h = '';
  for (let i = 0; i < 16; i++) h += (o[i] < 16 ? '0' : '') + o[i].toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function auHasard(tableau) {
  return tableau[Math.floor(Math.random() * tableau.length)];
}

/** Montant réaliste de cotisation (500 à 10 000 FCFA, multiples de 500), entier (D-007). */
export function montantFictif() {
  return 500 * (1 + Math.floor(Math.random() * 20));
}

/** Refuse de démarrer si les jetons expirent avant la fin prévue du test (sinon : flot de 401 trompeur). */
export function verifierValidite(liste, dureeSecondes, libelle) {
  if (liste.length === 0) throw new Error(`Aucun ${libelle} dans le fichier de jetons.`);
  const premiere = liste.reduce((min, x) => (x.expireLe < min ? x.expireLe : min), liste[0].expireLe);
  const reste = (Date.parse(premiere) - Date.now()) / 1000;
  if (reste < dureeSecondes) {
    throw new Error(
      `Jetons ${libelle} valables encore ${Math.round(reste)} s, test prévu ${dureeSecondes} s : ` +
        'relancez « preparer-donnees.mjs jetons » juste avant k6.',
    );
  }
}

/** Durée totale (s) d'une liste d'étapes k6 `{ duration: '2m' }`. */
export function dureeEtapes(etapes) {
  const unites = { s: 1, m: 60, h: 3600 };
  return etapes.reduce((t, e) => {
    const m = /^(\d+)([smh])$/.exec(e.duration);
    return t + (m ? Number(m[1]) * unites[m[2]] : 0);
  }, 0);
}
