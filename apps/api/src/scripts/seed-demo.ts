import 'reflect-metadata';
import { createHash } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { PERMISSIONS_ROLES_PLATEFORME, ROLES_SYSTEME, uuidv7 } from '@assoflow/contracts';
import { AppModule } from '../app.module.js';
import type { AuthRequete } from '../common/auth/auth-requete.js';
import { contexteStorage } from '../common/contexte.js';
import { CONFIG, type Config } from '../config.js';
import { DatabaseService, type Tx } from '../infra/database.js';
import { SecretsService } from '../infra/secrets.js';
import { STOCKAGE_OBJETS, type StockageObjets } from '../infra/stockage/stockage-objets.js';
import { AssociationsService } from '../modules/associations/associations.service.js';
import { CategoriesService } from '../modules/associations/categories.service.js';
import { ExercicesService } from '../modules/associations/exercices.service.js';
import { ComptesService } from '../modules/auth/comptes.service.js';
import { chiffrer } from '../modules/auth/domain/chiffrement.js';
import { hmacPoivre } from '../modules/auth/domain/hachage.js';
import { encoderBase32 } from '../modules/auth/domain/totp.js';
import { CampagnesService } from '../modules/cotisations/campagnes.service.js';
import { DepensesService } from '../modules/depenses/depenses.service.js';
import { DocumentsService } from '../modules/documents/documents.service.js';
import { AyantsDroitService } from '../modules/membres/ayants-droit.service.js';
import { FamillesService } from '../modules/membres/familles.service.js';
import { MembresService } from '../modules/membres/membres.service.js';
import { PaiementsService } from '../modules/paiements/paiements.service.js';
import { AssociationsPlateformeService } from '../modules/plateforme/associations-plateforme.service.js';
import { DemandesService } from '../modules/plateforme/demandes.service.js';
import { ReunionsService } from '../modules/reunions/reunions.module.js';
import { PiecesJointesService } from '../modules/sync/pieces-jointes.service.js';
import { TicketsService } from '../modules/tickets/tickets.service.js';
import { TresorerieService } from '../modules/tresorerie/tresorerie.module.js';
import { AccesService } from '../modules/utilisateurs/acces.service.js';
import { Alea, ajouterJours, debutMois, jour } from './demo/alea.js';
import { NOMS, PRENOMS_F, PRENOMS_H, VILLAGES } from './demo/noms.js';

/**
 * Jeu de démonstration pour tester la console à la main (docs/09 §1) — données fictives uniquement (D-002),
 * refusé en production. Tout passe par les services de l'API (RLS, audit chaîné, imputations, mouvements),
 * comme en usage réel ; seuls le rôle plateforme, le verrouillage, le TOTP, le statut « tenue » des réunions et
 * les présences sont écrits en SQL (aucun service ne les expose hors connexion ou synchronisation mobile).
 *
 * Reproductible (graine fixe) et relançable : une association déjà peuplée n'est pas modifiée. Pour repartir de
 * zéro, recréer la base puis `pnpm db:migrate`. Comptes et usage : apps/api/README.md (« Jeu de démonstration »).
 */
const MOT_DE_PASSE = process.env.SEED_MOT_DE_PASSE ?? 'Demo-AssoFlow-2026';
/** Secret TOTP commun à tous les comptes de démo (20 octets) : une seule entrée dans l'application. */
const SECRET_TOTP = Buffer.from('AssoFlow-Demo-TOTP!!', 'utf8');
/**
 * Codes de secours communs à tous les comptes de démo (usage unique par compte ; relancer le seed les restaure).
 * Alphabet de genererCodesSecours : sans i, l, o, 0 ni 1.
 */
const CODES_SECOURS = [
  'secur-aaaaa',
  'secur-bbbbb',
  'secur-ccccc',
  'secur-ddddd',
  'secur-eeeee',
  'secur-fffff',
  'secur-ggggg',
  'secur-hhhhh',
  'secur-jjjjj',
  'secur-kkkkk',
];
const MOIS_HISTORIQUE = 6;

/** Numéros fictifs réservés au jeu de démo : +225 01 00 00 00 NN (comptes), +225 01 98/99 NN NN NN (membres). */
const tel = (n: number) => `+22501000000${String(n).padStart(2, '0')}`;
const COMPTES = {
  presidentA: { telephone: tel(1), nom: 'Démo', prenoms: 'Président' },
  tresoriereA: { telephone: tel(2), nom: 'Kouadio', prenoms: 'Amenan' },
  secretaireA: { telephone: tel(3), nom: 'Brou', prenoms: 'Serge' },
  commissaireVerrouilleA: { telephone: tel(4), nom: 'Assi', prenoms: 'Firmin' },
  presidenteBetSupport: { telephone: tel(11), nom: 'Tanoh', prenoms: 'Estelle' },
  tresorierB: { telephone: tel(12), nom: 'Kra', prenoms: 'Didier' },
  superAdmin: { telephone: tel(21), nom: 'Plateforme', prenoms: 'Super administrateur' },
  support: { telephone: tel(22), nom: 'Plateforme', prenoms: 'Agent support' },
  presidentC: { telephone: tel(31), nom: 'Yapi', prenoms: 'Hervé' },
};
const DEMANDEUR = { telephone: tel(41), nom: 'Kanga', prenoms: 'Ruth' };

const logger = new Logger('seed:demo');
const alea = new Alea(20_260_101);
const maintenant = new Date();

const app = await NestFactory.createApplicationContext(AppModule, { logger: ['warn', 'error'] });
try {
  const config = app.get<Config>(CONFIG);
  if (config.NODE_ENV === 'production') throw new Error('seed:demo est interdit en production (D-002)');
  const db = app.get(DatabaseService);
  const s = {
    associations: app.get(AssociationsService),
    comptes: app.get(ComptesService),
    acces: app.get(AccesService),
    categories: app.get(CategoriesService),
    exercices: app.get(ExercicesService),
    membres: app.get(MembresService),
    familles: app.get(FamillesService),
    ayantsDroit: app.get(AyantsDroitService),
    campagnes: app.get(CampagnesService),
    paiements: app.get(PaiementsService),
    tresorerie: app.get(TresorerieService),
    depenses: app.get(DepensesService),
    piecesJointes: app.get(PiecesJointesService),
    documents: app.get(DocumentsService),
    reunions: app.get(ReunionsService),
    tickets: app.get(TicketsService),
    plateforme: app.get(AssociationsPlateformeService),
    demandes: app.get(DemandesService),
    stockage: app.get<StockageObjets>(STOCKAGE_OBJETS),
  };

  // --- Contextes forgés, comme AuthGuard + ContexteInterceptor pour une requête console.
  const authAsso = (
    userId: string,
    associationId: string,
    role: keyof typeof ROLES_SYSTEME,
  ): AuthRequete => ({
    type: 'acces',
    userId,
    canal: 'console',
    associationId,
    permissions: ROLES_SYSTEME[role].permissions,
    contexte: { requestId: 'seed-demo', userId, associationId },
  });
  const authPlateforme = (userId: string): AuthRequete => ({
    type: 'acces',
    userId,
    canal: 'console',
    rolePlateforme: 'super_admin',
    permissions: PERMISSIONS_ROLES_PLATEFORME.super_admin,
    contexte: { requestId: 'seed-demo', userId, rolePlateforme: 'super_admin' },
  });
  /** Appel de service dans le contexte de requête de `auth` (RLS, audit). */
  const en = <T>(auth: AuthRequete, travail: () => Promise<T>) => contexteStorage.run(auth.contexte, travail);
  const sql = <T>(auth: AuthRequete, travail: (tx: Tx) => Promise<T>) => db.tx(travail, auth.contexte);

  // --- Comptes
  const definirMotDePasse = (userId: string) =>
    db.tx((tx) => s.comptes.initialiserPourDemo(tx, userId, MOT_DE_PASSE), {
      requestId: 'seed-demo',
      userId,
    });

  async function utilisateur(c: { telephone: string; nom: string; prenoms: string }): Promise<string> {
    const { id } = await db.tx((tx) => s.comptes.trouverOuCreer(tx, c), { requestId: 'seed-demo' });
    await definirMotDePasse(id);
    return id;
  }

  /** Association présidée par `p.president` (créée au besoin). */
  async function association(p: Parameters<AssociationsService['creer']>[0]) {
    const existant = await db.tx(
      async (tx) =>
        (await tx.query<{ id: string }>(`SELECT id FROM users WHERE telephone = $1`, [p.president.telephone]))
          .rows[0],
      { requestId: 'seed-demo' },
    );
    const acces =
      existant &&
      (
        await db.tx(
          (tx) =>
            tx.query<{ association_id: string }>(
              `SELECT association_id FROM app_mes_acces() WHERE role_code = 'president' AND association_nom = $1`,
              [p.nom],
            ),
          { requestId: 'seed-demo', userId: existant.id },
        )
      ).rows[0];
    if (existant && acces) {
      const roles = await db.tx(
        async (tx) =>
          Object.fromEntries(
            (await tx.query<{ code: string; id: string }>(`SELECT code, id FROM roles`)).rows.map((r) => [
              r.code,
              r.id,
            ]),
          ) as Record<string, string>,
        { requestId: 'seed-demo', userId: existant.id, associationId: acces.association_id },
      );
      await definirMotDePasse(existant.id);
      return { id: acces.association_id, presidentId: existant.id, roles };
    }
    const a = await s.associations.creer(p);
    await definirMotDePasse(a.presidentUserId);
    return { id: a.associationId, presidentId: a.presidentUserId, roles: a.roles as Record<string, string> };
  }

  async function membreDuBureau(
    president: AuthRequete,
    c: { telephone: string; nom: string; prenoms: string },
    roleId: string,
  ): Promise<string> {
    const deja = await sql(president, async (tx) => {
      const r = await tx.query<{ user_id: string }>(
        `SELECT a.user_id FROM acces_association a JOIN users u ON u.id = a.user_id WHERE u.telephone = $1`,
        [c.telephone],
      );
      return r.rows[0]?.user_id;
    });
    const userId =
      deja ??
      ((await en(president, () => s.acces.inviter(president, { ...c, roleId }))) as { user: { id: string } })
        .user.id;
    await definirMotDePasse(userId);
    return userId;
  }

  const nombreMembres = (auth: AuthRequete) =>
    sql(auth, async (tx) =>
      Number((await tx.query<{ n: string }>(`SELECT count(*) AS n FROM membres`)).rows[0]!.n),
    );

  // --- Plateforme
  const superAdminId = await utilisateur(COMPTES.superAdmin);
  const supportId = await utilisateur(COMPTES.support);
  const sa = authPlateforme(superAdminId);

  // --- Association A : riche (~250 membres, 6 mois d'historique)
  const a = await association({
    nom: 'Mutuelle de développement de Kossou-Démo',
    sigle: 'MDKD',
    type: 'mutuelle_developpement',
    village: 'Kossou',
    region: 'Bélier',
    president: COMPTES.presidentA,
  });
  const presA = authAsso(a.presidentId, a.id, 'president');
  const tresA = authAsso(
    await membreDuBureau(presA, COMPTES.tresoriereA, a.roles.tresorier!),
    a.id,
    'tresorier',
  );
  await membreDuBureau(presA, COMPTES.secretaireA, a.roles.secretaire!);
  const commissaireA = await membreDuBureau(presA, COMPTES.commissaireVerrouilleA, a.roles.commissaire!);
  if ((await nombreMembres(presA)) === 0) await peuplerA(presA, tresA);
  else logger.warn('Association A déjà peuplée : inchangée.');

  // --- Association B : petite, présidée par un agent support (bascule entre les espaces)
  const b = await association({
    nom: 'Association des ressortissants de Gbolou-Démo',
    sigle: 'ARGD',
    type: 'association',
    village: 'Gbolou',
    region: 'Gbêkê',
    president: COMPTES.presidenteBetSupport,
  });
  const presB = authAsso(b.presidentId, b.id, 'president');
  const tresB = authAsso(
    await membreDuBureau(presB, COMPTES.tresorierB, b.roles.tresorier!),
    b.id,
    'tresorier',
  );
  if ((await nombreMembres(presB)) === 0) await peuplerB(presB, tresB);
  else logger.warn('Association B déjà peuplée : inchangée.');

  // --- Association C : suspendue (écrans P2/P3)
  const c = await association({
    nom: 'Mutuelle sociale de Tiassalé-Démo',
    type: 'mutuelle_sociale',
    village: 'Tiassalé',
    region: 'Agnéby-Tiassa',
    president: COMPTES.presidentC,
  });
  const statutC = await sql(
    sa,
    async (tx) =>
      (await tx.query<{ statut: string }>(`SELECT statut FROM associations WHERE id = $1`, [c.id])).rows[0]
        ?.statut,
  );
  if (statutC === 'active')
    await s.plateforme.changerStatut(
      sa,
      c.id,
      'suspendre',
      'Récépissé expiré, renouvellement demandé (démo)',
    );

  // --- Demande d'association en attente (P5)
  const demandeEnAttente = await sql(
    sa,
    async (tx) =>
      (
        await tx.query(
          `SELECT 1 FROM demandes_association WHERE demandeur_tel = $1 AND statut = 'en_attente'`,
          [DEMANDEUR.telephone],
        )
      ).rowCount,
  );
  if (!demandeEnAttente)
    await s.demandes.deposer({
      nom: 'Coopérative des femmes de Daoukro-Démo',
      village: 'Daoukro',
      region: 'Iffou',
      recepisseNumero: 'REC-DEMO-2026-041',
      demandeurNom: `${DEMANDEUR.prenoms} ${DEMANDEUR.nom}`,
      demandeurTel: DEMANDEUR.telephone,
      demandeurRole: 'Présidente du bureau provisoire',
    });

  // --- SQL seulement : rôles plateforme, verrouillage durable, TOTP commun
  await db.tx(
    async (tx) => {
      await tx.query(`UPDATE users SET role_plateforme = 'super_admin' WHERE id = $1`, [superAdminId]);
      await tx.query(`UPDATE users SET role_plateforme = 'support' WHERE id = ANY($1)`, [
        [supportId, b.presidentId],
      ]);
      await tx.query(
        `UPDATE users SET verrouille_jusqua = now() + interval '30 days', echecs_connexion = 0,
                          verrouillages_recents = 1, dernier_verrouillage = now() WHERE id = $1`,
        [commissaireA],
      );
    },
    { requestId: 'seed-demo' },
  );
  const totpPrepare = Boolean(config.FIELD_ENCRYPTION_KEY && config.OTP_PEPPER);
  if (totpPrepare) {
    const chiffre = chiffrer(SECRET_TOTP, app.get(SecretsService).cleChiffrement);
    await db.tx(
      (tx) =>
        tx.query(
          `UPDATE users SET totp_secret_chiffre = $1, totp_actif = true, totp_dernier_pas = NULL,
                            codes_secours_hash = $3
            WHERE telephone = ANY($2)`,
          [
            chiffre,
            Object.values(COMPTES).map((x) => x.telephone),
            CODES_SECOURS.map((c) => hmacPoivre(c, app.get(SecretsService).poivreOtp)),
          ],
        ),
      { requestId: 'seed-demo' },
    );
  }

  console.log(
    [
      '',
      'Jeu de démonstration prêt.',
      `Mot de passe de tous les comptes : ${MOT_DE_PASSE}`,
      totpPrepare
        ? `Secret TOTP commun à tous les comptes : ${encoderBase32(SECRET_TOTP)}\n` +
          `Codes de secours (usage unique par compte) : ${CODES_SECOURS.join(', ')}`
        : 'TOTP : FIELD_ENCRYPTION_KEY et OTP_PEPPER absents du .env ; chaque compte activera le sien à la 1re connexion.',
      ...Object.entries(COMPTES).map(([cle, x]) => `  ${x.telephone}  ${cle}`),
      '',
    ].join('\n'),
  );

  // ------------------------------------------------------------------------------------------------------------

  async function peuplerA(pres: AuthRequete, tres: AuthRequete) {
    const debutHistorique = debutMois(maintenant, MOIS_HISTORIQUE);
    const exercices = await exercicesCouvrant(pres, debutHistorique);
    const courant = exercices.at(-1)!;

    const diaspora = await en(pres, () =>
      s.categories.creer(pres, 'membre', {
        libelle: 'Ressortissant (diaspora)',
        description: 'Vit hors du village',
      }),
    );
    const jeunes = await en(pres, () =>
      s.categories.creer(pres, 'membre', { libelle: 'Jeune (moins de 25 ans)' }),
    );
    const membres = await creerMembres(pres, '99', {
      familles: 60,
      isoles: 70,
      categories: [null, null, null, diaspora.id as string, jeunes.id as string],
    });
    logger.warn(`A : ${membres.length} membres créés.`);

    const caisse = await caisseDe(pres);
    const banque = await en(pres, () =>
      s.tresorerie.creerCompte(pres, {
        type: 'banque',
        libelle: 'Compte COOPEC Bouaké',
        banqueOuOperateur: 'COOPEC',
        numeroCompte: 'CI-DEMO-0042',
        soldeInitial: 450_000,
        dateSoldeInitial: jour(debutHistorique),
      }),
    );
    const orange = await en(pres, () =>
      s.tresorerie.creerCompte(pres, {
        type: 'mobile_money',
        libelle: 'Orange Money de la mutuelle',
        banqueOuOperateur: 'Orange',
        numeroCompte: '+2250100000090',
        dateSoldeInitial: jour(debutHistorique),
      }),
    );

    // Campagnes : cotisation mensuelle sur tout l'historique, contribution exceptionnelle récente.
    for (const e of exercices) {
      const debut = e.date_debut > jour(debutHistorique) ? e.date_debut : jour(debutHistorique);
      await campagneActive(pres, {
        exerciceId: e.id,
        libelle: `Cotisation mensuelle ${e.date_debut.slice(0, 4)}`,
        type: 'ordinaire',
        montant: 2_000,
        periodicite: 'mensuelle',
        jourEcheance: 5,
        dateDebut: debut,
        dateFin: e.date_fin,
      });
    }
    const debutFoyer = jour(ajouterJours(maintenant, -75));
    const foyer = await campagneActive(pres, {
      exerciceId: courant.id,
      libelle: 'Construction du foyer des jeunes',
      type: 'exceptionnelle',
      motif: 'projet',
      montant: 25_000,
      periodicite: 'unique',
      dateDebut: debutFoyer > courant.date_debut ? debutFoyer : courant.date_debut,
      dateFin: courant.date_fin,
    });

    // Paiements : bons payeurs, irréguliers et retardataires ; espèces ou Orange Money ; dans l'ordre des dates.
    const paiements: Paiement[] = [];
    for (const m of membres) {
      const assiduite = alea.choix([0.95, 0.95, 0.95, 0.7, 0.7, 0.3]);
      for (let mois = MOIS_HISTORIQUE; mois >= 0; mois--) {
        if (!alea.chance(assiduite)) continue;
        const date = ajouterJours(debutMois(maintenant, mois), alea.entier(2, 26));
        if (date.getTime() > maintenant.getTime() - 3_600_000) continue;
        paiements.push(paiement(m, alea.chance(0.15) ? 4_000 : 2_000, date, caisse, orange.id));
      }
      if (alea.chance(0.35)) {
        const date = ajouterJours(maintenant, -alea.entier(1, 60));
        paiements.push({
          ...paiement(m, alea.chance(0.6) ? 25_000 : 10_000, date, caisse, orange.id),
          campagneId: foyer,
        });
      }
    }
    paiements.sort((x, y) => x.datePaiement.localeCompare(y.datePaiement));
    for (const [i, p] of paiements.entries()) {
      await en(tres, () => s.paiements.creer(tres, p));
      if ((i + 1) % 250 === 0) logger.warn(`A : ${i + 1}/${paiements.length} paiements…`);
    }
    logger.warn(`A : ${paiements.length} paiements enregistrés.`);

    await en(tres, () =>
      s.tresorerie.transferer(tres, {
        compteSourceId: caisse,
        compteDestId: banque.id,
        montant: 300_000,
        dateTransfert: jour(ajouterJours(maintenant, -30)),
        libelle: 'Dépôt des cotisations à la COOPEC',
      }),
    );

    // Dépenses : saisies par la trésorière, décidées par le président ; deux payées avec facture.
    const categories = await sql(pres, async (tx) =>
      Object.fromEntries(
        (
          await tx.query<{ nature: string; id: string }>(
            `SELECT DISTINCT ON (nature) nature, id FROM categories_depense ORDER BY nature, created_at`,
          )
        ).rows.map((r) => [r.nature, r.id]),
      ),
    );
    const depense = async (
      libelle: string,
      montant: number,
      nature: string,
      ilYa: number,
      beneficiaire: string,
      suite: 'payee' | 'approuvee' | 'rejetee' | 'soumise',
    ) => {
      const id = uuidv7();
      await en(tres, () =>
        s.depenses.creer(tres, {
          id,
          libelle,
          montant,
          dateDepense: jour(ajouterJours(maintenant, -ilYa)),
          categorieId: categories[nature] ?? categories.fonctionnement!,
          beneficiaire,
          compteId: caisse,
        }),
      );
      if (suite === 'soumise') return;
      await en(pres, () =>
        s.depenses.decider(
          pres,
          id,
          suite === 'rejetee'
            ? { decision: 'rejetee', motif: 'Pas de justificatif du transporteur' }
            : { decision: 'approuvee' },
        ),
      );
      if (suite !== 'payee') return;
      const pj = uuidv7();
      const contenu = pdf(`Facture : ${libelle}`);
      await en(tres, () =>
        s.piecesJointes.declarer(tres, {
          id: pj,
          entiteType: 'depense',
          entiteId: id,
          mime: 'application/pdf',
          tailleOctets: contenu.length,
          sha256: sha256(contenu),
        }),
      );
      await deposerSelonCle(tres, 'pieces_jointes', pj, contenu);
      await en(tres, () => s.piecesJointes.confirmer(tres, pj));
      await en(tres, () => s.depenses.payer(tres, id));
    };
    await depense(
      'Achat de 40 chaises pour le foyer',
      85_000,
      'fonctionnement',
      40,
      'Quincaillerie du marché',
      'payee',
    );
    await depense('Aide au décès (famille Kouadio)', 50_000, 'aide_sociale', 25, 'Famille Kouadio', 'payee');
    await depense(
      'Impression des cartes de membre',
      40_000,
      'fonctionnement',
      12,
      'Imprimerie du Bélier',
      'approuvee',
    );
    await depense(
      'Frais de transport pour l’AG',
      15_000,
      'fonctionnement',
      20,
      'Transport Kossou',
      'rejetee',
    );
    await depense('Réfection de la pompe du village', 350_000, 'projet', 5, 'Hydro-Services CI', 'soumise');
    await depense('Fournitures de bureau', 12_500, 'fonctionnement', 3, 'Librairie de Kossou', 'soumise');

    // Réunions : deux tenues avec présences, une à venir (non convoquée : pas de SMS de masse).
    const participants = membres.filter(() => alea.chance(0.5)).slice(0, 120);
    await reunionTenue(pres, 'ag_ordinaire', 'Assemblée générale ordinaire', 60, participants);
    await reunionTenue(pres, 'bureau', 'Réunion du bureau : budget du foyer', 21, participants.slice(0, 8));
    await en(pres, () =>
      s.reunions.creer(pres, {
        type: 'ag_extraordinaire',
        titre: 'AG extraordinaire : lancement des travaux du foyer',
        debut: ajouterJours(maintenant, 21).toISOString(),
        lieu: 'Place publique de Kossou',
        ordreDuJour: '1. Point sur la collecte\n2. Choix de l’entreprise\n3. Divers',
      }),
    );

    for (const [categorie, titre] of [
      ['statuts', 'Statuts de la mutuelle'],
      ['reglement_interieur', 'Règlement intérieur'],
      ['pv', 'PV de l’assemblée générale ordinaire'],
    ] as const) {
      const contenu = pdf(titre);
      const { document } = await en(pres, () =>
        s.documents.declarer(pres, {
          categorie,
          titre,
          exerciceId: courant.id,
          partageMembres: categorie !== 'pv',
          mime: 'application/pdf',
          tailleOctets: contenu.length,
          sha256: sha256(contenu),
        }),
      );
      await deposerSelonCle(pres, 'documents', document.id, contenu);
      await en(pres, () => s.documents.confirmer(pres, document.id));
    }

    for (const m of membres.slice(-4))
      await en(pres, () => s.membres.changerEtat(pres, m, 'desactiver', 'Départ du village'));
    await en(pres, () =>
      s.membres.changerEtat(pres, membres.at(-5)!, 'suspendre', 'Cotisations impayées depuis un an'),
    );

    await s.tickets.ouvrir(tres, {
      sujet: 'Paiement Orange Money absent de la liste',
      categorie: 'paiement',
      message: 'Un membre dit avoir payé 2 000 F par Orange Money hier, je ne le vois pas dans la liste.',
    });
  }

  async function peuplerB(pres: AuthRequete, tres: AuthRequete) {
    const exercices = await exercicesCouvrant(pres, debutMois(maintenant, MOIS_HISTORIQUE));
    const courant = exercices.at(-1)!;
    const membres = await creerMembres(pres, '98', { familles: 8, isoles: 25, categories: [null] });
    logger.warn(`B : ${membres.length} membres créés.`);
    const caisse = await caisseDe(pres);
    await campagneActive(pres, {
      exerciceId: courant.id,
      libelle: `Cotisation annuelle ${courant.date_debut.slice(0, 4)}`,
      type: 'ordinaire',
      montant: 12_000,
      periodicite: 'annuelle',
      dateDebut: courant.date_debut,
      dateFin: courant.date_fin,
    });
    const debutPossible = new Date(`${courant.date_debut}T08:00:00Z`).getTime();
    const paiements = membres
      .filter(() => alea.chance(0.6))
      .map((m) => {
        const date = new Date(
          Math.max(debutPossible, ajouterJours(maintenant, -alea.entier(1, 150)).getTime()),
        );
        return paiement(m, alea.chance(0.7) ? 12_000 : 6_000, date, caisse, null);
      })
      .sort((x, y) => x.datePaiement.localeCompare(y.datePaiement));
    for (const p of paiements) await en(tres, () => s.paiements.creer(tres, p));
    await s.tickets.ouvrir(pres, {
      sujet: 'Code SMS non reçu à la connexion',
      categorie: 'connexion',
      message: 'Le trésorier ne reçoit pas le code de vérification depuis ce matin.',
    });
  }

  // --- Aides de peuplement

  /** Exercices ouverts couvrant [debut, aujourd'hui] ; crée l'exercice précédent si l'historique y déborde. */
  async function exercicesCouvrant(pres: AuthRequete, debut: Date) {
    const lire = () =>
      sql(
        pres,
        async (tx) =>
          (
            await tx.query<{ id: string; date_debut: string; date_fin: string }>(
              `SELECT id, date_debut::text, date_fin::text FROM exercices WHERE statut = 'ouvert' ORDER BY date_debut`,
            )
          ).rows,
      );
    let exercices = await lire();
    const premier = exercices[0]!;
    if (jour(debut) < premier.date_debut) {
      const d = new Date(`${premier.date_debut}T00:00:00Z`);
      const precedent = new Date(Date.UTC(d.getUTCFullYear() - 1, d.getUTCMonth(), 1));
      await en(pres, () =>
        s.exercices.creer(pres, {
          libelle: `Exercice ${precedent.getUTCFullYear()}`,
          dateDebut: jour(precedent),
          dateFin: jour(ajouterJours(d, -1)),
        }),
      );
      exercices = await lire();
    }
    return exercices;
  }

  /** Familles (chef avec téléphone, 1 à 3 proches, parfois un enfant ayant droit) puis membres isolés. */
  async function creerMembres(
    pres: AuthRequete,
    prefixeTel: string,
    o: { familles: number; isoles: number; categories: (string | null)[] },
  ): Promise<string[]> {
    const ids: string[] = [];
    const telephones = new Set<string>();
    const nouveau = async (nom: string, avecTelephone: boolean, familleId?: string, adulte = true) => {
      const femme = alea.chance(0.5);
      const age = adulte ? alea.entier(22, 75) : alea.entier(16, 21);
      const naissance = new Date(
        Date.UTC(maintenant.getUTCFullYear() - age, alea.entier(0, 11), alea.entier(1, 28)),
      );
      let telephone: string | undefined;
      while (avecTelephone && (!telephone || telephones.has(telephone)))
        telephone = `+22501${prefixeTel}${String(alea.entier(0, 999_999)).padStart(6, '0')}`;
      if (telephone) telephones.add(telephone);
      const categorie = alea.choix(o.categories);
      const id = uuidv7();
      await en(pres, () =>
        s.membres.creer(pres, {
          id,
          nom,
          prenoms: femme ? alea.choix(PRENOMS_F) : alea.choix(PRENOMS_H),
          sexe: femme ? 'F' : 'M',
          dateNaissance: jour(naissance),
          ...(telephone ? { telephone } : {}),
          ...(familleId ? { familleId } : {}),
          ...(categorie ? { categorieId: categorie } : {}),
          dateAdhesion: jour(ajouterJours(maintenant, -alea.entier(200, 3_000))),
          statutAdhesion: alea.chance(0.08) ? 'dormant' : 'actif',
          confirmationDoublon: true,
          consentement: { traitementDonnees: true, canal: alea.chance(0.7) ? 'papier' : 'console' },
        }),
      );
      ids.push(id);
      return id;
    };
    for (let f = 0; f < o.familles; f++) {
      const nom = alea.choix(NOMS);
      const chef = await nouveau(nom, true);
      const { dto } = await en(pres, () =>
        s.familles.creer(pres, {
          nom: `Famille ${nom}`,
          chefFamilleId: chef,
          villageOrigine: alea.choix(VILLAGES),
        }),
      );
      for (let k = alea.entier(1, 3); k > 0; k--)
        await nouveau(nom, alea.chance(0.3), dto.id, alea.chance(0.8));
      if (alea.chance(0.5))
        await en(pres, () =>
          s.ayantsDroit.creer(pres, chef, {
            nom,
            prenoms: alea.choix([...PRENOMS_F, ...PRENOMS_H]),
            lien: 'enfant',
            dateNaissance: jour(ajouterJours(maintenant, -alea.entier(365, 14 * 365))),
          }),
        );
    }
    for (let i = 0; i < o.isoles; i++) await nouveau(alea.choix(NOMS), true);
    return ids;
  }

  function caisseDe(pres: AuthRequete) {
    return sql(
      pres,
      async (tx) =>
        (
          await tx.query<{ id: string }>(
            `SELECT id FROM comptes_tresorerie WHERE type = 'caisse' ORDER BY created_at LIMIT 1`,
          )
        ).rows[0]!.id,
    );
  }

  async function campagneActive(
    pres: AuthRequete,
    p: Parameters<CampagnesService['creer']>[1],
  ): Promise<string> {
    const campagne = (await en(pres, () => s.campagnes.creer(pres, p))) as { id: string };
    await en(pres, () => s.campagnes.activer(pres, campagne.id));
    return campagne.id;
  }

  type Paiement = Parameters<PaiementsService['creer']>[1];
  function paiement(
    membreId: string,
    montant: number,
    date: Date,
    caisse: string,
    mobileMoney: string | null,
  ): Paiement {
    const om = mobileMoney !== null && alea.chance(0.3);
    return {
      id: uuidv7(),
      membreId,
      montant,
      mode: om ? 'mobile_money' : 'especes',
      ...(om ? { operateurMm: 'orange', referenceExterne: `OM${alea.entier(10_000_000, 99_999_999)}` } : {}),
      compteId: om ? mobileMoney : caisse,
      datePaiement: date.toISOString(),
    } as Paiement;
  }

  async function reunionTenue(
    pres: AuthRequete,
    type: 'ag_ordinaire' | 'bureau',
    titre: string,
    ilYa: number,
    membres: string[],
  ) {
    const reunion = (await en(pres, () =>
      s.reunions.creer(pres, {
        type,
        titre,
        debut: ajouterJours(maintenant, -ilYa).toISOString(),
        lieu: 'Foyer de Kossou',
        ordreDuJour: '1. Bilan financier\n2. Projet du foyer des jeunes\n3. Divers',
      }),
    )) as { id: string };
    await sql(pres, async (tx) => {
      await tx.query(`UPDATE reunions SET statut = 'tenue' WHERE id = $1`, [reunion.id]);
      for (const m of membres)
        await tx.query(
          `INSERT INTO presences (association_id, reunion_id, membre_id, statut)
           VALUES (app_association_id(), $1, $2, $3) ON CONFLICT DO NOTHING`,
          [reunion.id, m, alea.choix(['present', 'present', 'present', 'excuse', 'absent'])],
        );
    });
  }

  /** Dépose le contenu sous la clé enregistrée par la déclaration (comme le téléversement réel). */
  async function deposerSelonCle(
    auth: AuthRequete,
    table: 'documents' | 'pieces_jointes',
    id: string,
    contenu: Buffer,
  ) {
    const cle = await sql(
      auth,
      async (tx) =>
        (await tx.query<{ cle_stockage: string }>(`SELECT cle_stockage FROM ${table} WHERE id = $1`, [id]))
          .rows[0]!.cle_stockage,
    );
    await s.stockage.deposer(cle, contenu, 'application/pdf');
  }
} finally {
  await app.close();
}

function sha256(contenu: Buffer) {
  return createHash('sha256').update(contenu).digest('hex');
}

/** PDF minimal valide d'une page portant `titre` (ASCII). */
function pdf(titre: string): Buffer {
  const texte = titre
    .normalize('NFD')
    .replace(/[^\x20-\x7e]/g, '')
    .replace(/[()\\]/g, '');
  const flux = `BT /F1 18 Tf 72 720 Td (${texte}) Tj ET`;
  const objets = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${flux.length} >>\nstream\n${flux}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let corps = '%PDF-1.4\n';
  const positions: number[] = [];
  objets.forEach((o, i) => {
    positions.push(corps.length);
    corps += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = corps.length;
  corps += `xref\n0 ${objets.length + 1}\n0000000000 65535 f \n`;
  for (const p of positions) corps += `${String(p).padStart(10, '0')} 00000 n \n`;
  corps += `trailer\n<< /Size ${objets.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(corps, 'latin1');
}
