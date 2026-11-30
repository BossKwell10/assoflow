import { http, HttpResponse, type JsonBodyType } from 'msw';
import type {
  Acces,
  AssociationPlateforme,
  DemandeAssociation,
  Document,
  DocumentCreation,
  DocumentVersion,
  EntreeAudit,
  MessageTicket,
  ModeleNotification,
  Parametre,
  Session,
  Tache,
  Ticket,
  UtilisateurPlateforme,
} from '../api/generated/modeles';
import { ASSOCIATION, ASSO_A, ASSO_B, jetonFactice, ROLES, utilisateur } from './donnees';
import { EXERCICE_OUVERT_ID, etatS3 } from './serveurSprint3';
import { APPAREIL_TRESORIER_ID } from './serveurSprint5';

/** Handlers du sprint 7 (rapports, audit, documents, support, espace plateforme), alignés sur docs/openapi.yaml. */
export const DOC_STATUTS = '0190a1b2-0000-7000-8000-0000000d0001';
export const TICKET_A = '0190a1b2-0000-7000-8000-0000000c0001';
export const DEMANDE_ID = '0190a1b2-0000-7000-8000-0000000a0d01';
export const UTILISATEUR_VERROUILLE = '0190a1b2-0000-7000-8000-0000000a0e01';
export const AGENT_PLATEFORME = '0193a000-0000-7000-8000-000000000001';

/** Session d'un agent de la plateforme (jeton sans `aid`, aucun accès association). */
export function session_plateforme(role: 'super_admin' | 'support' = 'super_admin'): Session {
  const u = { ...utilisateur({ associations: [] }), rolePlateforme: role };
  return { accessToken: jetonFactice({ pf: role }), expireDans: 600, utilisateur: u };
}

const ADMIN_A: Acces = {
  id: 'acc-admin-a',
  user: {
    id: 'u-president-a',
    telephone: '+2250701020304',
    nom: 'Koné',
    prenoms: 'Awa',
    derniereConnexion: '2027-03-05T14:30:00Z',
    verrouille: false,
  },
  role: ROLES[0]!,
  membreId: null,
  mandatDebut: '2026-01-01',
  mandatFin: null,
  statut: 'actif',
};

export const etatS7: {
  taches: Tache[];
  documents: Document[];
  tickets: Ticket[];
  messages: Map<string, MessageTicket[]>;
  associations: AssociationPlateforme[];
  administrateurs: Acces[];
  demandes: DemandeAssociation[];
  utilisateurs: UtilisateurPlateforme[];
  parametres: Parametre[];
  modeles: ModeleNotification[];
  audit: EntreeAudit[];
  compteur: number;
} = {
  taches: [],
  documents: [],
  tickets: [],
  messages: new Map(),
  associations: [],
  administrateurs: [],
  demandes: [],
  utilisateurs: [],
  parametres: [],
  modeles: [],
  audit: [],
  compteur: 0,
};

const AUDIT: EntreeAudit[] = [
  {
    id: 42,
    date: '2027-03-06T10:00:00Z',
    acteur: { id: 'u-tresorier', nom: 'Koffi Yao' },
    acteurType: 'utilisateur',
    action: 'depense.payer',
    entiteType: 'depense',
    entiteId: 'DEP-2027-000002',
    avant: { statut: 'validee', montant: 100000 },
    apres: { statut: 'payee', montant: 100000 },
    ip: '41.202.1.10',
    hash: 'abc123',
  },
  {
    id: 41,
    date: '2027-03-05T09:00:00Z',
    acteur: { id: 'u1', nom: 'Awa Koné' },
    acteurType: 'utilisateur',
    action: 'membre.modifier',
    entiteType: 'membre',
    entiteId: 'MBR-000001',
    avant: { telephone: '+2250701020304' },
    apres: { telephone: '+2250505050505' },
    ip: null,
    hash: 'def456',
  },
];

export function reinitialiserS7() {
  etatS7.compteur = 0;
  etatS7.taches = [
    {
      id: '0190a1b2-0000-7000-8000-0000000b0001',
      type: 'export_membres',
      statut: 'terminee',
      progression: 100,
      erreur: null,
      resultat: { url: 'https://stockage.test/exports/membres.xlsx', nomFichier: 'membres.xlsx' },
      createdAt: '2027-03-04T08:00:00Z',
      termineAt: '2027-03-04T08:00:05Z',
    },
  ];
  for (const x of etatS7.taches) {
    etatS3.taches.set(x.id, x);
    etatS3.attente.set(x.id, 0);
  }
  etatS7.documents = [
    {
      id: DOC_STATUTS,
      categorie: 'statuts',
      titre: 'Statuts 2010',
      exerciceId: null,
      version: 1,
      documentParentId: null,
      mime: 'application/pdf',
      tailleOctets: 250_000,
      sha256: 'b'.repeat(64),
      partageMembres: true,
      statutUpload: 'recu',
      createdAt: '2027-01-10T09:00:00Z',
    },
    {
      id: '0190a1b2-0000-7000-8000-0000000d0002',
      categorie: 'pv',
      titre: 'PV AG mars',
      exerciceId: EXERCICE_OUVERT_ID,
      version: 2,
      documentParentId: null,
      mime: 'application/pdf',
      tailleOctets: 1_500_000,
      sha256: 'c'.repeat(64),
      partageMembres: false,
      statutUpload: 'recu',
      createdAt: '2027-03-02T09:00:00Z',
    },
  ];
  etatS7.tickets = [
    {
      id: TICKET_A,
      associationId: ASSO_A,
      associationNom: 'Mutuelle de Bécédi',
      sujet: 'SMS non reçus',
      categorie: 'sms',
      priorite: 'normale',
      statut: 'en_cours',
      assigneA: null,
      createdAt: '2027-03-01T10:00:00Z',
      updatedAt: '2027-03-02T10:00:00Z',
    },
  ];
  etatS7.messages = new Map([
    [
      TICKET_A,
      [
        {
          id: 'm1',
          auteur: { id: 'u1', nom: 'Awa Koné' },
          contenu: 'Les membres ne reçoivent plus les reçus par SMS.',
          interne: false,
          createdAt: '2027-03-01T10:00:00Z',
        },
        {
          id: 'm2',
          auteur: { id: 'agent', nom: 'Support AssoFlow' },
          contenu: 'Nous regardons la passerelle.',
          interne: false,
          createdAt: '2027-03-02T10:00:00Z',
        },
      ],
    ],
  ]);
  etatS7.associations = [
    {
      association: { ...ASSOCIATION },
      membresActifs: 120,
      utilisateurs: 4,
      derniereActivite: '2027-03-06T10:00:00Z',
      smsMoisCourant: 320,
      createdAt: '2026-01-02T09:00:00Z',
    },
    {
      association: {
        ...ASSOCIATION,
        id: ASSO_B,
        nom: 'Mutuelle de Bonoua',
        village: 'Bonoua',
        region: 'Sud-Comoé',
        statut: 'suspendue',
        plan: 'premium',
        quotaSmsMensuel: 2000,
      },
      membresActifs: 80,
      utilisateurs: 3,
      derniereActivite: null,
      smsMoisCourant: 0,
      createdAt: '2026-05-02T09:00:00Z',
    },
  ];
  etatS7.administrateurs = [{ ...ADMIN_A, user: { ...ADMIN_A.user } }];
  etatS7.demandes = [
    {
      id: DEMANDE_ID,
      nom: 'Association des ressortissants de Gomon',
      village: 'Gomon',
      region: 'Agnéby-Tiassa',
      recepisseNumero: 'REC-2027-118',
      demandeurNom: 'Ahou Brou',
      demandeurTel: '+2250707070707',
      demandeurRole: 'Présidente',
      pieces: [{ cle: 'demandes/recepisse.pdf', nom: 'recepisse.pdf', mime: 'application/pdf' }],
      statut: 'en_attente',
      motifRejet: null,
      associationId: null,
      createdAt: '2027-03-03T09:00:00Z',
    },
  ];
  etatS7.utilisateurs = [
    {
      id: UTILISATEUR_VERROUILLE,
      telephone: '+2250506070809',
      nom: 'Traoré',
      prenoms: 'Mariam',
      statut: 'actif',
      verrouille: true,
      rolePlateforme: null,
      acces: [
        {
          associationId: ASSO_A,
          associationNom: 'Mutuelle de Bécédi',
          role: { code: 'secretaire', libelle: 'Secrétaire' },
          permissions: [],
        },
      ],
    },
  ];
  etatS7.parametres = [
    { cle: 'supervision.url', valeur: 'https://grafana.assoflow.ci/d/sante' },
    { cle: 'app.version_minimale', valeur: '1.2.0' },
    { cle: 'sms.ordre_fournisseurs', valeur: ['agregateur_a', 'agregateur_b'] },
  ];
  etatS7.modeles = [
    {
      code: 'recu_paiement',
      canal: 'sms',
      langue: 'fr',
      contenu: 'Reçu {{numero_recu}} : {{montant}} FCFA.',
      variables: ['numero_recu', 'montant'],
      libelle: 'Reçu de paiement',
      unites: 1,
    },
  ];
  etatS7.audit = AUDIT.map((e) => ({ ...e }));
}

const API = '*/v1';
const json = (corps: JsonBodyType, status = 200) => HttpResponse.json(corps, { status });
const probleme = (status: number, code: string, detail: string) =>
  HttpResponse.json(
    { type: `https://docs.assoflow.ci/erreurs/${code}`, title: code, status, code, detail },
    { status, headers: { 'content-type': 'application/problem+json' } },
  );
const page = (donnees: JsonBodyType[]) =>
  json({ donnees, page: { curseurSuivant: null, total: donnees.length } });
const sansContenu = () => new HttpResponse(null, { status: 204 });
const nouvelId = (prefixe: string) => {
  etatS7.compteur++;
  return `0190a1b2-0000-7000-8000-${prefixe}${String(etatS7.compteur).padStart(12 - prefixe.length, '0')}`;
};
const motifValide = async (request: Request) => {
  const { motif } = (await request.json()) as { motif?: string };
  return motif && motif.length >= 3 ? motif : undefined;
};

export function handlersSprint7() {
  return [
    // --- Tableau de bord, recouvrement, rapports et tâches
    http.get(`${API}/tableau-de-bord`, ({ request }) => {
      const exerciceId = new URL(request.url).searchParams.get('exerciceId');
      const ancien = exerciceId && exerciceId !== EXERCICE_OUVERT_ID;
      return json({
        exercice: {
          id: exerciceId ?? EXERCICE_OUVERT_ID,
          libelle: ancien ? '2026' : '2027',
          dateDebut: ancien ? '2026-01-01' : '2027-01-01',
          dateFin: ancien ? '2026-12-31' : '2027-12-31',
          statut: ancien ? 'cloture' : 'ouvert',
          clotureAt: null,
        },
        recettes: ancien ? 900000 : 1250000,
        depenses: 430000,
        soldeTotal: 820000,
        soldes: [
          { compteId: 'c1', libelle: 'Caisse', type: 'caisse', solde: 320000, sousSeuil: false },
          { compteId: 'c2', libelle: 'Orange Money', type: 'mobile_money', solde: 500000, sousSeuil: false },
        ],
        membresActifs: 118,
        membresEnRetard: 12,
        tauxRecouvrement: 0.74,
        montantExigible: 600000,
        montantRecouvre: 444000,
        depensesAValider: 2,
        depensesAValiderMontant: 85000,
        depensesAPayer: 1,
        depensesAPayerMontant: 40000,
        projetsEnDepassement: 0,
        projetsDepassement: [],
        alertes: [
          {
            code: 'cotisations_en_retard',
            message: '12 membre(s) en retard de cotisation',
            lien: '/membres?enRetard=true',
          },
          {
            code: 'depenses_a_valider',
            message: '2 dépense(s) à valider (85 000 FCFA)',
            lien: '/depenses?statut=soumise',
          },
          {
            code: 'quota_sms',
            message: 'Quota SMS du mois consommé à 85 % (425/500)',
            lien: '/communication',
          },
        ],
        comparaison: {
          recettesMoisCourant: 95000,
          recettesMoisPrecedent: 210000,
          recettesAnneePrecedente: 980000,
          depensesMoisCourant: 40000,
          depensesMoisPrecedent: 120000,
          depensesAnneePrecedente: 380000,
        },
        parMois: [
          { mois: '2027-01', recettes: 600000, depenses: 150000 },
          { mois: '2027-02', recettes: 555000, depenses: 240000 },
          { mois: '2027-03', recettes: 95000, depenses: 40000 },
        ],
        activiteRecente: [
          {
            date: '2027-03-06T10:00:00Z',
            type: 'paiement',
            libelle: 'Paiement REC-2027-000120 — Jean Kouassi',
            montant: 5000,
            refId: null,
          },
        ],
      });
    }),
    http.get(`${API}/rapports/recouvrement`, () =>
      json({
        debut: '2027-01-01',
        fin: '2027-12-31',
        montantExigible: 600000,
        montantRecouvre: 450000,
        taux: 0.75,
        parCampagne: [
          {
            campagneId: 'ca1',
            libelle: 'Cotisation mensuelle 2027',
            exigible: 600000,
            recouvre: 450000,
            taux: 0.75,
            echeancesEnRetard: 14,
          },
        ],
        parMois: [
          { mois: '2027-01', exigible: 300000, recouvre: 270000, taux: 0.9 },
          { mois: '2027-02', exigible: 300000, recouvre: 180000, taux: 0.6 },
        ],
      }),
    ),
    http.post(`${API}/rapports`, async ({ request }) => {
      const corps = (await request.json()) as { type: string; format: string };
      const id = nouvelId('b');
      const tache: Tache = {
        id,
        type: corps.type,
        statut: 'en_attente',
        progression: 0,
        erreur: null,
        resultat: {
          url: `https://stockage.test/exports/${corps.type}.${corps.format}`,
          nomFichier: `${corps.type}.${corps.format}`,
        },
        createdAt: '2027-03-06T10:00:00Z',
        termineAt: null,
      };
      etatS7.taches.unshift(tache);
      etatS3.taches.set(id, tache);
      etatS3.attente.set(id, 0);
      return json(tache, 202);
    }),
    http.get(`${API}/taches`, () => json(etatS7.taches)),

    // --- Audit
    http.get(`${API}/audit`, ({ request }) => {
      const p = new URL(request.url).searchParams;
      return page(
        etatS7.audit.filter(
          (e) =>
            (!p.get('action') || e.action === p.get('action')) &&
            (!p.get('entiteType') || e.entiteType === p.get('entiteType')),
        ),
      );
    }),

    // --- Documents (URL présignée simulée)
    http.get(`${API}/documents`, ({ request }) => {
      const p = new URL(request.url).searchParams;
      return page(
        etatS7.documents.filter(
          (d) =>
            (!p.get('categorie') || d.categorie === p.get('categorie')) &&
            (!p.get('exerciceId') || d.exerciceId === p.get('exerciceId')),
        ),
      );
    }),
    ...(['', '/:id/versions'] as const).map((suffixe) =>
      http.post(`${API}/documents${suffixe}`, async ({ request, params }) => {
        const corps = (await request.json()) as DocumentCreation & DocumentVersion;
        const parent = etatS7.documents.find((d) => d.id === params.id);
        const document: Document = {
          ...corps,
          id: nouvelId('d'),
          version: parent ? (parent.version ?? 1) + 1 : 1,
          documentParentId: parent?.id ?? null,
          statutUpload: 'en_attente',
          createdAt: '2027-03-06T10:00:00Z',
          ...(parent
            ? {
                titre: corps.titre ?? parent.titre,
                categorie: parent.categorie,
                exerciceId: parent.exerciceId,
                partageMembres: parent.partageMembres,
              }
            : {}),
        };
        etatS7.documents.unshift(document);
        return json(
          {
            document,
            upload: {
              url: `https://stockage.test/documents/${document.id}?sig=x`,
              methode: 'PUT',
              entetes: { 'content-type': corps.mime },
              expireAt: '2027-03-06T10:10:00Z',
            },
          },
          201,
        );
      }),
    ),
    http.put('https://stockage.test/documents/:id', () => new HttpResponse(null, { status: 200 })),
    http.post(`${API}/documents/:id/confirmer`, ({ params }) => {
      const d = etatS7.documents.find((x) => x.id === params.id);
      if (!d) return probleme(404, 'INTROUVABLE', 'Document introuvable');
      Object.assign(d, { statutUpload: 'recu' });
      return json(d);
    }),
    http.patch(`${API}/documents/:id`, async ({ params, request }) => {
      const d = etatS7.documents.find((x) => x.id === params.id);
      if (!d) return probleme(404, 'INTROUVABLE', 'Document introuvable');
      return json(Object.assign(d, (await request.json()) as object));
    }),
    http.get(`${API}/documents/:id/url-telechargement`, ({ params }) =>
      json({
        url: `https://stockage.test/lecture/${String(params.id)}`,
        methode: 'GET',
        expireAt: '2027-03-06T10:05:00Z',
      }),
    ),

    // --- Tickets de l'association
    http.get(`${API}/tickets`, () => page(etatS7.tickets.filter((x) => x.associationId === ASSO_A))),
    http.post(`${API}/tickets`, async ({ request }) => {
      const corps = (await request.json()) as {
        sujet: string;
        categorie: Ticket['categorie'];
        message: string;
      };
      if (!corps.sujet || !corps.message) return probleme(422, 'VALIDATION', 'Sujet et message obligatoires');
      const ticket: Ticket = {
        id: nouvelId('c'),
        associationId: ASSO_A,
        associationNom: 'Mutuelle de Bécédi',
        sujet: corps.sujet,
        categorie: corps.categorie,
        priorite: 'normale',
        statut: 'ouvert',
        assigneA: null,
        createdAt: '2027-03-06T10:00:00Z',
        updatedAt: '2027-03-06T10:00:00Z',
      };
      etatS7.tickets.unshift(ticket);
      etatS7.messages.set(ticket.id!, [
        {
          id: nouvelId('e'),
          auteur: { id: 'u1', nom: 'Awa Koné' },
          contenu: corps.message,
          interne: false,
          createdAt: ticket.createdAt,
        },
      ]);
      return json(ticket, 201);
    }),
    // L'association ne voit jamais les notes internes du support.
    http.get(`${API}/tickets/:id/messages`, ({ params }) =>
      json((etatS7.messages.get(String(params.id)) ?? []).filter((m) => !m.interne)),
    ),
    http.post(`${API}/tickets/:id/messages`, async ({ params, request }) => {
      const corps = (await request.json()) as MessageTicket;
      const m: MessageTicket = {
        id: nouvelId('e'),
        auteur: { id: 'u1', nom: 'Awa Koné' },
        contenu: corps.contenu,
        interne: false,
        createdAt: '2027-03-06T11:00:00Z',
      };
      etatS7.messages.set(String(params.id), [...(etatS7.messages.get(String(params.id)) ?? []), m]);
      return json(m, 201);
    }),

    // --- Plateforme
    http.get(`${API}/plateforme/statistiques`, () =>
      json({
        associationsActives: 42,
        membresActifs: 5210,
        paiements30j: 1830,
        montant30j: 9150000,
        smsMois: 12400,
        appareilsActifs7j: 96,
        rejetsSync7j: 3,
      }),
    ),
    http.get(`${API}/plateforme/associations`, ({ request }) => {
      const p = new URL(request.url).searchParams;
      const q = (p.get('q') ?? '').toLowerCase();
      return page(
        etatS7.associations.filter(
          (a) =>
            (!q || a.association!.nom.toLowerCase().includes(q)) &&
            (!p.get('statut') || a.association!.statut === p.get('statut')) &&
            (!p.get('plan') || a.association!.plan === p.get('plan')),
        ),
      );
    }),
    http.post(`${API}/plateforme/associations`, async ({ request }) => {
      const corps = (await request.json()) as { association: AssociationPlateforme['association'] };
      const a: AssociationPlateforme = {
        association: {
          ...ASSOCIATION,
          ...corps.association!,
          id: nouvelId('a'),
          statut: 'active',
          plan: 'gratuit',
        },
        membresActifs: 0,
        utilisateurs: 1,
        derniereActivite: null,
        smsMoisCourant: 0,
        createdAt: '2027-03-06T10:00:00Z',
      };
      etatS7.associations.push(a);
      return json(a, 201);
    }),
    http.get(`${API}/plateforme/associations/:id`, ({ params }) => {
      const a = etatS7.associations.find((x) => x.association?.id === params.id);
      return a ? json(a) : probleme(404, 'INTROUVABLE', 'Association introuvable');
    }),
    http.patch(`${API}/plateforme/associations/:id`, async ({ params, request }) => {
      const a = etatS7.associations.find((x) => x.association?.id === params.id)!;
      Object.assign(a.association!, (await request.json()) as object);
      return json(a);
    }),
    ...(
      [
        ['suspendre', 'suspendue'],
        ['reactiver', 'active'],
        ['archiver', 'archivee'],
      ] as const
    ).map(([action, statut]) =>
      http.post(`${API}/plateforme/associations/:id/${action}`, async ({ params, request }) => {
        if (!(await motifValide(request))) return probleme(422, 'VALIDATION', 'Motif obligatoire');
        const a = etatS7.associations.find((x) => x.association?.id === params.id)!;
        Object.assign(a.association!, { statut });
        return json(a);
      }),
    ),
    http.get(`${API}/plateforme/associations/:id/historique`, () => page([etatS7.audit[0]!])),
    http.get(`${API}/plateforme/associations/:id/administrateurs`, () => json(etatS7.administrateurs)),
    http.post(`${API}/plateforme/associations/:id/administrateurs`, async ({ request }) => {
      const c = (await request.json()) as { telephone: string; nom: string; prenoms: string; roleId: string };
      const a: Acces = {
        ...ADMIN_A,
        id: nouvelId('f'),
        user: { ...ADMIN_A.user, id: nouvelId('f'), telephone: c.telephone, nom: c.nom, prenoms: c.prenoms },
        role: ROLES.find((r) => r.id === c.roleId) ?? ROLES[0]!,
      };
      etatS7.administrateurs.push(a);
      return json(a, 201);
    }),
    http.get(`${API}/plateforme/demandes`, ({ request }) => {
      const statut = new URL(request.url).searchParams.get('statut');
      return page(etatS7.demandes.filter((d) => !statut || d.statut === statut));
    }),
    http.post(`${API}/plateforme/demandes/:id/valider`, ({ params }) => {
      const d = etatS7.demandes.find((x) => x.id === params.id)!;
      Object.assign(d, { statut: 'validee', associationId: etatS7.associations[0]!.association?.id ?? null });
      return json(etatS7.associations[0]!, 201);
    }),
    http.post(`${API}/plateforme/demandes/:id/rejeter`, async ({ params, request }) => {
      const motif = await motifValide(request);
      if (!motif) return probleme(422, 'VALIDATION', 'Motif obligatoire');
      const d = etatS7.demandes.find((x) => x.id === params.id)!;
      return json(Object.assign(d, { statut: 'rejetee', motifRejet: motif }));
    }),
    http.get(`${API}/plateforme/utilisateurs`, ({ request }) => {
      const q = (new URL(request.url).searchParams.get('q') ?? '').toLowerCase();
      return page(
        etatS7.utilisateurs.filter(
          (u) => !q || `${u.nom} ${u.prenoms} ${u.telephone}`.toLowerCase().includes(q),
        ),
      );
    }),
    http.post(`${API}/plateforme/utilisateurs/:id/reinitialiser-mot-de-passe`, async ({ request }) =>
      (await motifValide(request)) ? sansContenu() : probleme(422, 'VALIDATION', 'Motif obligatoire'),
    ),
    http.post(`${API}/plateforme/utilisateurs/:id/deverrouiller`, ({ params }) => {
      const u = etatS7.utilisateurs.find((x) => x.id === params.id);
      if (u) u.verrouille = false;
      return sansContenu();
    }),
    http.post(`${API}/plateforme/utilisateurs/:id/desactiver`, async ({ params, request }) => {
      if (!(await motifValide(request))) return probleme(422, 'VALIDATION', 'Motif obligatoire');
      const u = etatS7.utilisateurs.find((x) => x.id === params.id);
      if (u) u.statut = 'desactive';
      return sansContenu();
    }),
    http.get(`${API}/plateforme/appareils`, () =>
      page([
        {
          id: APPAREIL_TRESORIER_ID,
          associationId: ASSO_A,
          associationNom: 'Mutuelle de Bécédi',
          nom: 'Tecno Spark 10',
          plateforme: 'android',
          versionApp: '1.2.0',
          prefixeRecu: 'A01',
          utilisateur: { id: 'u-tresorier', nom: 'Koffi Yao' },
          derniereSync: '2027-03-05T09:14:00Z',
          elementsEnAttente: 3,
          rejetsNonAcquittes: 2,
          revoqueAt: null,
          purgeDemandee: false,
          createdAt: '2027-01-05T09:00:00Z',
        },
      ]),
    ),
    http.get(`${API}/plateforme/sms`, () =>
      json([
        { associationId: ASSO_A, nom: 'Mutuelle de Bécédi', quota: 500, unites: 425, tauxRemise: 0.96 },
        { associationId: ASSO_B, nom: 'Mutuelle de Bonoua', quota: 2000, unites: 0, tauxRemise: null },
      ]),
    ),
    http.get(`${API}/plateforme/parametres`, () => json(etatS7.parametres)),
    http.put(`${API}/plateforme/parametres/:cle`, async ({ params, request }) => {
      const p = etatS7.parametres.find((x) => x.cle === params.cle);
      if (!p) return probleme(404, 'INTROUVABLE', 'Paramètre inconnu');
      return json(Object.assign(p, (await request.json()) as object));
    }),
    http.get(`${API}/plateforme/modeles-notification`, () => json(etatS7.modeles)),
    http.put(`${API}/plateforme/modeles-notification/:code/:canal`, async ({ params, request }) => {
      const m = etatS7.modeles.find((x) => x.code === params.code && x.canal === params.canal);
      if (!m) return probleme(404, 'INTROUVABLE', 'Modèle inconnu');
      return json(Object.assign(m, (await request.json()) as object));
    }),
    http.get(`${API}/plateforme/tickets`, ({ request }) => {
      const p = new URL(request.url).searchParams;
      return page(
        etatS7.tickets.filter(
          (x) =>
            (!p.get('statut') || x.statut === p.get('statut')) &&
            (!p.get('priorite') || x.priorite === p.get('priorite')),
        ),
      );
    }),
    http.patch(`${API}/plateforme/tickets/:id`, async ({ params, request }) => {
      const x = etatS7.tickets.find((y) => y.id === params.id)!;
      return json(Object.assign(x, (await request.json()) as object));
    }),
    http.get(`${API}/plateforme/tickets/:id/messages`, ({ params }) =>
      json(etatS7.messages.get(String(params.id)) ?? []),
    ),
    http.post(`${API}/plateforme/tickets/:id/messages`, async ({ params, request }) => {
      const corps = (await request.json()) as MessageTicket;
      const m: MessageTicket = {
        id: nouvelId('e'),
        auteur: { id: AGENT_PLATEFORME, nom: 'Support AssoFlow' },
        contenu: corps.contenu,
        interne: corps.interne ?? false,
        createdAt: '2027-03-06T11:00:00Z',
      };
      etatS7.messages.set(String(params.id), [...(etatS7.messages.get(String(params.id)) ?? []), m]);
      return json(m, 201);
    }),
    http.get(`${API}/plateforme/audit`, () =>
      page([
        {
          ...etatS7.audit[0]!,
          id: 900,
          action: 'association.suspendre',
          acteur: { id: 'pf', nom: 'Super Admin' },
        },
      ]),
    ),
  ];
}
