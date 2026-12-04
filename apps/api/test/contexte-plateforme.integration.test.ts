import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  activerCompte,
  appeler,
  baseDisponible,
  claims,
  codeTotp,
  connecterConsole,
  demarrer,
  MOT_DE_PASSE,
  telephoneFictif,
  type Banc,
} from './outils-integration.js';

const ENTETE_CONSOLE = { 'x-requested-with': 'assoflow-console' };

/** Codes de secours par téléphone : une seconde connexion dans le même pas de 30 s refuserait le code TOTP. */
const codesSecours = new Map<string, string[]>();

/** Connexion console (activation TOTP la première fois, code de secours ensuite) : jeton d'accès et cookie. */
async function connexionAvecCookie(b: Banc, telephone: string): Promise<{ jeton: string; cookie: string }> {
  const r = await appeler(b, 'POST', '/v1/auth/connexion', {
    corps: { identifiant: telephone, motDePasse: MOT_DE_PASSE, canal: 'console' },
  });
  expect(r.statusCode, r.body).toBe(200);
  const intermediaire = r.json().jetonIntermediaire as string;
  let fin;
  if (r.json().etape === 'totp_activation') {
    const act = await appeler(b, 'POST', '/v1/auth/totp/activation', { jeton: intermediaire });
    expect(act.statusCode, act.body).toBe(200);
    fin = await appeler(b, 'POST', '/v1/auth/totp/confirmation', {
      jeton: intermediaire,
      corps: { code: codeTotp(act.json().secret as string) },
    });
    expect(fin.statusCode, fin.body).toBe(200);
    codesSecours.set(telephone, fin.json().codesSecours as string[]);
  } else {
    fin = await appeler(b, 'POST', '/v1/auth/totp', {
      corps: { jetonIntermediaire: intermediaire, code: codesSecours.get(telephone)!.shift()! },
    });
    expect(fin.statusCode, fin.body).toBe(200);
  }
  return {
    // Confirmation d'activation : `{ session, codesSecours }` ; vérification TOTP : la session elle-même.
    jeton: (fin.json().session?.accessToken ?? fin.json().accessToken) as string,
    cookie: String(fin.headers['set-cookie']).split(';')[0]!,
  };
}

async function rafraichir(b: Banc, cookie: string): Promise<{ jeton: string; cookie: string }> {
  const r = await appeler(b, 'POST', '/v1/auth/refresh', {
    corps: {},
    entetes: { cookie, ...ENTETE_CONSOLE },
  });
  expect(r.statusCode, r.body).toBe(200);
  return { jeton: r.json().accessToken as string, cookie: String(r.headers['set-cookie']).split(';')[0]! };
}

/**
 * Jeton « association » (`aid`, sans `pf`) ou « plateforme » (`pf`, sans `aid`), jamais les deux : le rôle
 * plateforme élargit les politiques RLS (migration 0010) et ne doit pas s'appliquer aux requêtes d'un tenant.
 */
describe.skipIf(!baseDisponible)('Contexte association / espace plateforme (docs/04 §3)', () => {
  let b: Banc;
  let sa: string;
  let aid: string;
  let telAgent: string;

  async function creerAssociation(nom: string, sigle: string, telPresident: string): Promise<string> {
    const r = await appeler(b, 'POST', '/v1/plateforme/associations', {
      jeton: sa,
      entetes: { 'idempotency-key': crypto.randomUUID() },
      corps: {
        association: {
          nom,
          sigle,
          type: 'mutuelle_developpement',
          village: 'Dabou',
          region: 'Grands-Ponts',
          sousPrefecture: 'Dabou',
          recepisseNumero: `REC-${crypto.randomUUID().slice(0, 8)}`,
        },
        president: { telephone: telPresident, nom: 'Koné', prenoms: 'Awa' },
      },
    });
    expect(r.statusCode, r.body).toBe(201);
    await activerCompte(b, telPresident);
    return r.json().association.id as string;
  }

  beforeAll(async () => {
    b = await demarrer();
    const telSa = telephoneFictif();
    await b.owner.query(
      `INSERT INTO users (telephone, nom, prenoms, role_plateforme) VALUES ($1, 'Plateforme', 'Admin', 'super_admin')`,
      [telSa],
    );
    await activerCompte(b, telSa);
    sa = await connecterConsole(b, telSa);
    // L'agent est d'abord président d'une association, puis reçoit un rôle plateforme.
    telAgent = telephoneFictif();
    aid = await creerAssociation('Mutuelle des agents', 'MDA', telAgent);
  });

  afterAll(async () => {
    await b?.fermer();
  });

  it('refresh après attribution d’un rôle plateforme : le jeton garde `aid` et ne porte pas `pf`', async () => {
    const { jeton, cookie } = await connexionAvecCookie(b, telAgent);
    expect(claims(jeton).aid).toBe(aid);
    await b.owner.query(`UPDATE users SET role_plateforme = 'support' WHERE telephone = $1`, [telAgent]);
    const apres = await rafraichir(b, cookie);
    expect(claims(apres.jeton).aid).toBe(aid);
    expect(claims(apres.jeton).pf).toBeUndefined();
    expect((await appeler(b, 'GET', '/v1/plateforme/statistiques', { jeton: apres.jeton })).statusCode).toBe(
      403,
    );
  });

  it('un agent plateforme entre dans son association puis revient à l’espace plateforme', async () => {
    const { jeton, cookie } = await connexionAvecCookie(b, telAgent);
    expect(claims(jeton).pf).toBe('support');
    expect(claims(jeton).aid).toBeUndefined();

    // Entrée dans l'association : jeton sans `pf`, routes du tenant ouvertes, routes plateforme fermées.
    const entree = await appeler(b, 'POST', '/v1/auth/contexte', { jeton, corps: { associationId: aid } });
    expect(entree.statusCode, entree.body).toBe(200);
    const jetonAsso = entree.json().accessToken as string;
    expect(claims(jetonAsso).aid).toBe(aid);
    expect(claims(jetonAsso).pf).toBeUndefined();
    expect((await appeler(b, 'GET', '/v1/membres', { jeton: jetonAsso })).statusCode).toBe(200);
    expect((await appeler(b, 'GET', '/v1/plateforme/statistiques', { jeton: jetonAsso })).statusCode).toBe(
      403,
    );
    // Le refresh conserve le contexte association.
    const rafraichi = await rafraichir(b, cookie);
    expect(claims(rafraichi.jeton).aid).toBe(aid);
    expect(claims(rafraichi.jeton).pf).toBeUndefined();

    // Retour à l'espace plateforme : `pf` rétablie, plus d'`aid`, y compris après refresh.
    const retour = await appeler(b, 'POST', '/v1/auth/contexte', {
      jeton: rafraichi.jeton,
      corps: { associationId: null },
    });
    expect(retour.statusCode, retour.body).toBe(200);
    const jetonPf = retour.json().accessToken as string;
    expect(claims(jetonPf).pf).toBe('support');
    expect(claims(jetonPf).aid).toBeUndefined();
    expect((await appeler(b, 'GET', '/v1/plateforme/statistiques', { jeton: jetonPf })).statusCode).toBe(200);
    expect((await appeler(b, 'GET', '/v1/membres', { jeton: jetonPf })).statusCode).toBe(403);
    const final = await rafraichir(b, rafraichi.cookie);
    expect(claims(final.jeton).pf).toBe('support');
    expect(claims(final.jeton).aid).toBeUndefined();

    const traces = await b.owner.query<{ action: string }>(
      `SELECT action FROM audit_log WHERE acteur_id = (SELECT id FROM users WHERE telephone = $1)
         AND action IN ('session.contexte_choisi', 'session.contexte_plateforme') ORDER BY id`,
      [telAgent],
    );
    expect(traces.rows.map((l) => l.action)).toEqual([
      'session.contexte_choisi',
      'session.contexte_plateforme',
    ]);
  });

  it('sans rôle plateforme, le retour à l’espace plateforme est refusé (403)', async () => {
    const tel = telephoneFictif();
    await creerAssociation('Association sans agent', 'ASA', tel);
    const { jeton } = await connexionAvecCookie(b, tel);
    const refus = await appeler(b, 'POST', '/v1/auth/contexte', { jeton, corps: { associationId: null } });
    expect(refus.statusCode).toBe(403);
    expect(refus.json().code).toBe('PERMISSION_REFUSEE');
  });
});
