import { uuidv7 } from '@assoflow/contracts';
import ExcelJS from 'exceljs';
import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FilesService } from '../src/infra/files/files.js';
import { STOCKAGE_OBJETS, type StockageObjets } from '../src/infra/stockage/stockage-objets.js';
import { assainir } from '../src/modules/audit/audit-lecture.service.js';
import { ExportsService } from '../src/modules/rapports/exports.service.js';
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

/** Jour du mois décalé de `n` mois (UTC), AAAA-MM-JJ. */
function mois(n: number, jour = 1): string {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, jour)).toISOString().slice(0, 10);
}
const jourDecale = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const aujourdhui = () => jourDecale(0);

it('assainir : clés sensibles retirées, téléphones masqués', () => {
  expect(
    assainir({
      motDePasse: 'secret',
      apres: { telephone: '+2250102030405', jeton: 'abc', nom: 'Koné', liste: ['+2250700000001'] },
    }),
  ).toEqual({
    apres: { telephone: '+225 01 •• •• 04 05', nom: 'Koné', liste: ['+225 07 •• •• 00 01'] },
  });
});

/**
 * Tableau de bord (E8-01, RG-RAP-001), recouvrement (E8-02, RG-RAP-002), rapport financier PDF/Excel (E8-03,
 * RG-RAP-003), exports des membres et de l'audit, suivi des tâches et téléchargement (E8-04), journal d'audit du
 * tenant (A26). Jeu de données : solde initial, paiements dont un annulé, échéance exonérée, transfert, dépense payée,
 * dépense en attente de validation.
 */
describe.skipIf(!baseDisponible)('tableau de bord, rapports et audit (intégration PostgreSQL)', () => {
  let b: Banc;
  let files: FilesService;
  let A: Awaited<ReturnType<Banc['associations']['creer']>>;
  let jetonP: string;
  let jetonT: string;
  let jetonS: string;
  let jetonC: string;
  let jetonM: string;
  let caisse: string;
  let banque: string;
  let categorie: string;
  let campagne: string;
  let paiementAnnule: string;
  const membres: { id: string; numero: string }[] = [];

  async function creerMembre(nom: string) {
    const r = await appeler(b, 'POST', '/v1/membres', {
      jeton: jetonP,
      corps: {
        id: uuidv7(),
        nom,
        prenoms: 'Rapport',
        telephone: telephoneFictif(),
        consentement: { traitementDonnees: true, canal: 'console' },
      },
    });
    expect(r.statusCode, r.body).toBe(201);
    return r.json() as { id: string; numero: string };
  }

  async function payer(membreId: string, montant: number) {
    const r = await appeler(b, 'POST', '/v1/paiements', {
      jeton: jetonT,
      corps: {
        id: uuidv7(),
        membreId,
        montant,
        mode: 'especes',
        compteId: caisse,
        datePaiement: new Date().toISOString(),
      },
    });
    expect(r.statusCode, r.body).toBe(201);
    return r.json() as { id: string };
  }

  async function piece(jeton: string, entiteId: string) {
    const fichier = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.from(randomUUID())]);
    const id = uuidv7();
    const d = await appeler(b, 'POST', '/v1/pieces-jointes', {
      jeton,
      corps: {
        id,
        entiteType: 'depense',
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
    expect((await appeler(b, 'POST', `/v1/pieces-jointes/${id}/confirmer`, { jeton })).statusCode).toBe(200);
  }

  async function creerDepense(montant: number) {
    const r = await appeler(b, 'POST', '/v1/depenses', {
      jeton: jetonT,
      corps: {
        id: uuidv7(),
        libelle: 'Achat de chaises',
        montant,
        dateDepense: aujourdhui(),
        categorieId: categorie,
        beneficiaire: 'Menuiserie du village',
        compteId: caisse,
      },
    });
    expect(r.statusCode, r.body).toBe(201);
    return r.json() as { id: string; numero: string };
  }

  /** Demande une tâche, l'exécute (file vidée) et renvoie son état final. */
  async function tache(jeton: string, corps: unknown) {
    const r = await appeler(b, 'POST', '/v1/rapports', { jeton, corps });
    expect(r.statusCode, r.body).toBe(202);
    expect(r.json()).toMatchObject({ statut: 'en_attente' });
    await files.vider();
    const t = await appeler(b, 'GET', `/v1/taches/${r.json().id}`, { jeton });
    expect(t.statusCode, t.body).toBe(200);
    return t.json() as {
      id: string;
      type: string;
      statut: string;
      erreur: string | null;
      resultat: Record<string, unknown> & { url?: string; nomFichier?: string };
    };
  }

  async function telecharger(url: string): Promise<Buffer> {
    const u = new URL(url);
    const r = await b.app.inject({ method: 'GET', url: `${u.pathname}${u.search}` });
    expect(r.statusCode).toBe(200);
    return r.rawPayload;
  }

  beforeAll(async () => {
    b = await demarrer();
    files = b.app.get(FilesService);
    const tel = telephoneFictif();
    A = await b.associations.creer({
      nom: 'Mutuelle Test-Rapports',
      sigle: 'MTR',
      village: 'Bouaflé',
      region: 'Marahoué',
      president: { telephone: tel, nom: 'Gbagbo', prenoms: 'Ange' },
    });
    await b.owner.query(`UPDATE exercices SET date_debut = $2, date_fin = $3 WHERE id = $1`, [
      A.exerciceId,
      mois(-12),
      mois(12),
    ]);
    await b.owner.query(`UPDATE associations SET seuil_alerte_solde = 40000 WHERE id = $1`, [
      A.associationId,
    ]);
    await activerCompte(b, tel);
    jetonP = (await connecterMobile(b, tel)).accessToken;
    jetonT = await jetonPourRole(b, jetonP, A.roles.tresorier);
    jetonS = await jetonPourRole(b, jetonP, A.roles.secretaire);
    jetonC = await jetonPourRole(b, jetonP, A.roles.commissaire);
    jetonM = await jetonPourRole(b, jetonP, A.roles.membre);
    const comptes = (await appeler(b, 'GET', '/v1/comptes', { jeton: jetonP })).json() as { id: string }[];
    caisse = comptes[0]!.id;
    await b.owner.query(`UPDATE comptes_tresorerie SET solde_initial = 100000 WHERE id = $1`, [caisse]);
    banque = (
      await appeler(b, 'POST', '/v1/comptes', {
        jeton: jetonT,
        corps: { type: 'banque', libelle: 'Banque BICICI', banqueOuOperateur: 'BICICI' },
      })
    ).json().id;
    categorie = (
      (await appeler(b, 'GET', '/v1/categories-depense', { jeton: jetonP })).json() as { id: string }[]
    )[0]!.id;

    // Trois membres, campagne mensuelle échue (3 échéances de 2 000 chacune) ; une échéance de M3 exonérée.
    for (const nom of ['Kouassi', 'Yao', 'Traoré']) membres.push(await creerMembre(nom));
    const c = await appeler(b, 'POST', '/v1/campagnes', {
      jeton: jetonT,
      corps: {
        exerciceId: A.exerciceId,
        libelle: 'Cotisation mensuelle',
        type: 'ordinaire',
        montant: 2000,
        periodicite: 'mensuelle',
        dateDebut: mois(-3),
        dateFin: mois(-1, 28),
        jourEcheance: 10,
      },
    });
    expect(c.statusCode, c.body).toBe(201);
    campagne = c.json().id;
    expect(
      (await appeler(b, 'POST', `/v1/campagnes/${campagne}/activer`, { jeton: jetonT })).statusCode,
    ).toBe(200);
    const e3 = (
      await appeler(b, 'GET', `/v1/echeances?membreId=${membres[2]!.id}&limite=200`, { jeton: jetonP })
    ).json().donnees as { id: string; dateEcheance: string }[];
    expect(e3).toHaveLength(3);
    const premiere = e3.slice().sort((x, y) => x.dateEcheance.localeCompare(y.dateEcheance))[0]!;
    const ex = await appeler(b, 'POST', `/v1/echeances/${premiere.id}/exonerer`, {
      jeton: jetonP,
      corps: { motif: 'Indigence' },
    });
    expect(ex.statusCode, ex.body).toBe(200);

    // Paiements : M1 6 000 (tout), M2 2 000 (une échéance), M3 4 000 annulé.
    await payer(membres[0]!.id, 6000);
    await payer(membres[1]!.id, 2000);
    paiementAnnule = (await payer(membres[2]!.id, 4000)).id;
    const an = await appeler(b, 'POST', `/v1/paiements/${paiementAnnule}/annuler`, {
      jeton: jetonT,
      corps: { motif: 'Erreur de membre' },
    });
    expect(an.statusCode, an.body).toBe(201);

    // Transfert caisse → banque, dépense payée de 30 000, dépense en attente de 12 000.
    const t = await appeler(b, 'POST', '/v1/transferts', {
      jeton: jetonT,
      corps: {
        compteSourceId: caisse,
        compteDestId: banque,
        montant: 50_000,
        dateTransfert: aujourdhui(),
        libelle: 'Dépôt en banque',
      },
      entetes: { 'idempotency-key': randomUUID() },
    });
    expect(t.statusCode, t.body).toBe(201);
    const d = await creerDepense(30_000);
    expect(
      (
        await appeler(b, 'POST', `/v1/depenses/${d.id}/decision`, {
          jeton: jetonP,
          corps: { decision: 'approuvee' },
        })
      ).statusCode,
    ).toBe(200);
    await piece(jetonT, d.id);
    const pay = await appeler(b, 'POST', `/v1/depenses/${d.id}/payer`, { jeton: jetonT, corps: {} });
    expect(pay.statusCode, pay.body).toBe(200);
    await creerDepense(12_000);
    await files.vider();
  });
  afterAll(async () => b?.fermer());

  it('E8-01 : tableau de bord (recettes nettes, dépenses payées, soldes, recouvrement, alertes, activité)', async () => {
    const r = await appeler(b, 'GET', '/v1/tableau-de-bord', { jeton: jetonT });
    expect(r.statusCode, r.body).toBe(200);
    const t = r.json();
    expect(t.exercice).toMatchObject({ id: A.exerciceId, statut: 'ouvert' });
    expect(t).toMatchObject({
      recettes: 8000, // 6 000 + 2 000 + 4 000 − 4 000 annulés
      depenses: 30_000,
      soldeTotal: 78_000,
      membresActifs: 3,
      membresEnRetard: 2,
      tauxRecouvrement: 0.5, // 8 000 recouvrés / 16 000 dus (échéance exonérée exclue)
      montantExigible: 16_000,
      montantRecouvre: 8000,
      depensesAValider: 1,
      depensesAValiderMontant: 12_000,
      depensesAPayer: 0,
      projetsEnDepassement: 0,
      projetsDepassement: [],
    });
    const soldes = Object.fromEntries(
      (t.soldes as { compteId: string; solde: number }[]).map((s) => [s.compteId, s.solde]),
    );
    expect(soldes).toEqual({ [caisse]: 28_000, [banque]: 50_000 });
    const codes = (t.alertes as { code: string; lien: string }[]).map((a) => a.code);
    expect(codes).toEqual(
      expect.arrayContaining(['cotisations_en_retard', 'depenses_a_valider', 'solde_sous_seuil']),
    );
    expect(codes.filter((c) => c === 'solde_sous_seuil')).toHaveLength(1); // caisse 28 000 < 40 000
    expect(t.comparaison).toMatchObject({
      recettesMoisCourant: 8000,
      recettesMoisPrecedent: 0,
      recettesAnneePrecedente: 0,
      depensesMoisCourant: 30_000,
    });
    expect(t.parMois).toEqual([{ mois: aujourdhui().slice(0, 7), recettes: 8000, depenses: 30_000 }]);
    const activite = t.activiteRecente as { type: string; libelle: string; refId: string }[];
    expect(activite.length).toBeLessThanOrEqual(10);
    expect(activite.map((a) => a.type)).toEqual(
      expect.arrayContaining(['annulation', 'paiement', 'depense']),
    );
    expect(activite.find((a) => a.type === 'annulation')!.libelle).toMatch(/^Annulation REC-/);

    // Exercice explicite, permissions, exercice inconnu.
    const explicite = await appeler(b, 'GET', `/v1/tableau-de-bord?exerciceId=${A.exerciceId}`, {
      jeton: jetonC,
    });
    expect(explicite.json().recettes).toBe(8000);
    expect((await appeler(b, 'GET', '/v1/tableau-de-bord', { jeton: jetonM })).statusCode).toBe(403);
    const inconnu = await appeler(b, 'GET', `/v1/tableau-de-bord?exerciceId=${randomUUID()}`, {
      jeton: jetonP,
    });
    expect(inconnu.statusCode).toBe(422);
  });

  it('E8-02 : recouvrement par campagne et par mois (RG-RAP-002)', async () => {
    const r = await appeler(b, 'GET', `/v1/rapports/recouvrement?du=${mois(-3)}&au=${aujourdhui()}`, {
      jeton: jetonC,
    });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toMatchObject({
      debut: mois(-3),
      fin: aujourdhui(),
      montantExigible: 16_000,
      montantRecouvre: 8000,
      taux: 0.5,
      parCampagne: [
        { campagneId: campagne, exigible: 16_000, recouvre: 8000, taux: 0.5, echeancesEnRetard: 4 },
      ],
      parMois: [
        { mois: mois(-3).slice(0, 7), exigible: 4000, recouvre: 4000, taux: 1 },
        { mois: mois(-2).slice(0, 7), exigible: 6000, recouvre: 2000 },
        { mois: mois(-1).slice(0, 7), exigible: 6000, recouvre: 2000 },
      ],
    });
    // Période sans échéance échue : taux indéfini.
    const vide = await appeler(b, 'GET', `/v1/rapports/recouvrement?du=${aujourdhui()}&au=${mois(2)}`, {
      jeton: jetonP,
    });
    expect(vide.json()).toMatchObject({ montantExigible: 0, taux: null, parCampagne: [] });
    // Par défaut : exercice courant.
    const defaut = await appeler(b, 'GET', '/v1/rapports/recouvrement', { jeton: jetonP });
    expect(defaut.json()).toMatchObject({ debut: mois(-12), fin: mois(12), taux: 0.5 });
    const inverse = await appeler(b, 'GET', `/v1/rapports/recouvrement?du=${mois(1)}&au=${mois(-1)}`, {
      jeton: jetonP,
    });
    expect(inverse.statusCode).toBe(422);
  });

  it('E8-03 : rapport financier PDF et Excel (RG-RAP-003), en tâche, fichier téléchargeable', async () => {
    const pdf = await tache(jetonT, {
      type: 'rapport_financier',
      format: 'pdf',
      parametres: { exerciceId: A.exerciceId },
    });
    expect(pdf).toMatchObject({ statut: 'terminee', type: 'rapport_financier', erreur: null });
    expect(pdf.resultat).toMatchObject({
      debut: mois(-12),
      fin: mois(12),
      totaux: { ouverture: 100_000, entrees: 62_000, sorties: 84_000, cloture: 78_000 },
      depenses: 1,
      annulations: 1,
      nomFichier: `rapport-financier-${mois(-12)}-${mois(12)}.pdf`,
    });
    expect(pdf.resultat._cle).toBeUndefined();
    const contenuPdf = await telecharger(pdf.resultat.url!);
    expect(contenuPdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');

    const xlsx = await tache(jetonP, {
      type: 'rapport_financier',
      format: 'xlsx',
      parametres: { debut: mois(-12), fin: mois(12) },
    });
    expect(xlsx.statut).toBe('terminee');
    const classeur = new ExcelJS.Workbook();
    await classeur.xlsx.load((await telecharger(xlsx.resultat.url!)) as unknown as ArrayBuffer);
    expect(classeur.worksheets.map((f) => f.name)).toEqual([
      'Synthèse',
      'Comptes',
      'Entrées',
      'Sorties',
      'Dépenses',
      'Annulations',
    ]);
    const lignes = (nom: string) =>
      (classeur.getWorksheet(nom)!.getSheetValues() as unknown[][]).filter(Boolean).map((l) => l.slice(1));
    expect(lignes('Comptes').slice(1)).toEqual(
      expect.arrayContaining([
        ['Caisse', 'caisse', 100_000, 12_000, 84_000, 28_000],
        ['Banque BICICI', 'banque', 0, 50_000, 0, 50_000],
      ]),
    );
    expect(lignes('Entrées').slice(1)).toEqual([
      ['Transferts reçus d’un autre compte', 50_000],
      ['Cotisations et paiements des membres', 12_000],
    ]);
    const sorties = lignes('Sorties').slice(1);
    expect(sorties).toHaveLength(3);
    expect(sorties[0]![0]).toMatch(/^Dépenses — /);
    expect(sorties[0]![1]).toBe(30_000);
    expect(sorties).toEqual(
      expect.arrayContaining([
        ['Annulations de paiements', 4000],
        ['Transferts vers un autre compte', 50_000],
      ]),
    );
    expect(lignes('Dépenses').slice(1)).toHaveLength(1);
    expect(lignes('Dépenses')[1]).toEqual(expect.arrayContaining(['Achat de chaises', 30_000]));
    expect(lignes('Annulations').slice(1)[0]).toEqual(expect.arrayContaining(['Erreur de membre', 4000]));

    // Période postérieure : le solde d'ouverture reprend tous les mouvements antérieurs.
    const demain = await tache(jetonT, {
      type: 'rapport_financier',
      format: 'xlsx',
      parametres: { debut: jourDecale(1), fin: jourDecale(1) },
    });
    expect(demain.resultat.totaux).toEqual({ ouverture: 78_000, entrees: 0, sorties: 0, cloture: 78_000 });

    // Contrôles de la demande.
    const invalides = [
      { type: 'rapport_financier', format: 'pdf' },
      { type: 'rapport_financier', format: 'csv', parametres: { exerciceId: A.exerciceId } },
      { type: 'rapport_financier', format: 'pdf', parametres: { debut: mois(1), fin: mois(-1) } },
      { type: 'rapport_moral', format: 'pdf' },
      { type: 'export_association_complet', format: 'zip' },
    ];
    for (const corps of invalides) {
      const r = await appeler(b, 'POST', '/v1/rapports', { jeton: jetonT, corps });
      expect(r.statusCode, JSON.stringify(corps)).toBe(422);
    }
    const ref = await appeler(b, 'POST', '/v1/rapports', {
      jeton: jetonT,
      corps: { type: 'rapport_financier', format: 'pdf', parametres: { exerciceId: randomUUID() } },
    });
    expect(ref.json().code).toBe('REFERENCE_INVALIDE');
    expect(
      (await appeler(b, 'POST', '/v1/rapports', { jeton: jetonM, corps: invalides[0] })).statusCode,
    ).toBe(403);
  });

  it('E8-03 : export des membres (xlsx, csv) et de l’audit (csv, jsonl) avec leurs permissions', async () => {
    const csv = await tache(jetonS, { type: 'export_membres', format: 'csv' });
    expect(csv).toMatchObject({ statut: 'terminee', resultat: { lignes: 3 } });
    expect(csv.resultat.nomFichier).toMatch(/^membres-\d{4}-\d{2}-\d{2}\.csv$/);
    const texte = await telecharger(csv.resultat.url!);
    expect([...texte.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const lignes = texte.subarray(3).toString('utf8').trimEnd().split('\r\n');
    expect(lignes[0]).toMatch(/^Numéro;Nom;Prénoms;Sexe;Téléphone;/);
    expect(lignes).toHaveLength(4);
    expect(lignes.slice(1).map((l) => l.split(';')[0])).toEqual(membres.map((m) => m.numero).sort());

    const xlsx = await tache(jetonP, { type: 'export_membres', format: 'xlsx' });
    const classeur = new ExcelJS.Workbook();
    await classeur.xlsx.load((await telecharger(xlsx.resultat.url!)) as unknown as ArrayBuffer);
    expect(classeur.getWorksheet('Membres')!.rowCount).toBe(4);

    const jsonl = await tache(jetonC, { type: 'export_audit', format: 'jsonl' });
    expect(jsonl.statut).toBe('terminee');
    const entrees = (await telecharger(jsonl.resultat.url!))
      .toString('utf8')
      .trimEnd()
      .split('\n')
      .map((l) => JSON.parse(l) as { id: number; action: string; hash: string });
    expect(entrees.length).toBe(jsonl.resultat.lignes);
    expect(entrees.map((e) => e.action)).toEqual(
      expect.arrayContaining([
        'paiement.annule',
        'depense.payee',
        'export.membres_genere',
        'rapport.demande',
      ]),
    );
    expect(entrees.every((e) => /^[0-9a-f]{64}$/.test(e.hash))).toBe(true);
    expect(entrees[0]!.id).toBeGreaterThan(entrees[entrees.length - 1]!.id);

    const auditCsv = await tache(jetonP, {
      type: 'export_audit',
      format: 'csv',
      parametres: { debut: aujourdhui(), fin: aujourdhui() },
    });
    const contenu = (await telecharger(auditCsv.resultat.url!)).subarray(3).toString('utf8');
    expect(contenu.split('\r\n')[0]).toBe(
      'id;date;acteurId;acteur;acteurType;action;entiteType;entiteId;avant;apres;ip;hash',
    );
    expect(contenu).toContain('paiement.annule');

    // Permissions : l'audit exige audit.exporter (trésorier : non), les membres exigent membre.lire et
    // rapport.exporter (membre : non) ; formats non proposés refusés.
    const refus = [
      { jeton: jetonT, corps: { type: 'export_audit', format: 'csv' }, statut: 403 },
      { jeton: jetonM, corps: { type: 'export_membres', format: 'csv' }, statut: 403 },
      { jeton: jetonP, corps: { type: 'export_membres', format: 'pdf' }, statut: 422 },
      { jeton: jetonP, corps: { type: 'export_audit', format: 'xlsx' }, statut: 422 },
    ];
    for (const r of refus) {
      const rep = await appeler(b, 'POST', '/v1/rapports', { jeton: r.jeton, corps: r.corps });
      expect(rep.statusCode, JSON.stringify(r.corps)).toBe(r.statut);
    }

    // Chaque génération est tracée (docs/04 §7 : qui a exporté quoi).
    const traces = await appeler(b, 'GET', '/v1/audit?action=export&limite=50', { jeton: jetonC });
    expect(
      (traces.json().donnees as { action: string; acteur: { id: string } | null }[]).map((e) => e.action),
    ).toEqual(expect.arrayContaining(['export.membres_genere', 'export.audit_genere']));
  });

  it('E8-04 : suivi des tâches du demandeur, URL recalculée, purge des fichiers après 7 jours', async () => {
    const t = await tache(jetonT, {
      type: 'export_cotisants',
      format: 'xlsx',
      parametres: { campagneId: campagne },
    });
    expect(t.resultat).toMatchObject({ lignes: 3 });
    const liste = await appeler(b, 'GET', '/v1/taches', { jeton: jetonT });
    expect((liste.json() as { id: string; type: string }[]).map((x) => x.type)).toEqual(
      expect.arrayContaining(['export_cotisants', 'rapport_financier']),
    );
    // Tâche d'un autre utilisateur : introuvable.
    expect((await appeler(b, 'GET', `/v1/taches/${t.id}`, { jeton: jetonP })).statusCode).toBe(404);

    const cle = `exports/${A.associationId}/${t.id}.xlsx`;
    const stockage = b.app.get<StockageObjets>(STOCKAGE_OBJETS);
    expect(await stockage.contenu(cle)).not.toBeNull();
    await b.owner.query(`UPDATE taches SET termine_at = now() - interval '8 days' WHERE id = $1`, [t.id]);
    expect(await b.app.get(ExportsService).purger(A.associationId)).toBeGreaterThanOrEqual(1);
    expect(await stockage.contenu(cle)).toBeNull();
    const apres = (await appeler(b, 'GET', `/v1/taches/${t.id}`, { jeton: jetonT })).json();
    expect(apres.resultat).toMatchObject({ expire: true, lignes: 3 });
    expect(apres.resultat.url).toBeUndefined();
  });

  it('A26 : journal d’audit du tenant filtrable, paginé, réservé à audit.lire', async () => {
    const tout = await appeler(b, 'GET', '/v1/audit?limite=200', { jeton: jetonP });
    expect(tout.statusCode, tout.body).toBe(200);
    const donnees = tout.json().donnees as { id: number; action: string; acteurType: string }[];
    expect(donnees.length).toBeGreaterThan(10);
    expect(donnees.every((e, i) => i === 0 || e.id < donnees[i - 1]!.id)).toBe(true);
    // Uniquement la chaîne du tenant : aucun événement d'authentification hors tenant (connexions).
    expect(donnees.some((e) => e.action.startsWith('connexion.'))).toBe(false);

    const annule = await appeler(b, 'GET', '/v1/audit?action=paiement.annule', { jeton: jetonC });
    expect(annule.json().donnees).toHaveLength(1);
    expect(annule.json().donnees[0]).toMatchObject({
      action: 'paiement.annule',
      entiteType: 'paiement',
      entiteId: paiementAnnule,
      acteurType: 'utilisateur',
      acteur: { nom: 'Rôle Testeur' },
      apres: { montant: 4000, motif: 'Erreur de membre' },
    });
    const paiements = await appeler(b, 'GET', '/v1/audit?action=paiement', { jeton: jetonC });
    expect(
      (paiements.json().donnees as { action: string }[]).every((e) => e.action.startsWith('paiement.')),
    ).toBe(true);
    const parEntite = await appeler(b, 'GET', `/v1/audit?entiteType=paiement&entiteId=${paiementAnnule}`, {
      jeton: jetonC,
    });
    expect(parEntite.json().donnees.length).toBeGreaterThanOrEqual(2); // enregistré puis annulé
    const hier = await appeler(b, 'GET', `/v1/audit?au=${jourDecale(-1)}`, { jeton: jetonC });
    expect(hier.json().donnees).toEqual([]);

    // Pagination par curseur.
    const p1 = await appeler(b, 'GET', '/v1/audit?limite=2', { jeton: jetonC });
    expect(p1.json().donnees).toHaveLength(2);
    const curseur = p1.json().page.curseurSuivant as string;
    expect(curseur).toBeTruthy();
    const p2 = await appeler(b, 'GET', `/v1/audit?limite=2&curseur=${curseur}`, { jeton: jetonC });
    expect(p2.json().donnees[0].id).toBeLessThan(p1.json().donnees[1].id);
    expect((await appeler(b, 'GET', '/v1/audit?curseur=xyz', { jeton: jetonC })).statusCode).toBe(422);

    // Permissions et filtres invalides.
    expect((await appeler(b, 'GET', '/v1/audit', { jeton: jetonT })).statusCode).toBe(403);
    expect((await appeler(b, 'GET', '/v1/audit?acteurId=pas-un-uuid', { jeton: jetonP })).statusCode).toBe(
      422,
    );
  });
});
