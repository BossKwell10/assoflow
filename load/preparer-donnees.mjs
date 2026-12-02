#!/usr/bin/env node
/**
 * Préparation des données du test de charge (E10-01, docs/09 §1) — environnements de TEST uniquement.
 *
 * Deux commandes :
 *
 *   preparer  Crée N associations fictives (président, appareil enregistré, membres, paiements d'historique)
 *             directement dans la base visée, en démarrant l'API EN PROCESSUS (apps/api/dist) avec
 *             NODE_ENV=test et le fournisseur SMS `journal` : les codes OTP sont lus en mémoire, aucun SMS
 *             n'est envoyé. Écrit l'état (secrets des comptes fictifs) dans <sortie>/etat.json.
 *
 *   jetons    Contre l'API HTTP réellement testée (--api) : renouvelle les sessions mobiles des appareils
 *             (refresh → jeton portant `dev`) et ouvre des sessions console (mot de passe + TOTP) pour les
 *             présidents. Écrit <sortie>/jetons.json, lu par k6. À relancer avant CHAQUE exécution k6
 *             (jetons d'accès : 15 min mobile, 10 min console — docs/04 §3).
 *
 * Garde-fous : refus si NODE_ENV=production, si une URL ressemble à la production (assoflow.ci, « prod »),
 * ou si --env n'est pas local, dev ou staging. Données 100 % fictives (D-002) : téléphones +225 01 xx xx xx xx.
 *
 * Usage : voir load/README.md.
 */
import { createHmac, randomInt, randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const ICI = path.dirname(fileURLToPath(import.meta.url));
const RACINE = path.resolve(ICI, '..');
const DIST_API = path.join(RACINE, 'apps/api/dist');

const ENVIRONNEMENTS_AUTORISES = ['local', 'dev', 'staging'];
/** Motifs d'URL ou de nom d'hôte considérés comme de la production : refus systématique. */
const MOTIFS_PRODUCTION = [/assoflow\.ci\b/i, /\bprod(uction)?\b/i, /[-_.]prod[-_.]/i];
const MOT_DE_PASSE = 'Charge-AssoFlow-2027!';
const VERSION_APP = '1.0.0';

// ---------------------------------------------------------------------------------------------------------------
// Arguments et garde-fous
// ---------------------------------------------------------------------------------------------------------------

const { positionals, values: opt } = parseArgs({
  allowPositionals: true,
  options: {
    env: { type: 'string' },
    sortie: { type: 'string', default: path.join(ICI, 'donnees') },
    associations: { type: 'string', default: '1000' },
    membres: { type: 'string', default: '20' },
    paiements: { type: 'string', default: '2' },
    concurrence: { type: 'string', default: '4' },
    api: { type: 'string', default: 'http://localhost:3000' },
    appareils: { type: 'string', default: '200' },
    console: { type: 'string', default: '20' },
    'pause-connexion-ms': { type: 'string', default: '0' },
    aide: { type: 'boolean', short: 'h', default: false },
  },
});

const commande = positionals[0];
if (opt.aide || !['preparer', 'jetons'].includes(commande)) {
  console.log(`Usage :
  node load/preparer-donnees.mjs preparer --env <local|dev|staging> [--associations 1000] [--membres 20]
                                          [--paiements 2] [--concurrence 4] [--sortie load/donnees]
  node load/preparer-donnees.mjs jetons   --env <local|dev|staging> --api <url> [--appareils 200]
                                          [--console 20] [--pause-connexion-ms 0] [--sortie load/donnees]
Variables (preparer) : DATABASE_APP_URL (rôle assoflow_app de la base visée) ; NODE_ENV ≠ production.`);
  process.exit(commande || opt.aide ? 0 : 1);
}

function entier(nom, min, max) {
  const v = Number(opt[nom]);
  if (!Number.isInteger(v) || v < min || v > max) arreter(`--${nom} : entier entre ${min} et ${max} attendu`);
  return v;
}

function arreter(message) {
  console.error(`✖ ${message}`);
  process.exit(1);
}

function ressembleAProduction(valeur) {
  return typeof valeur === 'string' && MOTIFS_PRODUCTION.some((m) => m.test(valeur));
}

function verifierEnvironnement(urls) {
  if (process.env.NODE_ENV === 'production')
    arreter('NODE_ENV=production : préparation de charge interdite.');
  if (!ENVIRONNEMENTS_AUTORISES.includes(opt.env)) {
    arreter(`--env obligatoire (${ENVIRONNEMENTS_AUTORISES.join(', ')}) : jamais en production (D-002).`);
  }
  for (const [nom, url] of Object.entries(urls)) {
    if (ressembleAProduction(url)) arreter(`${nom} ressemble à une URL de production : refus.`);
  }
}

const ETAT = path.join(opt.sortie, 'etat.json');
const JETONS = path.join(opt.sortie, 'jetons.json');

async function ecrireJson(fichier, donnees) {
  await mkdir(path.dirname(fichier), { recursive: true });
  const temporaire = `${fichier}.tmp`;
  await writeFile(temporaire, JSON.stringify(donnees, null, 1), { mode: 0o600 });
  await rename(temporaire, fichier);
}

// ---------------------------------------------------------------------------------------------------------------
// Outils
// ---------------------------------------------------------------------------------------------------------------

/** UUIDv7 (identifiants générés par l'appareil, docs/05 §1). */
function uuidv7() {
  const o = randomBytes(16);
  const ms = BigInt(Date.now());
  for (let i = 0; i < 6; i++) o[i] = Number((ms >> BigInt(8 * (5 - i))) & 0xffn);
  o[6] = (o[6] & 0x0f) | 0x70;
  o[8] = (o[8] & 0x3f) | 0x80;
  const h = o.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

const telephonesUtilises = new Set();
/** Téléphone fictif +225 01 xx xx xx xx (docs/09 §1), unique dans l'exécution. */
function telephoneFictif() {
  for (;;) {
    const t = `+22501${String(randomInt(0, 100_000_000)).padStart(8, '0')}`;
    if (!telephonesUtilises.has(t)) {
      telephonesUtilises.add(t);
      return t;
    }
  }
}

/** TOTP RFC 6238 (HMAC-SHA1, 6 chiffres, 30 s), identique à apps/api/src/modules/auth/domain/totp.ts. */
function totp(secretBase32, instantMs = Date.now()) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0;
  let valeur = 0;
  const octets = [];
  for (const c of secretBase32.replace(/[\s=-]/g, '').toUpperCase()) {
    valeur = (valeur << 5) | alphabet.indexOf(c);
    bits += 5;
    if (bits >= 8) {
      octets.push((valeur >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  const compteur = Buffer.alloc(8);
  compteur.writeBigUInt64BE(BigInt(Math.floor(instantMs / 30_000)));
  const h = createHmac('sha1', Buffer.from(octets)).update(compteur).digest();
  const d = h[h.length - 1] & 0x0f;
  const n = ((h[d] & 0x7f) << 24) | (h[d + 1] << 16) | (h[d + 2] << 8) | h[d + 3];
  return String(n % 1_000_000).padStart(6, '0');
}

/** Exécute `tache` sur chaque élément avec au plus `n` tâches simultanées. */
async function enParallele(elements, n, tache) {
  let suivant = 0;
  const resultats = new Array(elements.length);
  async function ouvrier() {
    while (suivant < elements.length) {
      const i = suivant++;
      resultats[i] = await tache(elements[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(n, elements.length) }, ouvrier));
  return resultats;
}

function progression(libelle, fait, total) {
  if (fait === total || fait % 25 === 0) process.stdout.write(`\r  ${libelle} : ${fait}/${total}   `);
  if (fait === total) process.stdout.write('\n');
}

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------------------------------------------
// preparer : API en processus (NODE_ENV=test, SMS `journal` en mémoire)
// ---------------------------------------------------------------------------------------------------------------

async function preparer() {
  verifierEnvironnement({
    DATABASE_APP_URL: process.env.DATABASE_APP_URL,
    DATABASE_URL: process.env.DATABASE_URL,
  });
  if (!process.env.DATABASE_APP_URL) arreter('DATABASE_APP_URL (rôle assoflow_app de la base visée) requis.');
  const nbAssociations = entier('associations', 1, 100_000);
  const nbMembres = entier('membres', 0, 5_000);
  const nbPaiements = entier('paiements', 0, 100);
  const concurrence = entier('concurrence', 1, 64);

  // API en processus : codes OTP lisibles en mémoire (journal SMS, NODE_ENV=test), tâches dans le processus,
  // clés de signature éphémères (les jetons finaux sont émis par l'API testée, commande `jetons`).
  process.env.NODE_ENV = 'test';
  process.env.SMS_PROVIDERS = 'journal';
  process.env.TACHES_EXECUTION = 'processus';
  delete process.env.REDIS_URL;
  for (const cle of ['JWT_PRIVATE_KEY', 'JWT_PUBLIC_KEY', 'JWT_PRIVATE_KEY_FILE', 'JWT_PUBLIC_KEY_FILE']) {
    delete process.env[cle];
  }

  const charger = (relatif) =>
    import(pathToFileURL(path.join(DIST_API, relatif)).href).catch((e) =>
      arreter(
        `apps/api/dist/${relatif} introuvable : lancez « pnpm --filter @assoflow/api build » (${e.message})`,
      ),
    );
  const { creerApplication } = await charger('bootstrap.js');
  const { FOURNISSEUR_SMS } = await charger('infra/sms/fournisseur-sms.js');
  const { DatabaseService } = await charger('infra/database.js');
  const { AssociationsService } = await charger('modules/associations/associations.service.js');
  const { ComptesService } = await charger('modules/auth/comptes.service.js');

  const app = await creerApplication({ logger: false });
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  const sms = app.get(FOURNISSEUR_SMS).fournisseur('journal');
  const db = app.get(DatabaseService);
  const associations = app.get(AssociationsService);
  const comptes = app.get(ComptesService);

  async function appeler(methode, url, { jeton, corps } = {}) {
    const r = await app.inject({
      method: methode,
      url,
      headers: jeton ? { authorization: `Bearer ${jeton}` } : {},
      ...(corps !== undefined ? { payload: corps } : {}),
    });
    return { statut: r.statusCode, json: () => (r.body ? r.json() : null), texte: r.body };
  }
  function exiger(r, statut, etape) {
    if (r.statut !== statut) throw new Error(`${etape} : HTTP ${r.statut} ${r.texte.slice(0, 300)}`);
    return r.json();
  }

  const etiquette = new Date().toISOString().slice(0, 16);
  const etat = {
    genereLe: new Date().toISOString(),
    environnement: opt.env,
    motDePasse: MOT_DE_PASSE,
    parametres: { associations: nbAssociations, membres: nbMembres, paiementsParMembre: nbPaiements },
    associations: [],
  };
  console.log(
    `Préparation (${opt.env}) : ${nbAssociations} associations × ${nbMembres} membres × ${nbPaiements} paiements`,
  );
  const debut = Date.now();
  let faites = 0;

  try {
    const creees = await enParallele(
      Array.from({ length: nbAssociations }, (_, i) => i),
      concurrence,
      async (i) => {
        const telephone = telephoneFictif();
        const a = await associations.creer({
          nom: `Charge ${etiquette} n° ${i + 1}`,
          village: 'Village fictif',
          region: 'Région fictive',
          type: 'mutuelle_developpement',
          president: { telephone, nom: 'Charge', prenoms: `Président ${i + 1}` },
        });
        // Mot de passe et consentements sans OTP (comme seed:demo, jamais en production).
        await db.tx((tx) => comptes.initialiserPourDemo(tx, a.presidentUserId, MOT_DE_PASSE), {
          requestId: 'charge-preparer',
          userId: a.presidentUserId,
        });
        const connexion = exiger(
          await appeler('POST', '/v1/auth/connexion', {
            corps: { identifiant: telephone, motDePasse: MOT_DE_PASSE, canal: 'mobile' },
          }),
          200,
          'connexion mobile',
        );
        if (!connexion.accessToken) throw new Error(`connexion mobile : étape inattendue ${connexion.etape}`);

        // Second facteur mobile : OTP `confirmation_appareil` puis enregistrement (docs/04 §13).
        exiger(
          await appeler('POST', '/v1/auth/otp/demander', {
            corps: { telephone, but: 'confirmation_appareil' },
          }),
          204,
          'demande OTP',
        );
        const otp = exiger(
          await appeler('POST', '/v1/auth/otp/verifier', {
            corps: { telephone, code: sms.dernierCode(telephone), but: 'confirmation_appareil' },
          }),
          200,
          'vérification OTP',
        );
        const enr = exiger(
          await appeler('POST', '/v1/auth/appareils', {
            jeton: connexion.accessToken,
            corps: {
              nom: 'Appareil de charge',
              plateforme: 'android',
              versionApp: VERSION_APP,
              jetonOtp: otp.jetonOtp,
            },
          }),
          201,
          'enregistrement appareil',
        );
        const jetonAppareil = enr.accessToken;
        const prefixe = enr.appareil.prefixeRecu;

        const compteId = await db.tx(
          async (tx) =>
            (
              await tx.query(
                `SELECT id FROM comptes_tresorerie WHERE type = 'caisse' ORDER BY created_at LIMIT 1`,
              )
            ).rows[0]?.id,
          { requestId: 'charge-preparer', associationId: a.associationId, userId: a.presidentUserId },
        );

        // Membres puis historique de paiements, poussés comme le ferait l'app (lots de 500 au plus).
        const membres = Array.from({ length: nbMembres }, (_, k) => ({
          id: uuidv7(),
          nom: 'Fictif',
          prenoms: `Membre ${k + 1}`,
          telephone: telephoneFictif(),
          consentement_traitement: true,
        }));
        let compteur = 0;
        const paiements = membres.flatMap((m) =>
          Array.from({ length: nbPaiements }, () => ({
            id: uuidv7(),
            membre_id: m.id,
            montant: 500 * randomInt(1, 21),
            mode: 'especes',
            compte_id: compteId,
            date_paiement: Date.now() - randomInt(0, 60 * 24 * 3600 * 1000),
            numero_recu_provisoire: `${prefixe}-${++compteur}`,
            campagne_id: null,
          })),
        );
        for (const [table, lignes] of [
          ['membres', membres],
          ['paiements', paiements],
        ]) {
          for (let k = 0; k < lignes.length; k += 500) {
            const r = exiger(
              await appeler('POST', '/v1/sync/push', {
                jeton: jetonAppareil,
                corps: {
                  curseurBase: 0,
                  versionSchema: 1,
                  versionApp: VERSION_APP,
                  changes: { [table]: { created: lignes.slice(k, k + 500), updated: [], deleted: [] } },
                },
              }),
              200,
              `push ${table}`,
            );
            const rejets = r.resultats.filter((x) => x.statut === 'rejete');
            if (rejets.length > 0)
              throw new Error(`push ${table} : ${rejets.length} rejet(s), ex. ${rejets[0].code}`);
          }
        }

        progression('associations', ++faites, nbAssociations);
        return {
          associationId: a.associationId,
          presidentTelephone: telephone,
          compteId,
          appareil: { id: enr.appareil.id, prefixeRecu: prefixe },
          refreshTokenMobile: connexion.refreshToken,
          totpSecret: null,
          // Échantillon de membres pour les paiements générés par k6 (taille bornée du fichier de jetons).
          membreIds: membres.slice(0, 50).map((m) => m.id),
        };
      },
    );
    etat.associations = creees;
  } finally {
    await app.close();
  }
  await ecrireJson(ETAT, etat);
  console.log(
    `✔ ${etat.associations.length} associations en ${Math.round((Date.now() - debut) / 1000)} s → ${ETAT}`,
  );
  console.log('  Étape suivante : node load/preparer-donnees.mjs jetons --env … --api <URL de l’API testée>');
}

// ---------------------------------------------------------------------------------------------------------------
// jetons : sessions émises par l'API réellement testée (HTTP)
// ---------------------------------------------------------------------------------------------------------------

async function jetons() {
  const api = opt.api.replace(/\/$/, '');
  verifierEnvironnement({ '--api': api });
  const nbAppareils = entier('appareils', 0, 100_000);
  const nbConsole = entier('console', 0, 10_000);
  const pauseConnexion = entier('pause-connexion-ms', 0, 600_000);
  const etat = JSON.parse(
    await readFile(ETAT, 'utf8').catch(() => arreter(`${ETAT} absent : lancez « preparer ».`)),
  );
  if (etat.environnement !== opt.env)
    arreter(`etat.json a été préparé pour « ${etat.environnement} », pas « ${opt.env} ».`);
  if (nbAppareils > etat.associations.length || nbConsole > etat.associations.length) {
    arreter(`--appareils et --console ≤ ${etat.associations.length} (associations préparées)`);
  }

  async function http(methode, chemin, corps, jeton) {
    const r = await fetch(`${api}${chemin}`, {
      method: methode,
      headers: {
        // Pas de Content-Type sans corps : Fastify refuse un corps JSON vide.
        ...(corps === undefined ? {} : { 'content-type': 'application/json' }),
        'user-agent': 'assoflow-charge/1.0',
        ...(jeton ? { authorization: `Bearer ${jeton}` } : {}),
      },
      body: corps === undefined ? undefined : JSON.stringify(corps),
    });
    const texte = await r.text();
    let json = null;
    try {
      json = texte ? JSON.parse(texte) : null;
    } catch {
      /* corps non JSON */
    }
    return { statut: r.status, json, texte };
  }

  const sante = await fetch(`${api}/health/ready`).catch((e) => arreter(`${api} injoignable : ${e.message}`));
  if (!sante.ok) arreter(`${api}/health/ready → HTTP ${sante.status}`);

  const sortie = {
    genereLe: new Date().toISOString(),
    environnement: opt.env,
    api,
    appareils: [],
    console: [],
  };
  const erreurs = [];

  // Appareils : refresh mobile (rotation ; la session reste liée à l'appareil, claim `dev`).
  let faits = 0;
  await enParallele(etat.associations.slice(0, nbAppareils), 8, async (a) => {
    const r = await http('POST', '/v1/auth/refresh', { refreshToken: a.refreshTokenMobile });
    if (r.statut !== 200 || !r.json?.accessToken) {
      erreurs.push(`appareil ${a.appareil.id} : HTTP ${r.statut} ${r.json?.code ?? r.texte.slice(0, 120)}`);
    } else {
      a.refreshTokenMobile = r.json.refreshToken;
      sortie.appareils.push({
        associationId: a.associationId,
        appareilId: a.appareil.id,
        prefixeRecu: a.appareil.prefixeRecu,
        compteId: a.compteId,
        membreIds: a.membreIds,
        accessToken: r.json.accessToken,
        expireLe: new Date(Date.now() + r.json.expireDans * 1000).toISOString(),
      });
    }
    progression('sessions mobiles', ++faits, nbAppareils);
  });
  // Rotation des refresh : l'état est réécrit tout de suite (un ancien refresh réutilisé révoquerait la famille).
  await ecrireJson(ETAT, etat);

  // Console : mot de passe + TOTP (activation à la première fois), séquentiel pour respecter les limites de débit.
  faits = 0;
  for (const a of etat.associations.slice(0, nbConsole)) {
    try {
      const jeton = await connexionConsole(a);
      sortie.console.push({
        associationId: a.associationId,
        compteId: a.compteId,
        membreIds: a.membreIds,
        accessToken: jeton.accessToken,
        expireLe: new Date(Date.now() + jeton.expireDans * 1000).toISOString(),
      });
    } catch (e) {
      erreurs.push(`console ${a.associationId} : ${e.message}`);
    }
    await ecrireJson(ETAT, etat);
    progression('sessions console', ++faits, nbConsole);
    if (pauseConnexion) await pause(pauseConnexion);
  }

  async function connexionConsole(a) {
    const c = await http('POST', '/v1/auth/connexion', {
      identifiant: a.presidentTelephone,
      motDePasse: etat.motDePasse,
      canal: 'console',
    });
    if (c.statut !== 200) throw new Error(`connexion HTTP ${c.statut} ${c.json?.code ?? ''}`);
    if (c.json.etape === 'totp_activation') {
      const act = await http('POST', '/v1/auth/totp/activation', undefined, c.json.jetonIntermediaire);
      if (act.statut !== 200) throw new Error(`activation TOTP HTTP ${act.statut}`);
      a.totpSecret = act.json.secret;
      const conf = await http(
        'POST',
        '/v1/auth/totp/confirmation',
        { code: totp(a.totpSecret) },
        c.json.jetonIntermediaire,
      );
      if (conf.statut !== 200)
        throw new Error(`confirmation TOTP HTTP ${conf.statut} ${conf.json?.code ?? ''}`);
      return conf.json.session;
    }
    if (c.json.etape === 'totp') {
      if (!a.totpSecret)
        throw new Error('TOTP actif mais secret inconnu (etat.json d’une autre préparation ?)');
      for (let essai = 0; essai < 2; essai++) {
        const t = await http('POST', '/v1/auth/totp', {
          jetonIntermediaire: c.json.jetonIntermediaire,
          code: totp(a.totpSecret),
        });
        if (t.statut === 200) return t.json;
        // Anti-rejeu : un pas de 30 s déjà accepté est refusé (docs/04 §11) ; on attend le pas suivant.
        await pause(30_000 - (Date.now() % 30_000) + 500);
      }
      throw new Error('TOTP refusé deux fois');
    }
    return c.json;
  }

  await ecrireJson(JETONS, sortie);
  console.log(
    `✔ ${sortie.appareils.length} appareils, ${sortie.console.length} sessions console → ${JETONS}`,
  );
  const expiration = [...sortie.appareils, ...sortie.console].map((x) => x.expireLe).sort()[0];
  if (expiration) console.log(`  Jetons valables jusqu'à ${expiration} : lancez k6 maintenant.`);
  if (erreurs.length > 0) {
    console.error(`✖ ${erreurs.length} erreur(s) :\n  ${erreurs.slice(0, 20).join('\n  ')}`);
    process.exit(2);
  }
}

await (commande === 'preparer' ? preparer() : jetons());
