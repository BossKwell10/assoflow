import { http, HttpResponse, type JsonBodyType } from 'msw';
import type { Depense, Delegation, Mouvement, PieceJointe } from '../api/generated/modeles';
import { CAISSE_ID, etatS4 } from './serveurSprint4';

/** Handlers du sprint 6 (trésorerie, dépenses, délégations, pièces jointes), alignés sur docs/openapi.yaml. */
export const MOI = '0193a000-0000-7000-8000-000000000001';
export const AUTRE = 'u-tresorier';
export const DEP_SOUMISE = '0190a1b2-0000-7000-8000-0000000f0001';
export const DEP_VALIDEE = '0190a1b2-0000-7000-8000-0000000f0002';
export const DEP_MIENNE = '0190a1b2-0000-7000-8000-0000000f0003';
export const DEP_PAYEE = '0190a1b2-0000-7000-8000-0000000f0004';
const SEUIL_ALERTE = 50000;

interface StockDepense extends Omit<Depense, 'peutValider' | 'peutPayer' | 'peutAnnuler'> {
  demandeurId: string;
}

export const etatS6: {
  depenses: StockDepense[];
  mouvements: Mouvement[];
  delegations: Delegation[];
  pieces: Map<string, PieceJointe>;
  numero: number;
} = { depenses: [], mouvements: [], delegations: [], pieces: new Map(), numero: 0 };

const piece = (entiteId: string, statutUpload: PieceJointe['statutUpload'] = 'recu'): PieceJointe => ({
  id: `pj-${entiteId.slice(-4)}`,
  entiteType: 'depense',
  entiteId,
  mime: 'image/jpeg',
  tailleOctets: 180_000,
  sha256: 'a'.repeat(64),
  statutUpload,
  createdAt: '2027-03-04T10:00:00Z',
});

function depense(p: Partial<StockDepense> & { id: string; numero: string }): StockDepense {
  return {
    libelle: 'Achat de ciment',
    montant: 40000,
    dateDepense: '2027-03-04',
    categorieId: '0190a1b2-0000-7000-8000-0000000cd001',
    categorieLibelle: 'Fonctionnement',
    beneficiaire: 'Quincaillerie Kouamé',
    beneficiaireMembreId: null,
    compteId: CAISSE_ID,
    compteLibelle: 'Caisse',
    projetId: null,
    projetNom: null,
    statut: 'soumise',
    validationsRequises: 1,
    validations: [],
    demandeurId: AUTRE,
    demandeur: { id: AUTRE, nom: 'Koffi Yao' },
    piecesJointes: [],
    payeeAt: null,
    payeePar: null,
    motifAnnulation: null,
    createdAt: '2027-03-04T10:00:00Z',
    exerciceId: 'ex',
    etag: '"v1"',
    ...p,
  };
}

export function reinitialiserS6() {
  optionsS6.tresorier = false;
  etatS6.numero = 4;
  etatS6.pieces = new Map();
  etatS6.depenses = [
    depense({ id: DEP_SOUMISE, numero: 'DEP-2027-000001' }),
    depense({
      id: DEP_VALIDEE,
      numero: 'DEP-2027-000002',
      libelle: 'Location de bâches',
      montant: 100000,
      statut: 'validee',
      validations: [
        {
          valideur: { id: MOI, nom: 'Awa Koné' },
          decision: 'approuvee',
          parDelegation: false,
          date: '2027-03-05T09:00:00Z',
        },
      ],
      piecesJointes: [piece(DEP_VALIDEE)],
    }),
    depense({
      id: DEP_MIENNE,
      numero: 'DEP-2027-000003',
      libelle: 'Aide funérailles',
      montant: 150000,
      validationsRequises: 2,
      demandeurId: MOI,
      demandeur: { id: MOI, nom: 'Awa Koné' },
    }),
    depense({
      id: DEP_PAYEE,
      numero: 'DEP-2027-000004',
      libelle: 'Fournitures',
      statut: 'payee',
      payeeAt: '2027-03-01T12:00:00Z',
      payeePar: 'Koffi Yao',
      piecesJointes: [piece(DEP_PAYEE)],
    }),
  ];
  etatS6.mouvements = [
    {
      id: '12',
      compteId: CAISSE_ID,
      compteLibelle: 'Caisse',
      sens: 'entree',
      montant: 2000,
      dateOperation: '2027-03-05',
      origineType: 'paiement',
      libelle: 'Cotisation REC-2027-000001 — MBR-000001',
      creePar: 'Koffi Yao',
    },
    {
      id: '11',
      compteId: CAISSE_ID,
      compteLibelle: 'Caisse',
      sens: 'sortie',
      montant: 40000,
      dateOperation: '2027-03-01',
      origineType: 'depense',
      libelle: 'Dépense DEP-2027-000004 — Fournitures',
      creePar: 'Koffi Yao',
    },
  ];
  etatS6.delegations = [
    {
      id: 'dl-1',
      delegantId: MOI,
      delegantNom: 'Awa Koné',
      delegataireId: 'u-sec',
      delegataireNom: 'Mariam Traoré',
      permission: 'depense.valider',
      debut: '2027-03-01T00:00:00Z',
      fin: '2027-03-20T23:59:59Z',
      motif: 'Voyage',
      annuleeAt: null,
      statut: 'active',
    },
    {
      id: 'dl-2',
      delegantId: MOI,
      delegantNom: 'Awa Koné',
      delegataireId: 'u-sec',
      delegataireNom: 'Mariam Traoré',
      permission: 'depense.valider',
      debut: '2026-12-01T00:00:00Z',
      fin: '2026-12-10T23:59:59Z',
      motif: null,
      annuleeAt: null,
      statut: 'expiree',
    },
  ];
}

const API = '*/v1';
const json = (corps: JsonBodyType, status = 200) => HttpResponse.json(corps, { status });
const probleme = (status: number, code: string, detail: string) =>
  HttpResponse.json(
    { type: `https://docs.assoflow.ci/erreurs/${code}`, title: code, status, code, detail },
    { status, headers: { 'content-type': 'application/problem+json' } },
  );

/** Champs calculés pour l'utilisateur courant (le président de démonstration : depense.valider, pas depense.payer). */
function vue(d: StockDepense, peutPayer = false): Depense {
  const { demandeurId, ...reste } = d;
  const dejaDecide = (d.validations ?? []).some((v) => v.valideur?.id === MOI);
  return {
    ...reste,
    peutValider: d.statut === 'soumise' && demandeurId !== MOI && !dejaDecide,
    peutPayer:
      peutPayer && d.statut === 'validee' && (d.piecesJointes ?? []).some((p) => p.statutUpload === 'recu'),
    peutAnnuler: d.statut === 'soumise' || d.statut === 'validee',
  };
}

/** Vue du trésorier (`depense.payer`) : « Payer » proposé ; à activer dans un test. */
export const optionsS6 = { tresorier: false };
const peutPayer = (_request?: Request) => optionsS6.tresorier;

function mouvement(m: Omit<Mouvement, 'id'>): Mouvement {
  const id = String(100 + etatS6.mouvements.length);
  const mv = { id, ...m };
  etatS6.mouvements.unshift(mv);
  const compte = etatS4.comptes.find((c) => c.id === m.compteId);
  if (compte)
    Object.assign(compte, { solde: (compte.solde ?? 0) + (m.sens === 'entree' ? m.montant! : -m.montant!) });
  return mv;
}

export function handlersSprint6() {
  return [
    // --- Comptes, journal, transferts, ajustements
    http.post(`${API}/comptes`, async ({ request }) => {
      const corps = (await request.json()) as { type: string; libelle: string; soldeInitial?: number };
      if (etatS4.comptes.some((c) => c.libelle === corps.libelle))
        return probleme(422, 'VALIDATION', `Un compte « ${corps.libelle} » existe déjà`);
      const c = {
        id: `cpt-${etatS4.comptes.length + 1}`,
        type: corps.type as 'caisse',
        libelle: corps.libelle,
        actif: true,
        solde: corps.soldeInitial ?? 0,
      };
      etatS4.comptes.push(c);
      return json(c, 201);
    }),
    http.patch(`${API}/comptes/:id`, async ({ params, request }) => {
      const c = etatS4.comptes.find((x) => x.id === params.id);
      if (!c) return probleme(404, 'INTROUVABLE', 'Compte introuvable');
      Object.assign(c, (await request.json()) as object);
      return json(c);
    }),
    http.get(`${API}/mouvements`, ({ request }) => {
      const u = new URL(request.url);
      const compteId = u.searchParams.get('compteId');
      const origine = u.searchParams.get('origineType');
      const donnees = etatS6.mouvements.filter(
        (m) => (!compteId || m.compteId === compteId) && (!origine || m.origineType === origine),
      );
      return json({ donnees, page: { curseurSuivant: null, total: null } });
    }),
    http.post(`${API}/transferts`, async ({ request }) => {
      const t = (await request.json()) as {
        compteSourceId: string;
        compteDestId: string;
        montant: number;
        dateTransfert: string;
        libelle: string;
      };
      const source = etatS4.comptes.find((c) => c.id === t.compteSourceId)!;
      if ((source.solde ?? 0) < t.montant)
        return probleme(
          422,
          'SOLDE_INSUFFISANT',
          `Le solde de « ${source.libelle} » ne couvre pas le transfert`,
        );
      const dest = etatS4.comptes.find((c) => c.id === t.compteDestId)!;
      const base = {
        montant: t.montant,
        dateOperation: t.dateTransfert,
        origineType: 'transfert' as const,
        creePar: 'Awa Koné',
      };
      const sortie = mouvement({
        ...base,
        compteId: source.id,
        compteLibelle: source.libelle,
        sens: 'sortie',
        libelle: t.libelle,
      });
      const entree = mouvement({
        ...base,
        compteId: dest.id,
        compteLibelle: dest.libelle,
        sens: 'entree',
        libelle: t.libelle,
      });
      return json([sortie, entree], 201);
    }),
    http.post(`${API}/ajustements`, async ({ request }) => {
      const a = (await request.json()) as {
        compteId: string;
        sens: 'entree' | 'sortie';
        montant: number;
        dateOperation: string;
        motif: string;
        pieceJointeId: string;
      };
      const p = etatS6.pieces.get(a.pieceJointeId);
      if (!p || p.statutUpload !== 'recu')
        return probleme(422, 'JUSTIFICATIF_REQUIS', 'Justificatif reçu obligatoire');
      const compte = etatS4.comptes.find((c) => c.id === a.compteId)!;
      return json(
        mouvement({
          compteId: compte.id,
          compteLibelle: compte.libelle,
          sens: a.sens,
          montant: a.montant,
          dateOperation: a.dateOperation,
          origineType: 'ajustement',
          libelle: `Ajustement : ${a.motif}`,
          creePar: 'Awa Koné',
        }),
        201,
      );
    }),

    // --- Pièces jointes (URL présignée simulée)
    http.post(`${API}/pieces-jointes`, async ({ request }) => {
      const p = (await request.json()) as PieceJointe;
      const piece = { ...p, statutUpload: 'en_attente' as const, createdAt: '2027-03-06T10:00:00Z' };
      etatS6.pieces.set(p.id, piece);
      return json(piece, 201);
    }),
    http.post(`${API}/pieces-jointes/:id/url-upload`, ({ params }) =>
      json({
        url: `https://stockage.test/pieces/${String(params.id)}?sig=x`,
        methode: 'PUT',
        entetes: { 'content-type': etatS6.pieces.get(String(params.id))?.mime ?? 'application/pdf' },
        expireAt: '2027-03-06T10:10:00Z',
      }),
    ),
    http.put('https://stockage.test/pieces/:id', () => new HttpResponse(null, { status: 200 })),
    http.post(`${API}/pieces-jointes/:id/confirmer`, ({ params }) => {
      const p = etatS6.pieces.get(String(params.id));
      if (!p) return probleme(404, 'INTROUVABLE', 'Pièce jointe introuvable');
      Object.assign(p, { statutUpload: 'recu' });
      if (p.entiteType === 'depense') {
        const d = etatS6.depenses.find((x) => x.id === p.entiteId);
        if (d)
          Object.assign(d, { piecesJointes: [...(d.piecesJointes ?? []).filter((x) => x.id !== p.id), p] });
      }
      return json(p);
    }),
    http.get(`${API}/pieces-jointes/:id/url-telechargement`, ({ params }) =>
      json({
        url: `https://stockage.test/lecture/${String(params.id)}`,
        methode: 'GET',
        expireAt: '2027-03-06T10:05:00Z',
      }),
    ),

    // --- Dépenses
    http.get(`${API}/depenses/a-valider`, ({ request }) =>
      json(etatS6.depenses.map((d) => vue(d, peutPayer(request))).filter((d) => d.peutValider)),
    ),
    http.get(`${API}/depenses`, ({ request }) => {
      const u = new URL(request.url);
      const statut = u.searchParams.get('statut');
      const donnees = etatS6.depenses
        .filter((d) => !statut || d.statut === statut)
        .map((d) => vue(d, peutPayer(request)));
      return json({ donnees, page: { curseurSuivant: null, total: null } });
    }),
    http.get(`${API}/depenses/:id`, ({ params, request }) => {
      const d = etatS6.depenses.find((x) => x.id === params.id);
      return d ? json(vue(d, peutPayer(request))) : probleme(404, 'INTROUVABLE', 'Dépense introuvable');
    }),
    http.post(`${API}/depenses`, async ({ request }) => {
      const c = (await request.json()) as Depense;
      etatS6.numero++;
      const d = depense({
        ...c,
        numero: `DEP-2027-${String(etatS6.numero).padStart(6, '0')}`,
        validationsRequises: c.montant > 100000 ? 2 : 1,
        demandeurId: MOI,
        demandeur: { id: MOI, nom: 'Awa Koné' },
      });
      etatS6.depenses.unshift(d);
      return json(vue(d), 201);
    }),
    http.patch(`${API}/depenses/:id`, async ({ params, request }) => {
      const d = etatS6.depenses.find((x) => x.id === params.id)!;
      if (request.headers.get('if-match') !== d.etag)
        return probleme(412, 'PRECONDITION_ECHOUEE', 'Modifiée');
      Object.assign(d, (await request.json()) as object, { etag: '"v2"' });
      return json(vue(d));
    }),
    http.post(`${API}/depenses/:id/decision`, async ({ params, request }) => {
      const d = etatS6.depenses.find((x) => x.id === params.id)!;
      const corps = (await request.json()) as { decision: 'approuvee' | 'rejetee'; motif?: string };
      if (d.demandeurId === MOI)
        return probleme(422, 'AUTO_VALIDATION_INTERDITE', 'Vous ne pouvez pas valider votre propre dépense');
      const validations = [
        ...(d.validations ?? []),
        {
          valideur: { id: MOI, nom: 'Awa Koné' },
          decision: corps.decision,
          motif: corps.motif ?? null,
          parDelegation: false,
          date: '2027-03-06T10:00:00Z',
        },
      ];
      const approuvees = validations.filter((v) => v.decision === 'approuvee').length;
      Object.assign(d, {
        validations,
        statut:
          corps.decision === 'rejetee'
            ? 'rejetee'
            : approuvees >= (d.validationsRequises ?? 1)
              ? 'validee'
              : 'soumise',
      });
      return json(vue(d));
    }),
    http.post(`${API}/depenses/:id/payer`, ({ params }) => {
      const d = etatS6.depenses.find((x) => x.id === params.id)!;
      const compte = etatS4.comptes.find((c) => c.id === d.compteId)!;
      if ((compte.solde ?? 0) < d.montant)
        return probleme(
          422,
          'SOLDE_INSUFFISANT',
          `Le solde de « ${compte.libelle} » ne couvre pas la dépense`,
        );
      mouvement({
        compteId: compte.id,
        compteLibelle: compte.libelle,
        sens: 'sortie',
        montant: d.montant,
        dateOperation: '2027-03-06',
        origineType: 'depense',
        libelle: `Dépense ${d.numero}`,
        creePar: 'Koffi Yao',
      });
      Object.assign(d, { statut: 'payee', payeeAt: '2027-03-06T10:00:00Z', payeePar: 'Koffi Yao' });
      return json({ ...vue(d, true), alerteSolde: (compte.solde ?? 0) < SEUIL_ALERTE });
    }),
    http.post(`${API}/depenses/:id/annuler`, async ({ params, request }) => {
      const d = etatS6.depenses.find((x) => x.id === params.id)!;
      const { motif } = (await request.json()) as { motif: string };
      Object.assign(d, { statut: 'annulee', motifAnnulation: motif });
      return json(vue(d));
    }),

    // --- Délégations
    http.get(`${API}/delegations`, () => json(etatS6.delegations)),
    http.post(`${API}/delegations`, async ({ request }) => {
      const c = (await request.json()) as Delegation;
      const d: Delegation = {
        ...c,
        id: `dl-${etatS6.delegations.length + 1}`,
        delegantId: MOI,
        delegantNom: 'Awa Koné',
        delegataireNom: 'Koffi Yao',
        annuleeAt: null,
        statut: 'active',
      };
      etatS6.delegations.unshift(d);
      return json(d, 201);
    }),
    http.post(`${API}/delegations/:id/annuler`, ({ params }) => {
      const d = etatS6.delegations.find((x) => x.id === params.id);
      if (!d) return probleme(404, 'INTROUVABLE', 'Délégation introuvable');
      Object.assign(d, { statut: 'annulee', annuleeAt: '2027-03-06T10:00:00Z' });
      return new HttpResponse(null, { status: 204 });
    }),
  ];
}
