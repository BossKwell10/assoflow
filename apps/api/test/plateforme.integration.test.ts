import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  activerCompte,
  appeler,
  baseDisponible,
  claims,
  connecterConsole,
  connecterMobile,
  demarrer,
  MOT_DE_PASSE,
  telephoneFictif,
  type Banc,
} from './outils-integration.js';

/** Crée un compte plateforme (super-admin ou support), l'active et ouvre une session console (TOTP). */
async function jetonPlateforme(b: Banc, role: 'super_admin' | 'support'): Promise<string> {
  const telephone = telephoneFictif();
  await b.owner.query(
    `INSERT INTO users (telephone, nom, prenoms, role_plateforme) VALUES ($1, 'Plateforme', 'Agent', $2)`,
    [telephone, role],
  );
  await activerCompte(b, telephone);
  const jeton = await connecterConsole(b, telephone);
  expect(claims(jeton).pf).toBe(role);
  expect(claims(jeton).aid).toBeUndefined();
  return jeton;
}

/** Attend qu'un SMS contenant `extrait` parvienne au numéro (outbox traitée en tâche de fond). */
async function attendreSms(b: Banc, telephone: string, extrait: string): Promise<string> {
  for (let i = 0; i < 50; i++) {
    const m = b.sms.messagesPour(telephone).find((x) => x.includes(extrait));
    if (m) return m;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`Aucun SMS « ${extrait} » reçu par ${telephone}`);
}

/**
 * Super-admin minimal (E9-01 à E9-07) et RG-ASS-004 : création de tenant, cycle de vie (suspension en lecture seule,
 * réactivation, archivage), statistiques, historique et audit plateforme, demandes publiques, comptes utilisateurs,
 * paramètres et modèles globaux, refus de permission.
 */
describe.skipIf(!baseDisponible)('super-admin (intégration PostgreSQL)', () => {
  let b: Banc;
  let sa: string;
  let support: string;
  let telPresident: string;
  let aid: string;
  let jetonP: string;

  const creerAssociation = (corps: unknown, entetes?: Record<string, string>) =>
    appeler(b, 'POST', '/v1/plateforme/associations', { jeton: sa, corps, entetes });

  function corpsCreation(telephone: string, nom = `Mutuelle Plateforme ${randomUUID().slice(0, 8)}`) {
    return {
      association: {
        nom,
        sigle: 'MPT',
        type: 'mutuelle_developpement',
        village: 'Bouaflé',
        region: 'Marahoué',
        sousPrefecture: 'Bouaflé',
        recepisseNumero: 'REC-2026-042',
      },
      president: { telephone, nom: 'Gbagbo', prenoms: 'Ange' },
    };
  }

  beforeAll(async () => {
    b = await demarrer();
    sa = await jetonPlateforme(b, 'super_admin');
    support = await jetonPlateforme(b, 'support');
    telPresident = telephoneFictif();
    const r = await creerAssociation(corpsCreation(telPresident));
    expect(r.statusCode, r.body).toBe(201);
    aid = r.json().association.id;
    await activerCompte(b, telPresident);
    jetonP = (await connecterMobile(b, telPresident)).accessToken;
  });

  afterAll(async () => {
    await b?.fermer();
  });

  it('refuse l’espace plateforme sans rôle plateforme (403) et sans jeton (401)', async () => {
    const t = await appeler(b, 'GET', '/v1/plateforme/associations', { jeton: jetonP });
    expect(t.statusCode).toBe(403);
    expect(t.json().code).toBe('PERMISSION_REFUSEE');
    for (const url of ['/v1/plateforme/statistiques', '/v1/plateforme/audit', '/v1/plateforme/parametres']) {
      expect((await appeler(b, 'GET', url, { jeton: jetonP })).statusCode).toBe(403);
    }
    expect((await appeler(b, 'GET', '/v1/plateforme/associations')).statusCode).toBe(401);
    // Le support lit les statistiques mais ne gère ni les associations ni les paramètres (docs/04 §4).
    expect((await appeler(b, 'GET', '/v1/plateforme/statistiques', { jeton: support })).statusCode).toBe(200);
    expect((await appeler(b, 'GET', '/v1/plateforme/associations', { jeton: support })).statusCode).toBe(403);
    expect((await appeler(b, 'GET', '/v1/plateforme/parametres', { jeton: support })).statusCode).toBe(403);
    // Un jeton plateforme n'a pas accès aux routes d'un tenant.
    expect((await appeler(b, 'GET', '/v1/association', { jeton: sa })).statusCode).toBe(403);
  });

  it('E9-01 : crée le tenant et son président (RG-ASS-001), invitation SMS, idempotence', async () => {
    const tel = telephoneFictif();
    const cle = randomUUID();
    const corps = corpsCreation(tel, 'Association des ressortissants de Gbéléban');
    const debut = Date.now();
    const r = await creerAssociation(corps, { 'idempotency-key': cle });
    expect(r.statusCode, r.body).toBe(201);
    expect(Date.now() - debut).toBeLessThan(5_000);
    const a = r.json();
    expect(a).toMatchObject({
      association: {
        nom: 'Association des ressortissants de Gbéléban',
        sigle: 'MPT',
        type: 'mutuelle_developpement',
        sousPrefecture: 'Bouaflé',
        recepisseNumero: 'REC-2026-042',
        statut: 'active',
        plan: 'gratuit',
        devise: 'XOF',
      },
      membresActifs: 0,
      utilisateurs: 1,
      smsMoisCourant: 0,
    });
    const id = a.association.id as string;
    const compte = await b.owner.query(
      `SELECT (SELECT count(*)::int FROM roles WHERE association_id = $1 AND systeme) AS roles,
              (SELECT count(*)::int FROM comptes_tresorerie WHERE association_id = $1) AS comptes,
              (SELECT count(*)::int FROM categories_depense WHERE association_id = $1) AS categories,
              (SELECT count(*)::int FROM exercices WHERE association_id = $1) AS exercices,
              (SELECT r.code FROM acces_association x JOIN roles r ON r.id = x.role_id JOIN users u ON u.id = x.user_id
                WHERE x.association_id = $1 AND u.telephone = $2) AS role`,
      [id, tel],
    );
    expect(compte.rows[0]).toEqual({ roles: 5, comptes: 1, categories: 4, exercices: 1, role: 'president' });
    expect(await attendreSms(b, tel, 'Association des ressortissants de Gbéléban')).toContain('AssoFlow');

    // Rejouée avec la même clé : même tenant ; corps différent : conflit.
    const rejeu = await creerAssociation(corps, { 'idempotency-key': cle });
    expect(rejeu.statusCode).toBe(201);
    expect(rejeu.json().association.id).toBe(id);
    const autre = await creerAssociation(corpsCreation(telephoneFictif()), { 'idempotency-key': cle });
    expect(autre.statusCode).toBe(409);
    expect(autre.json().code).toBe('CONFLIT_IDEMPOTENCE');

    const invalide = await creerAssociation({ association: { nom: 'X' }, president: { telephone: '0701' } });
    expect(invalide.statusCode).toBe(422);
    expect((invalide.json().erreurs as { champ: string }[]).map((e) => e.champ)).toEqual(
      expect.arrayContaining(['association.village', 'president.telephone']),
    );
  });

  it('E9-01 : liste filtrée, détail, plan et quota, administrateurs', async () => {
    const liste = await appeler(b, 'GET', '/v1/plateforme/associations?q=gbéléban&statut=active&limite=5', {
      jeton: sa,
    });
    expect(liste.statusCode, liste.body).toBe(200);
    expect(liste.json().donnees.length).toBeGreaterThanOrEqual(1);
    expect(
      (liste.json().donnees as { association: { nom: string } }[]).every((d) =>
        d.association.nom.toLowerCase().includes('gbéléban'),
      ),
    ).toBe(true);
    const page1 = await appeler(b, 'GET', '/v1/plateforme/associations?limite=1', { jeton: sa });
    const suivant = page1.json().page.curseurSuivant as string;
    expect(suivant).toBeTruthy();
    const page2 = await appeler(b, 'GET', `/v1/plateforme/associations?limite=1&curseur=${suivant}`, {
      jeton: sa,
    });
    expect(page2.json().donnees[0].association.id).not.toBe(page1.json().donnees[0].association.id);

    const d = await appeler(b, 'GET', `/v1/plateforme/associations/${aid}`, { jeton: sa });
    expect(d.statusCode).toBe(200);
    expect(d.json().association.id).toBe(aid);
    expect(
      (await appeler(b, 'GET', `/v1/plateforme/associations/${randomUUID()}`, { jeton: sa })).statusCode,
    ).toBe(404);

    const m = await appeler(b, 'PATCH', `/v1/plateforme/associations/${aid}`, {
      jeton: sa,
      corps: { plan: 'premium', quotaSmsMensuel: 2000 },
    });
    expect(m.statusCode, m.body).toBe(200);
    expect(m.json().association).toMatchObject({ plan: 'premium', quotaSmsMensuel: 2000 });
    expect(
      (await appeler(b, 'PATCH', `/v1/plateforme/associations/${aid}`, { jeton: sa, corps: { plan: 'or' } }))
        .statusCode,
    ).toBe(422);

    const admins = await appeler(b, 'GET', `/v1/plateforme/associations/${aid}/administrateurs`, {
      jeton: sa,
    });
    expect(admins.statusCode, admins.body).toBe(200);
    expect(admins.json()).toHaveLength(1);
    expect(admins.json()[0]).toMatchObject({
      role: { code: 'president' },
      user: { telephone: telPresident },
    });

    const role = await b.owner.query<{ id: string }>(
      `SELECT id FROM roles WHERE association_id = $1 AND code = 'tresorier'`,
      [aid],
    );
    const telT = telephoneFictif();
    const n = await appeler(b, 'POST', `/v1/plateforme/associations/${aid}/administrateurs`, {
      jeton: sa,
      corps: { telephone: telT, nom: 'Konan', prenoms: 'Affoué', roleId: role.rows[0]!.id },
    });
    expect(n.statusCode, n.body).toBe(201);
    expect(n.json()).toMatchObject({ role: { code: 'tresorier' }, statut: 'actif' });
    expect(
      (await appeler(b, 'GET', `/v1/plateforme/associations/${aid}/administrateurs`, { jeton: sa })).json(),
    ).toHaveLength(2);
    // Un rôle d'un autre tenant n'est pas une référence valide.
    const autreRole = await b.owner.query<{ id: string }>(
      `SELECT id FROM roles WHERE association_id <> $1 AND code = 'tresorier' LIMIT 1`,
      [aid],
    );
    const refus = await appeler(b, 'POST', `/v1/plateforme/associations/${aid}/administrateurs`, {
      jeton: sa,
      corps: { telephone: telephoneFictif(), nom: 'Yao', prenoms: 'Kouadio', roleId: autreRole.rows[0]!.id },
    });
    expect(refus.statusCode).toBe(422);
  });

  it('E9-02 / RG-ASS-004 : suspension en lecture seule, réactivation, transitions invalides', async () => {
    const ecrire = () =>
      appeler(b, 'PATCH', '/v1/association', { jeton: jetonP, corps: { sigle: `S${Date.now() % 1000}` } });
    expect((await ecrire()).statusCode).toBe(200);

    const sansMotif = await appeler(b, 'POST', `/v1/plateforme/associations/${aid}/suspendre`, {
      jeton: sa,
      corps: {},
    });
    expect(sansMotif.statusCode).toBe(422);
    const s = await appeler(b, 'POST', `/v1/plateforme/associations/${aid}/suspendre`, {
      jeton: sa,
      corps: { motif: 'Impayé de l’abonnement premium' },
    });
    expect(s.statusCode, s.body).toBe(200);
    expect(s.json().association.statut).toBe('suspendue');

    // Lecture permise, écritures refusées (423), authentification et contact du support permis.
    expect((await appeler(b, 'GET', '/v1/association', { jeton: jetonP })).statusCode).toBe(200);
    expect((await appeler(b, 'GET', '/v1/membres', { jeton: jetonP })).statusCode).toBe(200);
    const refus = await ecrire();
    expect(refus.statusCode).toBe(423);
    expect(refus.json().code).toBe('TENANT_SUSPENDU');
    const membre = await appeler(b, 'POST', '/v1/membres', {
      jeton: jetonP,
      corps: { nom: 'Bamba', prenoms: 'Issa' },
    });
    expect(membre.statusCode).toBe(423);
    expect((await connecterMobile(b, telPresident)).accessToken).toBeTruthy();
    const ticket = await appeler(b, 'POST', '/v1/tickets', {
      jeton: jetonP,
      corps: { sujet: 'Association suspendue', categorie: 'autre', message: 'Pourquoi ?' },
    });
    expect(ticket.statusCode, ticket.body).toBe(201);

    const encore = await appeler(b, 'POST', `/v1/plateforme/associations/${aid}/suspendre`, {
      jeton: sa,
      corps: { motif: 'Deuxième fois' },
    });
    expect(encore.statusCode).toBe(409);
    expect(encore.json().code).toBe('ETAT_INCOMPATIBLE');

    const r = await appeler(b, 'POST', `/v1/plateforme/associations/${aid}/reactiver`, {
      jeton: sa,
      corps: { motif: 'Abonnement régularisé' },
    });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().association.statut).toBe('active');
    expect((await ecrire()).statusCode).toBe(200);
    expect(
      (
        await appeler(b, 'POST', `/v1/plateforme/associations/${aid}/reactiver`, {
          jeton: sa,
          corps: { motif: 'Déjà active' },
        })
      ).statusCode,
    ).toBe(409);
  });

  it('E9-02 : une association archivée n’est plus accessible qu’au super-admin', async () => {
    const tel = telephoneFictif();
    const c = await creerAssociation(corpsCreation(tel));
    const id = c.json().association.id as string;
    await activerCompte(b, tel);
    const jeton = (await connecterMobile(b, tel)).accessToken;
    expect((await appeler(b, 'GET', '/v1/association', { jeton })).statusCode).toBe(200);

    const a = await appeler(b, 'POST', `/v1/plateforme/associations/${id}/archiver`, {
      jeton: sa,
      corps: { motif: 'Dissolution prononcée en AG' },
    });
    expect(a.statusCode, a.body).toBe(200);
    expect(a.json().association.statut).toBe('archivee');
    const lecture = await appeler(b, 'GET', '/v1/association', { jeton });
    expect(lecture.statusCode).toBe(403);
    expect(lecture.json().code).toBe('ACCES_REVOQUE');
    expect((await appeler(b, 'GET', `/v1/plateforme/associations/${id}`, { jeton: sa })).statusCode).toBe(
      200,
    );
    expect(
      (
        await appeler(b, 'POST', `/v1/plateforme/associations/${id}/reactiver`, {
          jeton: sa,
          corps: { motif: 'Erreur' },
        })
      ).statusCode,
    ).toBe(409);
    expect(
      (
        await appeler(b, 'POST', `/v1/plateforme/associations/${id}/archiver`, {
          jeton: sa,
          corps: { motif: 'Encore' },
        })
      ).statusCode,
    ).toBe(409);
  });

  it('E9-03 : statistiques globales, consommation SMS, appareils de tous les tenants', async () => {
    const s = await appeler(b, 'GET', '/v1/plateforme/statistiques', { jeton: sa });
    expect(s.statusCode, s.body).toBe(200);
    const stats = s.json();
    for (const k of [
      'associationsActives',
      'membresActifs',
      'paiements30j',
      'montant30j',
      'smsMois',
      'appareilsActifs7j',
      'rejetsSync7j',
    ]) {
      expect(typeof stats[k]).toBe('number');
    }
    expect(stats.associationsActives).toBeGreaterThanOrEqual(1);

    const sms = await appeler(b, 'GET', '/v1/plateforme/sms', { jeton: support });
    expect(sms.statusCode, sms.body).toBe(200);
    expect(sms.json().find((l: { associationId: string }) => l.associationId === aid)).toMatchObject({
      quota: 2000,
    });

    const user = await b.owner.query<{ id: string }>(`SELECT id FROM users WHERE telephone = $1`, [
      telPresident,
    ]);
    const ap = await b.owner.query<{ id: string }>(
      `INSERT INTO appareils (user_id, association_id, nom, plateforme, version_app, prefixe_recu, derniere_sync)
       VALUES ($1, $2, 'Itel A70', 'android', '1.0.0', 'P01', now() - interval '20 days') RETURNING id`,
      [user.rows[0]!.id, aid],
    );
    await b.owner.query(
      `INSERT INTO rejets_sync (association_id, appareil_id, table_cible, element_id, code, message, empreinte)
       VALUES ($1, $2, 'membres', gen_random_uuid(), 'VALIDATION', 'Nom manquant', 'x')`,
      [aid, ap.rows[0]!.id],
    );
    const p = await appeler(
      b,
      'GET',
      `/v1/plateforme/appareils?associationId=${aid}&avecRejets=true&inactifsDepuisJours=7`,
      { jeton: sa },
    );
    expect(p.statusCode, p.body).toBe(200);
    expect(p.json().donnees).toHaveLength(1);
    expect(p.json().donnees[0]).toMatchObject({
      id: ap.rows[0]!.id,
      associationId: aid,
      nom: 'Itel A70',
      rejetsNonAcquittes: 1,
      utilisateur: { id: user.rows[0]!.id },
    });
    const actifs = await appeler(
      b,
      'GET',
      `/v1/plateforme/appareils?associationId=${aid}&inactifsDepuisJours=30`,
      {
        jeton: sa,
      },
    );
    expect(actifs.json().donnees).toHaveLength(0);
    expect((await appeler(b, 'GET', '/v1/plateforme/appareils', { jeton: jetonP })).statusCode).toBe(403);
  });

  it('E9-04 : historique de l’association et audit plateforme, sans téléphone en clair', async () => {
    const h = await appeler(b, 'GET', `/v1/plateforme/associations/${aid}/historique?limite=100`, {
      jeton: sa,
    });
    expect(h.statusCode, h.body).toBe(200);
    const actions = (h.json().donnees as { action: string }[]).map((e) => e.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'association.creee',
        'association.suspendue',
        'association.reactivee',
        'association.plan_modifie',
        'acces.cree',
      ]),
    );
    const audit = await appeler(b, 'GET', '/v1/plateforme/audit?limite=200', { jeton: sa });
    expect(audit.statusCode).toBe(200);
    const entrees = audit.json().donnees as {
      action: string;
      entiteId: string;
      acteur: { id: string } | null;
    }[];
    const creation = entrees.find((e) => e.action === 'association.creee' && e.entiteId === aid);
    expect(creation?.acteur).not.toBeNull();
    expect(JSON.stringify(audit.json())).not.toContain(telPresident);
    expect(JSON.stringify(h.json())).not.toContain(telPresident);
    // Pagination : la première page d'une entrée a toujours une suite (base neuve comprise, où la page de 200
    // ci-dessus peut être complète et sans curseur).
    const p1 = await appeler(b, 'GET', '/v1/plateforme/audit?limite=1', { jeton: sa });
    expect(p1.json().page.curseurSuivant).toEqual(expect.any(String));
    const p2 = await appeler(
      b,
      'GET',
      `/v1/plateforme/audit?limite=1&curseur=${p1.json().page.curseurSuivant}`,
      { jeton: sa },
    );
    expect(p2.statusCode).toBe(200);
    expect(p2.json().donnees[0].id).not.toBe(p1.json().donnees[0].id);
    // Le support n'a pas pf.audit.lire.
    expect((await appeler(b, 'GET', '/v1/plateforme/audit', { jeton: support })).statusCode).toBe(403);
  });

  it('E9-05 : demande publique, anti-abus, validation (crée le tenant) et rejet', async () => {
    await b.owner.query(`UPDATE demandes_association SET ip = NULL WHERE ip = '127.0.0.1'`);
    const tel = telephoneFictif();
    const corps = {
      nom: `Mutuelle de Sinématiali ${randomUUID().slice(0, 6)}`,
      village: 'Sinématiali',
      region: 'Poro',
      recepisseNumero: 'REC-88',
      demandeurNom: 'Soro Fatou Awa',
      demandeurTel: tel,
      demandeurRole: 'Présidente',
      statut: 'validee',
    };
    const d = await appeler(b, 'POST', '/v1/public/demandes-association', { corps });
    expect(d.statusCode, d.body).toBe(201);
    expect(d.json()).toMatchObject({ statut: 'en_attente', demandeurTel: tel, motifRejet: null });
    const id = d.json().id as string;
    expect((await appeler(b, 'POST', '/v1/public/demandes-association', { corps })).statusCode).toBe(409);
    expect(
      (
        await appeler(b, 'POST', '/v1/public/demandes-association', {
          corps: { ...corps, demandeurTel: '07' },
        })
      ).statusCode,
    ).toBe(422);

    const liste = await appeler(b, 'GET', '/v1/plateforme/demandes?statut=en_attente&limite=200', {
      jeton: sa,
    });
    expect(liste.statusCode).toBe(200);
    expect((liste.json().donnees as { id: string }[]).some((x) => x.id === id)).toBe(true);
    expect((await appeler(b, 'GET', '/v1/plateforme/demandes', { jeton: support })).statusCode).toBe(403);

    const v = await appeler(b, 'POST', `/v1/plateforme/demandes/${id}/valider`, { jeton: sa });
    expect(v.statusCode, v.body).toBe(201);
    expect(v.json().association).toMatchObject({
      nom: corps.nom,
      recepisseNumero: 'REC-88',
      statut: 'active',
    });
    const president = await b.owner.query(
      `SELECT u.nom, u.prenoms, r.code FROM acces_association x JOIN users u ON u.id = x.user_id
         JOIN roles r ON r.id = x.role_id WHERE x.association_id = $1`,
      [v.json().association.id],
    );
    expect(president.rows).toEqual([{ nom: 'Soro', prenoms: 'Fatou Awa', code: 'president' }]);
    expect(await attendreSms(b, tel, corps.nom)).toBeTruthy();
    const d2 = await b.owner.query(`SELECT statut, association_id FROM demandes_association WHERE id = $1`, [
      id,
    ]);
    expect(d2.rows[0]).toEqual({ statut: 'validee', association_id: v.json().association.id });
    expect(
      (await appeler(b, 'POST', `/v1/plateforme/demandes/${id}/valider`, { jeton: sa })).statusCode,
    ).toBe(409);

    const autre = await appeler(b, 'POST', '/v1/public/demandes-association', {
      corps: { ...corps, demandeurTel: telephoneFictif() },
    });
    const rej = await appeler(b, 'POST', `/v1/plateforme/demandes/${autre.json().id}/rejeter`, {
      jeton: sa,
      corps: { motif: 'Récépissé illisible' },
    });
    expect(rej.statusCode, rej.body).toBe(200);
    expect(rej.json()).toMatchObject({ statut: 'rejetee', motifRejet: 'Récépissé illisible' });
    expect(
      (
        await appeler(b, 'POST', `/v1/plateforme/demandes/${autre.json().id}/rejeter`, {
          jeton: sa,
          corps: { motif: 'Encore' },
        })
      ).statusCode,
    ).toBe(409);
    expect(
      (await appeler(b, 'POST', `/v1/plateforme/demandes/${randomUUID()}/valider`, { jeton: sa })).statusCode,
    ).toBe(404);

    // Anti-abus : 5 demandes par IP et par heure.
    try {
      for (let i = 0; i < 5; i++) {
        await b.owner.query(
          `INSERT INTO demandes_association (nom, village, region, demandeur_nom, demandeur_tel, demandeur_role, ip,
                                             statut)
           VALUES ('Spam', 'X', 'Y', 'Z', $1, 'W', '127.0.0.1', 'rejetee')`,
          [telephoneFictif()],
        );
      }
      const trop = await appeler(b, 'POST', '/v1/public/demandes-association', {
        corps: { ...corps, demandeurTel: telephoneFictif() },
      });
      expect(trop.statusCode).toBe(429);
      expect(trop.headers['retry-after']).toBeDefined();
    } finally {
      await b.owner.query(`UPDATE demandes_association SET ip = NULL WHERE ip = '127.0.0.1'`);
    }
  });

  it('E9-06 : recherche, déverrouillage, réinitialisation forcée, désactivation', async () => {
    const chiffres = telPresident.slice(-8);
    const r = await appeler(b, 'GET', `/v1/plateforme/utilisateurs?q=${chiffres}`, { jeton: sa });
    expect(r.statusCode, r.body).toBe(200);
    const u = (r.json().donnees as { telephone: string }[]).find(
      (x) => x.telephone === telPresident,
    ) as unknown as {
      id: string;
      acces: { associationId: string; role: { code: string } }[];
      verrouille: boolean;
      statut: string;
    };
    expect(u).toBeDefined();
    expect(u.acces).toEqual([
      expect.objectContaining({ associationId: aid, role: expect.objectContaining({ code: 'president' }) }),
    ]);
    expect(
      (await appeler(b, 'GET', '/v1/plateforme/utilisateurs?q=Gbagbo', { jeton: sa })).json().donnees.length,
    ).toBeGreaterThanOrEqual(1);

    await b.owner.query(
      `UPDATE users SET verrouille_jusqua = now() + interval '1 hour', echecs_connexion = 5 WHERE id = $1`,
      [u.id],
    );
    const dv = await appeler(b, 'POST', `/v1/plateforme/utilisateurs/${u.id}/deverrouiller`, { jeton: sa });
    expect(dv.statusCode, dv.body).toBe(204);
    const apres = await b.owner.query(`SELECT verrouille_jusqua, echecs_connexion FROM users WHERE id = $1`, [
      u.id,
    ]);
    expect(apres.rows[0]).toEqual({ verrouille_jusqua: null, echecs_connexion: 0 });

    const ancien = (await connecterMobile(b, telPresident)).accessToken;
    const ri = await appeler(b, 'POST', `/v1/plateforme/utilisateurs/${u.id}/reinitialiser-mot-de-passe`, {
      jeton: sa,
      corps: { motif: 'Téléphone perdu' },
    });
    expect(ri.statusCode, ri.body).toBe(204);
    const session = await appeler(b, 'GET', '/v1/association', { jeton: ancien });
    expect(session.statusCode).toBe(401);
    expect(session.json().code).toBe('SESSION_REVOQUEE');
    const connexion = await appeler(b, 'POST', '/v1/auth/connexion', {
      corps: { identifiant: telPresident, motDePasse: MOT_DE_PASSE, canal: 'mobile' },
    });
    expect(connexion.statusCode).toBe(401);
    expect(b.sms.dernierMessage(telPresident)).toContain('reinitialise');
    // Parcours de réinitialisation par OTP : le compte redevient utilisable.
    const otp = await appeler(b, 'POST', '/v1/auth/otp/demander', {
      corps: { telephone: telPresident, but: 'reinitialisation' },
    });
    expect(otp.statusCode).toBe(204);
    const v = await appeler(b, 'POST', '/v1/auth/otp/verifier', {
      corps: { telephone: telPresident, code: b.sms.dernierCode(telPresident), but: 'reinitialisation' },
    });
    const nouveau = 'Savane-Comoe-2028!';
    expect(
      (
        await appeler(b, 'POST', '/v1/auth/mot-de-passe', {
          corps: { jetonOtp: v.json().jetonOtp, motDePasse: nouveau },
        })
      ).statusCode,
    ).toBe(204);
    jetonP = (await connecterMobile(b, telPresident, nouveau)).accessToken;

    // Désactivation d'un autre compte (le trésorier nommé plus haut).
    const tel = telephoneFictif();
    const role = await b.owner.query<{ id: string }>(
      `SELECT id FROM roles WHERE association_id = $1 AND code = 'secretaire'`,
      [aid],
    );
    const n = await appeler(b, 'POST', `/v1/plateforme/associations/${aid}/administrateurs`, {
      jeton: sa,
      corps: { telephone: tel, nom: 'Ouattara', prenoms: 'Mariam', roleId: role.rows[0]!.id },
    });
    await activerCompte(b, tel);
    const jetonS = (await connecterMobile(b, tel)).accessToken;
    expect((await appeler(b, 'GET', '/v1/association', { jeton: jetonS })).statusCode).toBe(200);
    const de = await appeler(b, 'POST', `/v1/plateforme/utilisateurs/${n.json().user.id}/desactiver`, {
      jeton: sa,
      corps: { motif: 'Départ du bureau' },
    });
    expect(de.statusCode, de.body).toBe(204);
    expect((await appeler(b, 'GET', '/v1/association', { jeton: jetonS })).statusCode).toBe(401);
    expect(
      (
        await appeler(b, 'POST', `/v1/plateforme/utilisateurs/${n.json().user.id}/desactiver`, {
          jeton: sa,
          corps: { motif: 'Encore' },
        })
      ).statusCode,
    ).toBe(409);
    const moi = (await appeler(b, 'GET', '/v1/auth/moi', { jeton: sa })).json().id as string;
    expect(
      (
        await appeler(b, 'POST', `/v1/plateforme/utilisateurs/${moi}/desactiver`, {
          jeton: sa,
          corps: { motif: 'Erreur de manipulation' },
        })
      ).statusCode,
    ).toBe(409);
    expect(
      (await appeler(b, 'POST', `/v1/plateforme/utilisateurs/${randomUUID()}/deverrouiller`, { jeton: sa }))
        .statusCode,
    ).toBe(404);
    const audit = await appeler(b, 'GET', '/v1/plateforme/audit?limite=50', { jeton: sa });
    expect(JSON.stringify(audit.json())).not.toContain(tel);
    expect((audit.json().donnees as { action: string }[]).map((e) => e.action)).toEqual(
      expect.arrayContaining([
        'utilisateur.desactive',
        'utilisateur.mot_de_passe_reinitialise',
        'utilisateur.deverrouille',
      ]),
    );
  });

  it('E9-07 : paramètres globaux (liste blanche) et modèles globaux', async () => {
    const avant = await b.owner.query(`SELECT cle, valeur FROM parametres_plateforme`);
    const modeleAvant = await b.owner.query(
      `SELECT contenu FROM modeles_notification WHERE association_id IS NULL AND code = 'rappel_retard'`,
    );
    try {
      const l = await appeler(b, 'GET', '/v1/plateforme/parametres', { jeton: sa });
      expect(l.statusCode).toBe(200);
      expect((l.json() as { cle: string }[]).map((p) => p.cle)).toEqual(
        expect.arrayContaining([
          'app.version_minimale',
          'sms.expediteur',
          'conservation.notifications_jours',
          'supervision.url',
        ]),
      );
      expect(
        (l.json() as { cle: string; valeur: unknown }[]).find((p) => p.cle === 'supervision.url'),
      ).toEqual({ cle: 'supervision.url', valeur: expect.any(String) });
      const sup = await appeler(b, 'PUT', '/v1/plateforme/parametres/supervision.url', {
        jeton: sa,
        corps: { valeur: 'https://grafana.assoflow.ci/d/sante' },
      });
      expect(sup.statusCode, sup.body).toBe(200);
      for (const valeur of ['http://grafana.assoflow.ci', 'javascript:alert(1)', 42]) {
        const refus = await appeler(b, 'PUT', '/v1/plateforme/parametres/supervision.url', {
          jeton: sa,
          corps: { valeur },
        });
        expect(refus.statusCode, String(valeur)).toBe(422);
      }
      expect(
        (
          await appeler(b, 'PUT', '/v1/plateforme/parametres/supervision.url', {
            jeton: sa,
            corps: { valeur: '' },
          })
        ).statusCode,
      ).toBe(200);
      const m = await appeler(b, 'PUT', '/v1/plateforme/parametres/app.version_minimale', {
        jeton: sa,
        corps: { valeur: '1.2.0' },
      });
      expect(m.statusCode, m.body).toBe(200);
      expect(m.json()).toEqual({ cle: 'app.version_minimale', valeur: '1.2.0' });
      const relu = (await appeler(b, 'GET', '/v1/plateforme/parametres', { jeton: sa })).json() as {
        cle: string;
        valeur: unknown;
      }[];
      expect(relu.find((p) => p.cle === 'app.version_minimale')?.valeur).toBe('1.2.0');
      expect(
        (
          await appeler(b, 'PUT', '/v1/plateforme/parametres/conservation.exports_jours', {
            jeton: sa,
            corps: { valeur: 365 },
          })
        ).statusCode,
      ).toBe(422);
      expect(
        (
          await appeler(b, 'PUT', '/v1/plateforme/parametres/jwt.cle_privee', {
            jeton: sa,
            corps: { valeur: 'x' },
          })
        ).statusCode,
      ).toBe(404);

      const modeles = await appeler(b, 'GET', '/v1/plateforme/modeles-notification', { jeton: sa });
      expect(modeles.statusCode).toBe(200);
      expect((modeles.json() as { code: string }[]).map((x) => x.code)).toEqual(
        expect.arrayContaining(['otp', 'recu_paiement', 'rappel_retard', 'quota_sms']),
      );
      const contenu = '{{association.sigle}} : cotisation de {{montant}} FCFA en retard depuis le {{date}}.';
      const pm = await appeler(b, 'PUT', '/v1/plateforme/modeles-notification/rappel_retard/sms', {
        jeton: sa,
        corps: { contenu },
      });
      expect(pm.statusCode, pm.body).toBe(200);
      expect(pm.json()).toMatchObject({ code: 'rappel_retard', contenu, personnalise: true, unites: 1 });
      // Le tenant voit le nouveau texte global.
      const tenant = await appeler(b, 'GET', '/v1/modeles-notification', { jeton: jetonP });
      expect(
        (tenant.json() as { code: string; contenuGlobal: string }[]).find((x) => x.code === 'rappel_retard')
          ?.contenuGlobal,
      ).toBe(contenu);
      const inconnue = await appeler(b, 'PUT', '/v1/plateforme/modeles-notification/rappel_retard/sms', {
        jeton: sa,
        corps: { contenu: 'Bonjour {{membre.mot_de_passe}}' },
      });
      expect(inconnue.statusCode).toBe(422);
      expect(inconnue.json().erreurs[0].code).toBe('VARIABLE_INCONNUE');
      expect(
        (
          await appeler(b, 'PUT', '/v1/plateforme/modeles-notification/inconnu/sms', {
            jeton: sa,
            corps: { contenu: 'x' },
          })
        ).statusCode,
      ).toBe(404);
      expect(
        (
          await appeler(b, 'PUT', '/v1/plateforme/modeles-notification/rappel_retard/whatsapp', {
            jeton: sa,
            corps: { contenu: 'x' },
          })
        ).statusCode,
      ).toBe(404);
      expect(
        (
          await appeler(b, 'PUT', '/v1/plateforme/parametres/sms.expediteur', {
            jeton: support,
            corps: { valeur: 'A' },
          })
        ).statusCode,
      ).toBe(403);
    } finally {
      await b.owner.query(`DELETE FROM parametres_plateforme WHERE NOT (cle = ANY($1::text[]))`, [
        avant.rows.map((r: { cle: string }) => r.cle),
      ]);
      for (const r of avant.rows as { cle: string; valeur: unknown }[]) {
        await b.owner.query(`UPDATE parametres_plateforme SET valeur = $2 WHERE cle = $1`, [
          r.cle,
          JSON.stringify(r.valeur),
        ]);
      }
      if (modeleAvant.rows[0]) {
        await b.owner.query(
          `UPDATE modeles_notification SET contenu = $1 WHERE association_id IS NULL AND code = 'rappel_retard'`,
          [modeleAvant.rows[0].contenu],
        );
      } else {
        await b.owner.query(
          `DELETE FROM modeles_notification WHERE association_id IS NULL AND code = 'rappel_retard'`,
        );
      }
    }
  });
});
