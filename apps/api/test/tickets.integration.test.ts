import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  activerCompte,
  appeler,
  baseDisponible,
  connecterConsole,
  connecterMobile,
  demarrer,
  jetonPourRole,
  telephoneFictif,
  type Banc,
} from './outils-integration.js';

async function jetonPlateforme(
  b: Banc,
  role: 'super_admin' | 'support',
): Promise<{ jeton: string; id: string }> {
  const telephone = telephoneFictif();
  const r = await b.owner.query<{ id: string }>(
    `INSERT INTO users (telephone, nom, prenoms, role_plateforme) VALUES ($1, 'Support', 'Agent', $2) RETURNING id`,
    [telephone, role],
  );
  await activerCompte(b, telephone);
  return { jeton: await connecterConsole(b, telephone), id: r.rows[0]!.id };
}

/**
 * Tickets de support (E9-08, RF-SUP-020, RF-SUP-021) : ouverture et réponses côté association, file, assignation,
 * réponses et notes internes côté plateforme ; isolation entre tenants (RLS) et notes internes invisibles du tenant.
 */
describe.skipIf(!baseDisponible)('tickets de support (intégration PostgreSQL)', () => {
  let b: Banc;
  let A: Awaited<ReturnType<Banc['associations']['creer']>>;
  let jetonA: string;
  let jetonB: string;
  let jetonMembre: string;
  let support: { jeton: string; id: string };
  let sa: { jeton: string; id: string };

  async function president(nom: string) {
    const tel = telephoneFictif();
    const a = await b.associations.creer({
      nom,
      village: 'Daloa',
      region: 'Haut-Sassandra',
      president: { telephone: tel, nom: 'Zadi', prenoms: 'Paul' },
    });
    await activerCompte(b, tel);
    return { a, jeton: (await connecterMobile(b, tel)).accessToken };
  }

  beforeAll(async () => {
    b = await demarrer();
    const pa = await president('Mutuelle Tickets A');
    A = pa.a;
    jetonA = pa.jeton;
    jetonB = (await president('Mutuelle Tickets B')).jeton;
    jetonMembre = await jetonPourRole(b, jetonA, A.roles.membre);
    support = await jetonPlateforme(b, 'support');
    sa = await jetonPlateforme(b, 'super_admin');
  });

  afterAll(async () => {
    await b?.fermer();
  });

  it('ouverture, file plateforme, assignation, note interne invisible, réponses et fermeture', async () => {
    const o = await appeler(b, 'POST', '/v1/tickets', {
      jeton: jetonA,
      corps: {
        sujet: 'Synchronisation bloquée',
        categorie: 'synchronisation',
        message: 'Le téléphone du trésorier ne synchronise plus.',
      },
    });
    expect(o.statusCode, o.body).toBe(201);
    const t = o.json();
    expect(t).toMatchObject({
      associationId: A.associationId,
      sujet: 'Synchronisation bloquée',
      categorie: 'synchronisation',
      priorite: 'normale',
      statut: 'ouvert',
      assigneA: null,
    });
    expect(
      (await appeler(b, 'POST', '/v1/tickets', { jeton: jetonA, corps: { sujet: 'x', categorie: 'autre' } }))
        .statusCode,
    ).toBe(422);

    const mes = await appeler(b, 'GET', '/v1/tickets', { jeton: jetonA });
    expect(mes.statusCode).toBe(200);
    expect((mes.json().donnees as { id: string }[]).map((x) => x.id)).toContain(t.id);

    // Isolation : l'autre tenant ne voit ni le ticket ni ses messages (404, jamais 403).
    expect((await appeler(b, 'GET', '/v1/tickets', { jeton: jetonB })).json().donnees).toHaveLength(0);
    expect((await appeler(b, 'GET', `/v1/tickets/${t.id}/messages`, { jeton: jetonB })).statusCode).toBe(404);
    expect(
      (
        await appeler(b, 'POST', `/v1/tickets/${t.id}/messages`, {
          jeton: jetonB,
          corps: { contenu: 'Intrus' },
        })
      ).statusCode,
    ).toBe(404);
    // Permission association.lire (contrat) : tout accès actif de l'association voit ses tickets ; l'espace
    // plateforme est refusé au tenant, et les routes du tenant au jeton plateforme.
    expect((await appeler(b, 'GET', '/v1/tickets', { jeton: jetonMembre })).json().donnees).toHaveLength(1);
    expect((await appeler(b, 'GET', '/v1/plateforme/tickets', { jeton: jetonA })).statusCode).toBe(403);
    expect((await appeler(b, 'GET', '/v1/tickets', { jeton: support.jeton })).statusCode).toBe(403);

    const file = await appeler(
      b,
      'GET',
      `/v1/plateforme/tickets?associationId=${A.associationId}&statut=ouvert`,
      {
        jeton: support.jeton,
      },
    );
    expect(file.statusCode, file.body).toBe(200);
    expect((file.json().donnees as { id: string }[]).map((x) => x.id)).toContain(t.id);

    const maj = await appeler(b, 'PATCH', `/v1/plateforme/tickets/${t.id}`, {
      jeton: support.jeton,
      corps: { priorite: 'haute', assigneA: support.id },
    });
    expect(maj.statusCode, maj.body).toBe(200);
    expect(maj.json()).toMatchObject({ priorite: 'haute', assigneA: support.id });
    const presidentId = (await appeler(b, 'GET', '/v1/auth/moi', { jeton: jetonA })).json().id as string;
    const mauvais = await appeler(b, 'PATCH', `/v1/plateforme/tickets/${t.id}`, {
      jeton: support.jeton,
      corps: { assigneA: presidentId },
    });
    expect(mauvais.statusCode).toBe(422);
    expect(mauvais.json().code).toBe('REFERENCE_INVALIDE');
    expect(
      (await appeler(b, 'PATCH', `/v1/plateforme/tickets/${randomUUID()}`, { jeton: sa.jeton, corps: {} }))
        .statusCode,
    ).toBe(404);

    const note = await appeler(b, 'POST', `/v1/plateforme/tickets/${t.id}/messages`, {
      jeton: support.jeton,
      corps: { contenu: 'Appareil probablement révoqué, vérifier A32.', interne: true },
    });
    expect(note.statusCode, note.body).toBe(201);
    expect(note.json()).toMatchObject({ interne: true, auteur: { id: support.id } });
    const reponse = await appeler(b, 'POST', `/v1/plateforme/tickets/${t.id}/messages`, {
      jeton: support.jeton,
      corps: { contenu: 'Pouvez-vous reconnecter le téléphone ?' },
    });
    expect(reponse.statusCode).toBe(201);

    const vuTenant = await appeler(b, 'GET', `/v1/tickets/${t.id}/messages`, { jeton: jetonA });
    expect(vuTenant.statusCode).toBe(200);
    expect((vuTenant.json() as { contenu: string; interne: boolean }[]).map((m) => m.contenu)).toEqual([
      'Le téléphone du trésorier ne synchronise plus.',
      'Pouvez-vous reconnecter le téléphone ?',
    ]);
    const vuSupport = await appeler(b, 'GET', `/v1/plateforme/tickets/${t.id}/messages`, { jeton: sa.jeton });
    expect(vuSupport.json()).toHaveLength(3);

    // Une réponse publique du support prend le ticket ; la note interne n'est pas dans l'audit du tenant.
    const apresReponse = await appeler(b, 'GET', '/v1/tickets', { jeton: jetonA });
    expect(
      (apresReponse.json().donnees as { id: string; statut: string }[]).find((x) => x.id === t.id)?.statut,
    ).toBe('en_cours');
    const audit = await b.owner.query<{ action: string }>(
      `SELECT action FROM audit_log WHERE association_id = $1 AND entite_type = 'ticket' AND entite_id = $2`,
      [A.associationId, t.id],
    );
    expect(audit.rows.map((r) => r.action)).toEqual(
      expect.arrayContaining(['ticket.ouvert', 'ticket.modifie', 'ticket.message_ajoute']),
    );
    expect(audit.rows.map((r) => r.action)).not.toContain('ticket.note_interne_ajoutee');

    await appeler(b, 'PATCH', `/v1/plateforme/tickets/${t.id}`, {
      jeton: support.jeton,
      corps: { statut: 'en_attente_client' },
    });
    const rc = await appeler(b, 'POST', `/v1/tickets/${t.id}/messages`, {
      jeton: jetonA,
      corps: { contenu: 'C’est fait, merci.', interne: true },
    });
    expect(rc.statusCode, rc.body).toBe(201);
    expect(rc.json().interne).toBe(false);
    const apresClient = await appeler(b, 'GET', `/v1/plateforme/tickets?associationId=${A.associationId}`, {
      jeton: support.jeton,
    });
    expect(
      (apresClient.json().donnees as { id: string; statut: string }[]).find((x) => x.id === t.id)?.statut,
    ).toBe('en_cours');

    const ferme = await appeler(b, 'PATCH', `/v1/plateforme/tickets/${t.id}`, {
      jeton: support.jeton,
      corps: { statut: 'ferme' },
    });
    expect(ferme.json().statut).toBe('ferme');
    const refus = await appeler(b, 'POST', `/v1/tickets/${t.id}/messages`, {
      jeton: jetonA,
      corps: { contenu: 'Encore une question' },
    });
    expect(refus.statusCode).toBe(409);
    expect(
      (
        await appeler(b, 'PATCH', `/v1/plateforme/tickets/${t.id}`, {
          jeton: support.jeton,
          corps: { statut: 'clos' },
        })
      ).statusCode,
    ).toBe(422);
  });
});
