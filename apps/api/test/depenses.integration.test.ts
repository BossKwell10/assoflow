import { uuidv7, VERSION_SCHEMA_SYNC } from '@assoflow/contracts';
import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FilesService } from '../src/infra/files/files.js';
import {
  activerCompte,
  appeler,
  baseDisponible,
  connecterMobile,
  demarrer,
  jetonPourRole,
  telephoneFictif,
  type Banc,
} from './outils-integration.js';

const mois = (n: number) => {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1)).toISOString().slice(0, 10);
};
const aujourdhui = () => new Date().toISOString().slice(0, 10);
const annee = new Date().getUTCFullYear();

/**
 * Trésorerie et dépenses (E7-01 à E7-09) : comptes, journal, transferts RG-TRE-002, ajustements RG-TRE-004,
 * dépenses RG-DEP-001 à 011 (validation simple et double, président requis, paiement avec justificatif, alerte de
 * solde, annulation), délégations RF-ADM-032. Parcours critiques 2 et 3 (docs/08 §8).
 */
describe.skipIf(!baseDisponible)('trésorerie et dépenses (intégration PostgreSQL)', () => {
  let b: Banc;
  let files: FilesService;
  let A: Awaited<ReturnType<Banc['associations']['creer']>>;
  let jetonP: string;
  let jetonT: string;
  let jetonS: string;
  let caisse: string;
  let banque: string;
  let categorie: string;

  const moi = async (jeton: string) =>
    (await appeler(b, 'GET', '/v1/auth/moi', { jeton })).json() as { id: string; telephone: string };

  async function solde(compteId: string) {
    const r = await appeler(b, 'GET', '/v1/comptes', { jeton: jetonP });
    return (r.json() as { id: string; solde: number }[]).find((c) => c.id === compteId)!.solde;
  }

  /** Déclare, envoie et confirme une pièce jointe PDF (docs/05 §7). */
  async function piece(jeton: string, entiteType: string, entiteId: string) {
    const fichier = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.from(randomUUID())]);
    const id = uuidv7();
    const d = await appeler(b, 'POST', '/v1/pieces-jointes', {
      jeton,
      corps: {
        id,
        entiteType,
        entiteId,
        mime: 'application/pdf',
        tailleOctets: fichier.length,
        sha256: createHash('sha256').update(fichier).digest('hex'),
      },
    });
    expect(d.statusCode, d.body).toBe(201);
    const u = new URL(
      (await appeler(b, 'POST', `/v1/pieces-jointes/${id}/url-upload`, { jeton })).json().url,
    );
    await b.app.inject({
      method: 'PUT',
      url: `${u.pathname}${u.search}`,
      headers: { 'content-type': 'application/pdf' },
      payload: fichier,
    });
    const c = await appeler(b, 'POST', `/v1/pieces-jointes/${id}/confirmer`, { jeton });
    expect(c.statusCode, c.body).toBe(200);
    return id;
  }

  function corpsDepense(extra: Record<string, unknown> = {}) {
    return {
      id: uuidv7(),
      libelle: 'Achat de ciment',
      montant: 50_000,
      dateDepense: aujourdhui(),
      categorieId: categorie,
      beneficiaire: 'Quincaillerie du marché',
      compteId: caisse,
      ...extra,
    };
  }

  async function creerDepense(jeton: string, extra: Record<string, unknown> = {}) {
    const r = await appeler(b, 'POST', '/v1/depenses', { jeton, corps: corpsDepense(extra) });
    expect(r.statusCode, r.body).toBe(201);
    return r.json();
  }

  const decider = (jeton: string, id: string, decision: string, motif?: string) =>
    appeler(b, 'POST', `/v1/depenses/${id}/decision`, { jeton, corps: { decision, motif } });

  beforeAll(async () => {
    b = await demarrer();
    files = b.app.get(FilesService);
    const tel = telephoneFictif();
    A = await b.associations.creer({
      nom: 'Mutuelle Test-Depenses',
      sigle: 'MTD',
      village: 'Korhogo',
      region: 'Poro',
      president: { telephone: tel, nom: 'Coulibaly', prenoms: 'Awa' },
    });
    await b.owner.query(`UPDATE exercices SET date_debut = $2, date_fin = $3 WHERE id = $1`, [
      A.exerciceId,
      mois(-12),
      mois(12),
    ]);
    await activerCompte(b, tel);
    jetonP = (await connecterMobile(b, tel)).accessToken;
    jetonT = await jetonPourRole(b, jetonP, A.roles.tresorier);
    jetonS = await jetonPourRole(b, jetonP, A.roles.secretaire);
    const comptes = (await appeler(b, 'GET', '/v1/comptes', { jeton: jetonP })).json() as { id: string }[];
    caisse = comptes[0]!.id;
    // Solde de départ : 500 000 en caisse.
    await b.owner.query(`UPDATE comptes_tresorerie SET solde_initial = 500000 WHERE id = $1`, [caisse]);
    const bq = await appeler(b, 'POST', '/v1/comptes', {
      jeton: jetonT,
      corps: { type: 'banque', libelle: 'Banque SGCI', banqueOuOperateur: 'SGCI' },
    });
    banque = bq.json().id;
    const cats = await appeler(b, 'GET', '/v1/categories-depense', { jeton: jetonP });
    categorie = (cats.json() as { id: string }[])[0]!.id;
  });
  afterAll(async () => b?.fermer());

  it('E7-01/02/03 : modification de compte, transfert (deux mouvements, solde suffisant, idempotence), journal', async () => {
    const maj = await appeler(b, 'PATCH', `/v1/comptes/${banque}`, {
      jeton: jetonT,
      corps: { numeroCompte: 'CI008 01234' },
    });
    expect(maj.statusCode, maj.body).toBe(200);
    expect(maj.json()).toMatchObject({ numeroCompte: 'CI008 01234', solde: 0 });

    const cle = randomUUID();
    const corps = {
      compteSourceId: caisse,
      compteDestId: banque,
      montant: 100_000,
      dateTransfert: aujourdhui(),
      libelle: 'Dépôt en banque',
    };
    const entetes = { 'idempotency-key': cle };
    const t = await appeler(b, 'POST', '/v1/transferts', { jeton: jetonT, corps, entetes });
    expect(t.statusCode, t.body).toBe(201);
    expect(t.json().map((m: { sens: string; compteId: string }) => [m.sens, m.compteId])).toEqual([
      ['sortie', caisse],
      ['entree', banque],
    ]);
    const rejeu = await appeler(b, 'POST', '/v1/transferts', { jeton: jetonT, corps, entetes });
    expect(rejeu.json()).toEqual(t.json());
    expect(await solde(caisse)).toBe(400_000);
    expect(await solde(banque)).toBe(100_000);

    const trop = await appeler(b, 'POST', '/v1/transferts', {
      jeton: jetonT,
      corps: { ...corps, compteSourceId: banque, compteDestId: caisse, montant: 1_000_000 },
    });
    expect(trop.statusCode).toBe(422);
    expect(trop.json().code).toBe('SOLDE_INSUFFISANT');
    const meme = await appeler(b, 'POST', '/v1/transferts', {
      jeton: jetonT,
      corps: { ...corps, compteDestId: caisse },
    });
    expect(meme.statusCode).toBe(422);
    expect((await appeler(b, 'POST', '/v1/transferts', { jeton: jetonS, corps })).statusCode).toBe(403);

    const journal = await appeler(b, 'GET', `/v1/mouvements?compteId=${banque}`, { jeton: jetonT });
    expect(journal.statusCode).toBe(200);
    expect(journal.json().donnees[0]).toMatchObject({
      origineType: 'transfert',
      sens: 'entree',
      compteLibelle: 'Banque SGCI',
    });
  });

  it('RG-TRE-004 : ajustement avec pièce reçue (président), commissaire notifié ; sans pièce refusé', async () => {
    const jetonC = await jetonPourRole(b, jetonP, A.roles.commissaire);
    const telC = (await moi(jetonC)).telephone;
    const id = uuidv7();
    const base = { id, compteId: caisse, sens: 'sortie', montant: 1_500, dateOperation: aujourdhui() };
    const sansPiece = await appeler(b, 'POST', '/v1/ajustements', {
      jeton: jetonP,
      corps: { ...base, motif: 'Écart de caisse', pieceJointeId: uuidv7() },
    });
    expect(sansPiece.statusCode).toBe(422);
    expect(sansPiece.json().code).toBe('JUSTIFICATIF_REQUIS');
    const pj = await piece(jetonP, 'ajustement', id);
    const corps = { ...base, motif: 'Écart de caisse', pieceJointeId: pj };
    expect((await appeler(b, 'POST', '/v1/ajustements', { jeton: jetonT, corps })).statusCode).toBe(403);
    const a = await appeler(b, 'POST', '/v1/ajustements', { jeton: jetonP, corps });
    expect(a.statusCode, a.body).toBe(201);
    expect(a.json()).toMatchObject({
      origineType: 'ajustement',
      origineId: id,
      sens: 'sortie',
      montant: 1_500,
    });
    expect(await solde(caisse)).toBe(398_500);
    await files.vider();
    expect(b.sms.dernierMessage(telC)).toBe(
      'MTD : ajustement en sortie de 1 500 FCFA sur Caisse. Motif : Écart de caisse.',
    );
  });

  it('E7-04/05/08 : dépense simple — numéro, valideurs notifiés, approbation, justificatif obligatoire, paiement', async () => {
    const d = await creerDepense(jetonT);
    expect(d).toMatchObject({
      statut: 'soumise',
      validationsRequises: 1,
      peutValider: false,
      peutPayer: false,
    });
    expect(d.numero).toMatch(new RegExp(`^DEP-${annee}-\\d{6}$`));
    await files.vider();
    expect(b.sms.dernierMessage((await moi(jetonP)).telephone)).toContain(
      `depense ${d.numero} de 50 000 FCFA a valider`,
    );

    const conflit = await appeler(b, 'POST', '/v1/depenses', {
      jeton: jetonT,
      corps: { ...corpsDepense(), id: d.id, montant: 1 },
    });
    expect(conflit.statusCode).toBe(409);

    const liste = await appeler(b, 'GET', '/v1/depenses/a-valider', { jeton: jetonP });
    expect(liste.json().map((x: { id: string }) => x.id)).toContain(d.id);
    const ok = await decider(jetonP, d.id, 'approuvee');
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json()).toMatchObject({
      statut: 'validee',
      validations: [{ decision: 'approuvee', parDelegation: false }],
    });
    expect((await decider(jetonP, d.id, 'approuvee')).statusCode).toBe(409);
    await files.vider();
    expect(b.sms.dernierMessage((await moi(jetonT)).telephone)).toContain('validee, prete a etre payee');

    const sansPiece = await appeler(b, 'POST', `/v1/depenses/${d.id}/payer`, { jeton: jetonT });
    expect(sansPiece.statusCode).toBe(422);
    expect(sansPiece.json().code).toBe('JUSTIFICATIF_REQUIS');
    await piece(jetonT, 'depense', d.id);
    const avant = await solde(caisse);
    const vue = await appeler(b, 'GET', `/v1/depenses/${d.id}`, { jeton: jetonT });
    expect(vue.json()).toMatchObject({ peutPayer: true, piecesJointes: [{ statutUpload: 'recu' }] });
    expect((await appeler(b, 'POST', `/v1/depenses/${d.id}/payer`, { jeton: jetonP })).statusCode).toBe(403);
    const paye = await appeler(b, 'POST', `/v1/depenses/${d.id}/payer`, { jeton: jetonT });
    expect(paye.statusCode, paye.body).toBe(200);
    expect(paye.json()).toMatchObject({ statut: 'payee', alerteSolde: false });
    expect(await solde(caisse)).toBe(avant - 50_000);
    const mv = await appeler(b, 'GET', '/v1/mouvements?origineType=depense', { jeton: jetonT });
    expect(mv.json().donnees[0]).toMatchObject({
      origineId: d.id,
      sens: 'sortie',
      categorieDepenseId: categorie,
    });
    // Une dépense payée ne s'annule pas (RG-DEP-009).
    const annul = await appeler(b, 'POST', `/v1/depenses/${d.id}/annuler`, {
      jeton: jetonT,
      corps: { motif: 'Erreur' },
    });
    expect(annul.statusCode).toBe(409);
  });

  it('RG-DEP-003 : le demandeur ne valide jamais sa propre dépense ; rejet motivé ; modification et annulation', async () => {
    const d = await creerDepense(jetonP, { libelle: 'Frais de réunion' });
    expect(d.peutValider).toBe(false);
    const auto = await decider(jetonP, d.id, 'approuvee');
    expect(auto.statusCode).toBe(422);
    expect(auto.json().code).toBe('AUTO_VALIDATION_INTERDITE');

    const d2 = await creerDepense(jetonT, { libelle: 'Transport' });
    expect((await decider(jetonP, d2.id, 'rejetee')).statusCode).toBe(422);
    const rejet = await decider(jetonP, d2.id, 'rejetee', 'Justificatif manquant');
    expect(rejet.json()).toMatchObject({ statut: 'rejetee', peutAnnuler: false });
    await files.vider();
    expect(b.sms.dernierMessage((await moi(jetonT)).telephone)).toContain(
      'rejetee. Motif : Justificatif manquant',
    );

    const d3 = await creerDepense(jetonT, { libelle: 'Annulable' });
    const modif = await appeler(b, 'PATCH', `/v1/depenses/${d3.id}`, {
      jeton: jetonT,
      corps: { libelle: 'Annulable (corrigé)' },
      entetes: { 'if-match': d3.etag },
    });
    expect(modif.statusCode, modif.body).toBe(200);
    expect(modif.json().libelle).toBe('Annulable (corrigé)');
    const annule = await appeler(b, 'POST', `/v1/depenses/${d3.id}/annuler`, {
      jeton: jetonT,
      corps: { motif: 'Doublon' },
    });
    expect(annule.json()).toMatchObject({ statut: 'annulee', motifAnnulation: 'Doublon' });
  });

  it('parcours 2 : double validation (150 000 > seuil), président requis, paiement et alerte de solde', async () => {
    const role = await appeler(b, 'POST', '/v1/roles', {
      jeton: jetonP,
      corps: { code: 'valideur', libelle: 'Valideur', permissions: ['depense.lire', 'depense.valider'] },
    });
    expect(role.statusCode, role.body).toBe(201);
    const v1 = await jetonPourRole(b, jetonP, role.json().id);
    const v2 = await jetonPourRole(b, jetonP, role.json().id);

    const d = await creerDepense(jetonT, { libelle: 'Toiture du foyer', montant: 150_000 });
    expect(d.validationsRequises).toBe(2);
    const premiere = await decider(v1, d.id, 'approuvee');
    expect(premiere.json()).toMatchObject({ statut: 'soumise', validations: [{ decision: 'approuvee' }] });
    const seconde = await decider(v2, d.id, 'approuvee');
    expect(seconde.statusCode).toBe(422);
    expect(seconde.json().code).toBe('PRESIDENT_REQUIS');
    expect((await decider(jetonP, d.id, 'approuvee')).json().statut).toBe('validee');

    // RG-DEP-011 : la caisse passe sous le seuil d'alerte → avertissement non bloquant et SMS au président.
    await b.owner.query(`UPDATE associations SET seuil_alerte_solde = 300000 WHERE id = $1`, [
      A.associationId,
    ]);
    try {
      await piece(jetonT, 'depense', d.id);
      const paye = await appeler(b, 'POST', `/v1/depenses/${d.id}/payer`, { jeton: jetonT });
      expect(paye.statusCode, paye.body).toBe(200);
      expect(paye.json().alerteSolde).toBe(true);
      await files.vider();
      expect(b.sms.dernierMessage((await moi(jetonP)).telephone)).toMatch(
        /le solde du compte Caisse est descendu a [\d ]+ FCFA/,
      );
    } finally {
      await b.owner.query(`UPDATE associations SET seuil_alerte_solde = 0 WHERE id = $1`, [A.associationId]);
    }

    // Solde insuffisant : refus, la dépense reste validée.
    const grosse = await creerDepense(jetonT, { libelle: 'Trop chère', montant: 90_000_000 });
    await decider(v1, grosse.id, 'approuvee');
    await decider(jetonP, grosse.id, 'approuvee');
    await piece(jetonT, 'depense', grosse.id);
    const refus = await appeler(b, 'POST', `/v1/depenses/${grosse.id}/payer`, { jeton: jetonT });
    expect(refus.statusCode).toBe(422);
    expect(refus.json().code).toBe('SOLDE_INSUFFISANT');
    expect((await appeler(b, 'GET', `/v1/depenses/${grosse.id}`, { jeton: jetonT })).json().statut).toBe(
      'validee',
    );
  });

  it('RF-ADM-032 : délégation de validation (prise en compte immédiate, comptée pour le président), annulation', async () => {
    const secretaire = (await moi(jetonS)).id;
    expect((await appeler(b, 'GET', '/v1/depenses/a-valider', { jeton: jetonS })).statusCode).toBe(403);
    const debut = new Date(Date.now() - 60_000).toISOString();
    const fin = new Date(Date.now() + 7 * 86_400_000).toISOString();
    const nonDelegable = await appeler(b, 'POST', '/v1/delegations', {
      jeton: jetonP,
      corps: { delegataireId: secretaire, permission: 'role.gerer', debut, fin },
    });
    expect(nonDelegable.statusCode).toBe(422);
    const tropLongue = await appeler(b, 'POST', '/v1/delegations', {
      jeton: jetonP,
      corps: {
        delegataireId: secretaire,
        permission: 'depense.valider',
        debut,
        fin: new Date(Date.now() + 120 * 86_400_000).toISOString(),
      },
    });
    expect(tropLongue.statusCode).toBe(422);
    const del = await appeler(b, 'POST', '/v1/delegations', {
      jeton: jetonP,
      corps: {
        delegataireId: secretaire,
        permission: 'depense.valider',
        debut,
        fin,
        motif: 'Voyage du président',
      },
    });
    expect(del.statusCode, del.body).toBe(201);
    expect(del.json()).toMatchObject({ statut: 'active', delegataireNom: expect.any(String) });

    // Double validation : un valideur ordinaire puis le délégataire du président → validée.
    const roles = (await appeler(b, 'GET', '/v1/roles', { jeton: jetonP })).json() as {
      id: string;
      code: string;
    }[];
    const v = await jetonPourRole(b, jetonP, roles.find((r) => r.code === 'valideur')!.id);
    const d = await creerDepense(jetonT, { libelle: 'Groupe électrogène', montant: 200_000 });
    await decider(v, d.id, 'approuvee');
    const parDelegation = await decider(jetonS, d.id, 'approuvee');
    expect(parDelegation.statusCode, parDelegation.body).toBe(200);
    expect(parDelegation.json().statut).toBe('validee');
    expect(parDelegation.json().validations[1]).toMatchObject({ parDelegation: true });

    const liste = await appeler(b, 'GET', '/v1/delegations', { jeton: jetonP });
    expect(liste.json().map((x: { id: string }) => x.id)).toContain(del.json().id);
    const annuler = () => appeler(b, 'POST', `/v1/delegations/${del.json().id}/annuler`, { jeton: jetonP });
    expect((await annuler()).statusCode).toBe(204);
    expect((await appeler(b, 'GET', '/v1/depenses/a-valider', { jeton: jetonS })).statusCode).toBe(403);
    expect((await annuler()).statusCode).toBe(409);
  });

  it('docs/05 §5.2 : dépense poussée par un appareil, soumise à sa réception, rejeu sans doublon', async () => {
    const tel = (await moi(jetonT)).telephone;
    await appeler(b, 'POST', '/v1/auth/otp/demander', {
      corps: { telephone: tel, but: 'confirmation_appareil' },
    });
    const v = await appeler(b, 'POST', '/v1/auth/otp/verifier', {
      corps: { telephone: tel, code: b.sms.dernierCode(tel), but: 'confirmation_appareil' },
    });
    const app = await appeler(b, 'POST', '/v1/auth/appareils', {
      jeton: jetonT,
      corps: { nom: 'Itel', plateforme: 'android', versionApp: '1.0.0', jetonOtp: v.json().jetonOtp },
    });
    expect(app.statusCode, app.body).toBe(201);
    const id = uuidv7();
    const changes = {
      depenses: {
        created: [
          {
            id,
            libelle: 'Achat de chaises',
            montant: 30_000,
            date_depense: Date.parse(`${aujourdhui()}T00:00:00Z`),
            categorie_id: categorie,
            beneficiaire: 'Menuiserie',
            compte_id: caisse,
          },
        ],
      },
    };
    const push = () =>
      appeler(b, 'POST', '/v1/sync/push', {
        jeton: app.json().accessToken,
        corps: { curseurBase: 0, versionSchema: VERSION_SCHEMA_SYNC, changes },
      });
    const r1 = await push();
    expect(r1.json().resultats[0]).toMatchObject({
      statut: 'accepte',
      serveur: { numero: expect.stringMatching(/^DEP-/), validations_requises: 1 },
    });
    expect((await push()).json().resultats[0].statut).toBe('deja_recu');
    const d = await appeler(b, 'GET', `/v1/depenses/${id}`, { jeton: jetonP });
    expect(d.json()).toMatchObject({ statut: 'soumise', dateDepense: aujourdhui(), peutValider: true });
  });
});
