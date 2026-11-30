import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  activerCompte,
  appeler,
  baseDisponible,
  connecterMobile,
  demarrer,
  IMAGES,
  jetonPourRole,
  telephoneFictif,
  type Banc,
} from './outils-integration.js';

const pdf = (texte: string) => Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.from(texte)]);
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

/**
 * Documents de l'association (E8-05, RF-ADM-050 à 053) : déclaration + URL présignée, confirmation (taille,
 * empreinte, type réel), versions, renommage et partage, téléchargement, permissions, isolation et audit.
 */
describe.skipIf(!baseDisponible)('documents (intégration PostgreSQL)', () => {
  let b: Banc;
  let A: Awaited<ReturnType<Banc['associations']['creer']>>;
  let jetonP: string;
  let jetonS: string;
  let jetonT: string;
  let jetonM: string;
  let jetonB: string;

  /** Envoie le fichier à l'URL présignée (stockage local en test : `PUT /v1/fichiers` signé). */
  async function envoyer(upload: { url: string; entetes: Record<string, string> }, contenu: Buffer) {
    const u = new URL(upload.url);
    const r = await b.app.inject({
      method: 'PUT',
      url: `${u.pathname}${u.search}`,
      headers: upload.entetes,
      payload: contenu,
    });
    expect(r.statusCode, r.body).toBeLessThan(300);
  }

  async function declarer(jeton: string, contenu: Buffer, extra: Record<string, unknown> = {}) {
    const r = await appeler(b, 'POST', '/v1/documents', {
      jeton,
      corps: {
        categorie: 'statuts',
        titre: 'Statuts de la mutuelle',
        mime: 'application/pdf',
        tailleOctets: contenu.length,
        sha256: sha(contenu),
        ...extra,
      },
    });
    expect(r.statusCode, r.body).toBe(201);
    return r.json() as {
      document: { id: string; version: number; statutUpload: string };
      upload: { url: string; methode: string; entetes: Record<string, string>; expireAt: string };
    };
  }

  beforeAll(async () => {
    b = await demarrer();
    const tel = telephoneFictif();
    A = await b.associations.creer({
      nom: 'Mutuelle Test-Documents',
      sigle: 'MTDOC',
      village: 'Man',
      region: 'Tonkpi',
      president: { telephone: tel, nom: 'Gueu', prenoms: 'Marie' },
    });
    await activerCompte(b, tel);
    jetonP = (await connecterMobile(b, tel)).accessToken;
    jetonS = await jetonPourRole(b, jetonP, A.roles.secretaire);
    jetonT = await jetonPourRole(b, jetonP, A.roles.tresorier);
    jetonM = await jetonPourRole(b, jetonP, A.roles.membre);
    const telB = telephoneFictif();
    await b.associations.creer({
      nom: 'Mutuelle B Test-Documents',
      village: 'Danané',
      region: 'Tonkpi',
      president: { telephone: telB, nom: 'Zadi', prenoms: 'Paul' },
    });
    await activerCompte(b, telB);
    jetonB = (await connecterMobile(b, telB)).accessToken;
  });
  afterAll(async () => b?.fermer());

  it('E8-05 : déclaration, envoi présigné, confirmation, téléchargement ; versions ; renommage et partage', async () => {
    const v1 = pdf(`statuts ${randomUUID()}`);
    const d = await declarer(jetonS, v1, { exerciceId: A.exerciceId });
    expect(d.document).toMatchObject({
      categorie: 'statuts',
      exerciceId: A.exerciceId,
      version: 1,
      documentParentId: null,
      statutUpload: 'en_attente',
      partageMembres: false,
      tailleOctets: v1.length,
    });
    expect(d.upload).toMatchObject({ methode: 'PUT', entetes: { 'content-type': 'application/pdf' } });
    const id = d.document.id;

    // Pas encore reçu : invisible sans document.gerer, téléchargement impossible, confirmation sans fichier refusée.
    const avant = await appeler(b, 'GET', '/v1/documents', { jeton: jetonT });
    expect(avant.json().donnees).toEqual([]);
    expect(
      (await appeler(b, 'GET', `/v1/documents/${id}/url-telechargement`, { jeton: jetonS })).statusCode,
    ).toBe(409);
    const absent = await appeler(b, 'POST', `/v1/documents/${id}/confirmer`, { jeton: jetonS });
    expect(absent.statusCode).toBe(422);
    expect(absent.json().erreurs[0].code).toBe('FICHIER_ABSENT');

    await envoyer(d.upload, v1);
    const c = await appeler(b, 'POST', `/v1/documents/${id}/confirmer`, { jeton: jetonS });
    expect(c.statusCode, c.body).toBe(200);
    expect(c.json().statutUpload).toBe('recu');
    // Rejeu idempotent.
    expect(
      (await appeler(b, 'POST', `/v1/documents/${id}/confirmer`, { jeton: jetonS })).json().statutUpload,
    ).toBe('recu');

    const url = await appeler(b, 'GET', `/v1/documents/${id}/url-telechargement`, { jeton: jetonT });
    expect(url.statusCode, url.body).toBe(200);
    expect(url.json()).toMatchObject({ methode: 'GET' });
    const u = new URL(url.json().url);
    const lu = await b.app.inject({ method: 'GET', url: `${u.pathname}${u.search}` });
    expect(lu.rawPayload.equals(v1)).toBe(true);

    // Nouvelle version (RF-ADM-052) : rattachée à la première, catégorie et exercice hérités.
    const v2 = pdf(`statuts modifiés ${randomUUID()}`);
    const nv = await appeler(b, 'POST', `/v1/documents/${id}/versions`, {
      jeton: jetonS,
      corps: { titre: 'Statuts révisés', mime: 'application/pdf', tailleOctets: v2.length, sha256: sha(v2) },
    });
    expect(nv.statusCode, nv.body).toBe(201);
    expect(nv.json().document).toMatchObject({
      version: 2,
      documentParentId: id,
      categorie: 'statuts',
      exerciceId: A.exerciceId,
      titre: 'Statuts révisés',
      statutUpload: 'en_attente',
    });
    const id2 = nv.json().document.id as string;
    // Tant que la v2 n'est pas reçue, la liste montre la v1.
    const liste1 = await appeler(b, 'GET', '/v1/documents', { jeton: jetonS });
    expect(liste1.json().donnees.map((x: { id: string }) => x.id)).toEqual([id]);
    await envoyer(nv.json().upload, v2);
    expect((await appeler(b, 'POST', `/v1/documents/${id2}/confirmer`, { jeton: jetonS })).statusCode).toBe(
      200,
    );
    const liste2 = await appeler(b, 'GET', '/v1/documents', { jeton: jetonS });
    expect(liste2.json().donnees.map((x: { id: string }) => x.id)).toEqual([id2]);
    const versions = await appeler(b, 'GET', '/v1/documents?toutesVersions=true', { jeton: jetonS });
    expect(
      versions
        .json()
        .donnees.map((x: { version: number }) => x.version)
        .sort(),
    ).toEqual([1, 2]);
    // Une 3e version depuis la v2 reste rattachée à la première.
    const v3 = await appeler(b, 'POST', `/v1/documents/${id2}/versions`, {
      jeton: jetonP,
      corps: { mime: 'application/pdf', tailleOctets: 10, sha256: sha(Buffer.alloc(10)) },
    });
    expect(v3.json().document).toMatchObject({ version: 3, documentParentId: id, titre: 'Statuts révisés' });

    // Renommer et partager (RF-ADM-053) : toutes les versions.
    const maj = await appeler(b, 'PATCH', `/v1/documents/${id2}`, {
      jeton: jetonS,
      corps: { titre: 'Statuts 2026', partageMembres: true },
    });
    expect(maj.statusCode, maj.body).toBe(200);
    expect(maj.json()).toMatchObject({ titre: 'Statuts 2026', partageMembres: true });
    const toutes = await appeler(b, 'GET', '/v1/documents?toutesVersions=true', { jeton: jetonS });
    expect(
      (toutes.json().donnees as { titre: string; partageMembres: boolean }[]).every(
        (x) => x.titre === 'Statuts 2026' && x.partageMembres,
      ),
    ).toBe(true);
    expect((await appeler(b, 'PATCH', `/v1/documents/${id}`, { jeton: jetonS, corps: {} })).statusCode).toBe(
      422,
    );

    // Audit des écritures.
    const audit = await appeler(b, 'GET', '/v1/audit?entiteType=document&limite=50', { jeton: jetonP });
    expect((audit.json().donnees as { action: string }[]).map((e) => e.action)).toEqual(
      expect.arrayContaining([
        'document.declare',
        'document.recu',
        'document.version_ajoutee',
        'document.modifie',
      ]),
    );
  });

  it('E8-05 : fichier non conforme rejeté, filtres, pagination, permissions et isolation', async () => {
    // Type réel différent du type déclaré → rejeté, objet supprimé, plus confirmable.
    const d = await declarer(jetonP, IMAGES.png, {
      categorie: 'pv',
      titre: 'PV AG',
      mime: 'application/pdf',
    });
    await envoyer(d.upload, IMAGES.png);
    const rejet = await appeler(b, 'POST', `/v1/documents/${d.document.id}/confirmer`, { jeton: jetonP });
    expect(rejet.statusCode).toBe(422);
    expect(rejet.json().erreurs[0].code).toBe('TYPE_FICHIER_INVALIDE');
    expect(
      (await appeler(b, 'POST', `/v1/documents/${d.document.id}/confirmer`, { jeton: jetonP })).statusCode,
    ).toBe(409);

    // Image conforme dans une autre catégorie.
    const img = await declarer(jetonP, IMAGES.png, {
      categorie: 'pv',
      titre: 'Photo du PV',
      mime: 'image/png',
    });
    await envoyer(img.upload, IMAGES.png);
    expect(
      (await appeler(b, 'POST', `/v1/documents/${img.document.id}/confirmer`, { jeton: jetonP })).statusCode,
    ).toBe(200);
    const pv = await appeler(b, 'GET', '/v1/documents?categorie=pv', { jeton: jetonT });
    expect(pv.json().donnees.map((x: { titre: string }) => x.titre)).toEqual(['Photo du PV']);
    const p1 = await appeler(b, 'GET', '/v1/documents?limite=1', { jeton: jetonP });
    expect(p1.json().donnees).toHaveLength(1);
    const p2 = await appeler(b, 'GET', `/v1/documents?limite=1&curseur=${p1.json().page.curseurSuivant}`, {
      jeton: jetonP,
    });
    expect(p2.json().donnees).toHaveLength(1);
    expect(p2.json().donnees[0].id).not.toBe(p1.json().donnees[0].id);

    // Validation : type non accepté, taille > 10 Mo, catégorie inconnue, exercice d'un autre tenant.
    const base = {
      categorie: 'autre',
      titre: 'X',
      mime: 'application/pdf',
      tailleOctets: 10,
      sha256: sha(Buffer.alloc(1)),
    };
    for (const corps of [
      { ...base, mime: 'application/zip' },
      { ...base, tailleOctets: 11 * 1024 * 1024 },
      { ...base, categorie: 'divers' },
    ]) {
      expect((await appeler(b, 'POST', '/v1/documents', { jeton: jetonP, corps })).statusCode).toBe(422);
    }
    const ref = await appeler(b, 'POST', '/v1/documents', {
      jeton: jetonP,
      corps: { ...base, exerciceId: randomUUID() },
    });
    expect(ref.json().code).toBe('REFERENCE_INVALIDE');

    // Permissions : trésorier lecture seule, membre sans document.lire.
    expect((await appeler(b, 'POST', '/v1/documents', { jeton: jetonT, corps: base })).statusCode).toBe(403);
    expect(
      (
        await appeler(b, 'PATCH', `/v1/documents/${img.document.id}`, {
          jeton: jetonT,
          corps: { titre: 'Y' },
        })
      ).statusCode,
    ).toBe(403);
    expect((await appeler(b, 'GET', '/v1/documents', { jeton: jetonM })).statusCode).toBe(403);

    // Isolation : un document du tenant A est introuvable depuis le tenant B (404, jamais 403).
    expect(
      (await appeler(b, 'GET', `/v1/documents/${img.document.id}/url-telechargement`, { jeton: jetonB }))
        .statusCode,
    ).toBe(404);
    expect(
      (
        await appeler(b, 'PATCH', `/v1/documents/${img.document.id}`, {
          jeton: jetonB,
          corps: { titre: 'Pirate' },
        })
      ).statusCode,
    ).toBe(404);
    expect((await appeler(b, 'GET', '/v1/documents', { jeton: jetonB })).json().donnees).toEqual([]);
  });
});
