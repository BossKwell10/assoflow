import { uuidv7 } from '@assoflow/contracts';
import { unzipSync } from 'fflate';
import { createHash, randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FilesService } from '../src/infra/files/files.js';
import { STOCKAGE_OBJETS, type StockageObjets } from '../src/infra/stockage/stockage-objets.js';
import { ChaineAuditService } from '../src/modules/conservation/chaine-audit.service.js';
import type { ManifesteExport } from '../src/modules/conservation/export-complet.service.js';
import { MOTIF_ANONYMISATION_PURGE, PurgesService } from '../src/modules/conservation/purges.service.js';
import {
  activerCompte,
  appeler,
  baseDisponible,
  connecterMobile,
  demarrer,
  IMAGES,
  jetonPourRole,
  multipart,
  telephoneFictif,
  type Banc,
} from './outils-integration.js';

const sha256 = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex');

/**
 * E10-04 (purges et durées de conservation, docs/03 §10), vérification de la chaîne d'audit (job
 * `audit.verifier_chaine`, fonction `app_verifier_chaine_audit`) et E10-05 (export complet d'une association,
 * RF-SUP-055). Les données anciennes sont datées artificiellement par le client propriétaire.
 */
describe.skipIf(!baseDisponible)(
  'conservation, chaîne d’audit et export complet (intégration PostgreSQL)',
  () => {
    let b: Banc;
    let files: FilesService;
    let stockage: StockageObjets;
    let A: Awaited<ReturnType<Banc['associations']['creer']>>;
    let jetonP: string;
    let presidentId: string;

    async function creerMembre(nom: string) {
      const r = await appeler(b, 'POST', '/v1/membres', {
        jeton: jetonP,
        corps: {
          id: uuidv7(),
          nom,
          prenoms: 'Conservation',
          telephone: telephoneFictif(),
          consentement: { traitementDonnees: true, canal: 'console' },
        },
      });
      expect(r.statusCode, r.body).toBe(201);
      return r.json() as { id: string; numero: string };
    }

    async function desactiver(id: string) {
      const r = await appeler(b, 'POST', `/v1/membres/${id}/desactiver`, {
        jeton: jetonP,
        corps: { motif: 'Départ' },
      });
      expect(r.statusCode, r.body).toBe(200);
    }

    async function associationAvecPresident(nom: string) {
      const tel = telephoneFictif();
      const a = await b.associations.creer({
        nom,
        village: 'Daloa',
        region: 'Haut-Sassandra',
        president: { telephone: tel, nom: 'Bamba', prenoms: 'Awa' },
      });
      await activerCompte(b, tel);
      const c = await connecterMobile(b, tel);
      return { a, jeton: c.accessToken, userId: c.utilisateur.id };
    }

    beforeAll(async () => {
      b = await demarrer();
      files = b.app.get(FilesService);
      stockage = b.app.get<StockageObjets>(STOCKAGE_OBJETS);
      const p = await associationAvecPresident('Mutuelle Test-Conservation');
      A = p.a;
      jetonP = p.jeton;
      presidentId = p.userId;
    });

    afterAll(async () => {
      await b?.fermer();
    });

    it('E10-04 : purge.donnees applique les durées de conservation, idempotente, tracée', async () => {
      const o = b.owner;
      const aid = A.associationId;
      const h = (n: number) => `now() - interval '${n} hours'`;
      const j = (n: number) => `now() - interval '${n} days'`;

      // Hors tenant : OTP, sessions, idempotence plateforme, demandes rejetées.
      const tel = telephoneFictif();
      const otp = async (age: string) =>
        (
          await o.query<{ id: string }>(
            `INSERT INTO otp_codes (telephone, but, code_hash, expire_at, created_at)
           VALUES ($1, 'connexion', 'x', ${age}, ${age}) RETURNING id`,
            [tel],
          )
        ).rows[0]!.id;
      const otpVieux = await otp(h(25));
      const otpRecent = await otp(h(23));

      const session = async (revoque: string | null, expire: string, remplacePar: string | null = null) =>
        (
          await o.query<{ id: string }>(
            `INSERT INTO sessions (user_id, refresh_hash, famille_id, canal, expire_at, revoque_at, remplace_par)
           VALUES ($1, $2, $3, 'mobile', ${expire}, ${revoque ?? 'NULL'}, $4) RETURNING id`,
            [presidentId, randomUUID(), randomUUID(), remplacePar],
          )
        ).rows[0]!.id;
      const sessionExpiree = await session(null, j(91));
      const sessionRevoquee = await session(j(91), `now() + interval '1 day'`);
      // Rotation récente dont la session d'origine (révoquée il y a 91 jours) disparaît : le lien est rompu, pas la purge.
      const sessionRecente = await session(j(10), `now() + interval '20 days'`, sessionRevoquee);
      const sessionActive = await session(null, `now() + interval '20 days'`);

      const idemP = async (age: string) => {
        const cle = randomUUID();
        await o.query(
          `INSERT INTO idempotence_plateforme (user_id, cle, empreinte_requete, statut_http, reponse, created_at)
         VALUES ($1, $2, 'e', 201, '{}', ${age})`,
          [presidentId, cle],
        );
        return cle;
      };
      const idemPVieille = await idemP(j(8));
      const idemPRecente = await idemP(j(6));

      const piece = `demandes/${randomUUID()}/recepisse.pdf`;
      await stockage.deposer(piece, Buffer.from('%PDF-1.4 piece'), 'application/pdf');
      const demande = async (statut: string, age: string, pieces: unknown[] = []) =>
        (
          await o.query<{ id: string }>(
            `INSERT INTO demandes_association (nom, village, region, demandeur_nom, demandeur_tel, demandeur_role,
                                             pieces, statut, traite_at, created_at)
           VALUES ('Demande', 'V', 'R', 'D', $1, 'président', $2, $3, ${age}, ${age}) RETURNING id`,
            [telephoneFictif(), JSON.stringify(pieces), statut],
          )
        ).rows[0]!.id;
      const demandeVieille = await demande('rejetee', j(366), [
        { cle: piece, nom: 'r.pdf', mime: 'application/pdf' },
      ]);
      const demandeRecente = await demande('rejetee', j(300));
      const demandeEnAttente = await demande('en_attente', j(400));

      // Tenant : notifications, idempotence, membres désactivés.
      const notification = async (statut: string, age: string) =>
        (
          await o.query<{ id: string }>(
            `INSERT INTO notifications (association_id, canal, modele_code, destinataire, contenu, statut, unites,
                                      created_at)
           VALUES ($1, 'sms', 'rappel_avant', '+2250102030405', 'Rappel secret', $2, 2, ${age}) RETURNING id`,
            [aid, statut],
          )
        ).rows[0]!.id;
      const notifVieille = await notification('remise', j(400));
      const notifRecente = await notification('envoyee', j(300));
      const notifEnAttente = await notification('en_attente', j(400));

      const idem = async (age: string) => {
        const cle = randomUUID();
        await o.query(
          `INSERT INTO idempotence (association_id, cle, user_id, empreinte_requete, statut_http, reponse, created_at)
         VALUES ($1, $2, $3, 'e', 201, '{}', ${age})`,
          [aid, cle, presidentId],
        );
        return cle;
      };
      const idemVieille = await idem(j(8));
      const idemRecente = await idem(j(6));

      const ancien = await creerMembre('Ancien');
      const recent = await creerMembre('Recent');
      const actif = await creerMembre('Actif');
      const photo = multipart(IMAGES.jpeg, 'photo.jpg', 'image/jpeg');
      expect(
        (
          await appeler(b, 'PUT', `/v1/membres/${ancien.id}/photo`, {
            jeton: jetonP,
            corps: photo.corps,
            entetes: photo.entetes,
          })
        ).statusCode,
      ).toBe(200);
      await desactiver(ancien.id);
      await desactiver(recent.id);
      // La date de désactivation est posée par trigger (0012), quel que soit le chemin.
      const dates = await o.query<{ id: string; desactive_at: Date | null; photo_cle: string | null }>(
        `SELECT id, desactive_at, photo_cle FROM membres WHERE id = ANY($1::uuid[])`,
        [[ancien.id, recent.id, actif.id]],
      );
      const parId = new Map(dates.rows.map((r) => [r.id, r]));
      expect(parId.get(ancien.id)!.desactive_at).toBeInstanceOf(Date);
      expect(parId.get(actif.id)!.desactive_at).toBeNull();
      const cle = parId.get(ancien.id)!.photo_cle!;
      expect(await stockage.contenu(cle)).not.toBeNull();
      await o.query(`UPDATE membres SET desactive_at = now() - interval '5 years 1 day' WHERE id = $1`, [
        ancien.id,
      ]);
      await o.query(`UPDATE membres SET desactive_at = now() - interval '4 years' WHERE id = $1`, [
        recent.id,
      ]);

      const financiersAvant = await o.query<{ n: string }>(
        `SELECT (SELECT count(*) FROM paiements) + (SELECT count(*) FROM mouvements)
              + (SELECT count(*) FROM audit_log WHERE association_id = $1) AS n`,
        [aid],
      );

      const purges = b.app.get(PurgesService);
      const bilan = await purges.executer();
      expect(bilan).toMatchObject({
        durees: {
          notificationsJours: expect.any(Number),
          sessionsJours: expect.any(Number),
          otpHeures: 24,
          idempotenceJours: 7,
          membresDesactivesAnnees: 5,
        },
        associationsEnEchec: 0,
      });
      expect(bilan.otpSupprimes).toBeGreaterThanOrEqual(1);
      expect(bilan.sessionsSupprimees).toBeGreaterThanOrEqual(2);
      expect(bilan.demandesRejeteesSupprimees).toBeGreaterThanOrEqual(1);
      expect(bilan.notificationsEffacees).toBeGreaterThanOrEqual(1);
      expect(bilan.membresAnonymises).toBeGreaterThanOrEqual(1);
      expect(bilan.associations).toBeGreaterThanOrEqual(1);

      const existe = async (table: string, colonne: string, valeur: string) =>
        (await o.query(`SELECT 1 FROM ${table} WHERE ${colonne} = $1`, [valeur])).rowCount === 1;
      expect(await existe('otp_codes', 'id', otpVieux)).toBe(false);
      expect(await existe('otp_codes', 'id', otpRecent)).toBe(true);
      expect(await existe('sessions', 'id', sessionExpiree)).toBe(false);
      expect(await existe('sessions', 'id', sessionRevoquee)).toBe(false);
      expect(await existe('sessions', 'id', sessionRecente)).toBe(true);
      expect(await existe('sessions', 'id', sessionActive)).toBe(true);
      expect(await existe('idempotence_plateforme', 'cle', idemPVieille)).toBe(false);
      expect(await existe('idempotence_plateforme', 'cle', idemPRecente)).toBe(true);
      expect(await existe('demandes_association', 'id', demandeVieille)).toBe(false);
      expect(await existe('demandes_association', 'id', demandeRecente)).toBe(true);
      expect(await existe('demandes_association', 'id', demandeEnAttente)).toBe(true);
      expect(await stockage.contenu(piece)).toBeNull();
      expect(await existe('idempotence', 'cle', idemVieille)).toBe(false);
      expect(await existe('idempotence', 'cle', idemRecente)).toBe(true);

      const notifs = await o.query<{
        id: string;
        contenu: string;
        destinataire: string;
        statut: string;
        unites: number;
        contenu_efface_at: Date | null;
      }>(
        `SELECT id, contenu, destinataire, statut, unites, contenu_efface_at FROM notifications
        WHERE id = ANY($1::uuid[])`,
        [[notifVieille, notifRecente, notifEnAttente]],
      );
      const n = new Map(notifs.rows.map((r) => [r.id, r]));
      expect(n.get(notifVieille)).toMatchObject({
        contenu: '',
        destinataire: '',
        statut: 'remise',
        unites: 2,
      });
      expect(n.get(notifVieille)!.contenu_efface_at).toBeInstanceOf(Date);
      expect(n.get(notifRecente)).toMatchObject({ contenu: 'Rappel secret', contenu_efface_at: null });
      expect(n.get(notifEnAttente)).toMatchObject({ contenu: 'Rappel secret', contenu_efface_at: null });

      // RG-MBR-009 par l'acteur système ; numéro conservé ; photo supprimée ; fiche récente intacte.
      const m = await o.query<{
        id: string;
        nom: string;
        telephone: string | null;
        numero: string;
        anonymise: boolean;
      }>(
        `SELECT id, nom, telephone, numero, anonymise_at IS NOT NULL AS anonymise FROM membres
        WHERE id = ANY($1::uuid[])`,
        [[ancien.id, recent.id]],
      );
      const mm = new Map(m.rows.map((r) => [r.id, r]));
      expect(mm.get(ancien.id)).toMatchObject({
        nom: 'Anonyme',
        telephone: null,
        numero: ancien.numero,
        anonymise: true,
      });
      expect(mm.get(recent.id)).toMatchObject({ nom: 'Recent', anonymise: false });
      expect(await stockage.contenu(cle)).toBeNull();
      const trace = await o.query<{
        acteur_type: string;
        acteur_id: string | null;
        apres: { motif: string };
      }>(
        `SELECT acteur_type, acteur_id, apres FROM audit_log
        WHERE association_id = $1 AND action = 'membre.anonymise' AND entite_id = $2`,
        [aid, ancien.id],
      );
      expect(trace.rows).toEqual([
        {
          acteur_type: 'systeme',
          acteur_id: null,
          apres: expect.objectContaining({ motif: MOTIF_ANONYMISATION_PURGE }),
        },
      ]);
      const resume = await o.query<{ apres: Record<string, unknown> }>(
        `SELECT apres FROM audit_log WHERE association_id IS NULL AND action = 'conservation.purge_executee'
        ORDER BY id DESC LIMIT 1`,
      );
      expect(resume.rows[0]!.apres).toMatchObject({ membresAnonymises: bilan.membresAnonymises });

      // Écritures financières et audit jamais supprimés (seules les traces ajoutées par la purge s'y ajoutent).
      const financiersApres = await o.query<{ n: string }>(
        `SELECT (SELECT count(*) FROM paiements) + (SELECT count(*) FROM mouvements)
              + (SELECT count(*) FROM audit_log WHERE association_id = $1) AS n`,
        [aid],
      );
      expect(Number(financiersApres.rows[0]!.n)).toBeGreaterThan(Number(financiersAvant.rows[0]!.n));

      // Idempotente : rien de plus pour ce tenant à la seconde exécution.
      expect(await purges.purgerAssociation(aid, bilan.durees)).toEqual({
        notificationsEffacees: 0,
        idempotenceSupprimee: 0,
        membresAnonymises: 0,
        membresIgnores: 0,
      });
      // Les durées réglables sont celles passées (paramètres `conservation.*`) : 13 mois → 250 jours.
      expect(
        (await purges.purgerAssociation(aid, { ...bilan.durees, notificationsJours: 250 }))
          .notificationsEffacees,
      ).toBe(1);
      expect(
        (await o.query(`SELECT contenu FROM notifications WHERE id = $1`, [notifRecente])).rows[0],
      ).toEqual({
        contenu: '',
      });
    });

    it('audit.verifier_chaine : chaîne intacte, puis rupture détectée et tracée', async () => {
      const chaines = b.app.get(ChaineAuditService);
      const B = await associationAvecPresident('Mutuelle Test-Chaine');
      const bid = B.a.associationId;

      const intacte = await chaines.verifierChaine(bid);
      expect(intacte).toMatchObject({ associationId: bid, premiereRupture: null, motif: null });
      expect(intacte.lignes).toBeGreaterThan(0);
      const plateforme = await chaines.verifierChaine(null);
      expect(plateforme).toMatchObject({ associationId: null, premiereRupture: null });

      // Fonction réutilisable par le propriétaire (scripts d'exploitation), refusée au rôle applicatif sans contexte.
      const direct = await b.owner.query<{ lignes: string; premiere_rupture: string | null }>(
        `SELECT * FROM app_verifier_chaine_audit($1)`,
        [bid],
      );
      expect(direct.rows[0]).toMatchObject({ lignes: String(intacte.lignes), premiere_rupture: null });
      const app = new pg.Client({ connectionString: process.env.DATABASE_APP_URL });
      await app.connect();
      try {
        await expect(app.query(`SELECT * FROM app_verifier_chaine_audit($1)`, [bid])).rejects.toMatchObject({
          code: '42501',
        });
      } finally {
        await app.end();
      }

      // Rupture simulée : ligne insérée trigger de chaînage désactivé, hash_precedent correct mais hash faux.
      await b.owner.query('BEGIN');
      let falsifiee: string;
      try {
        const dernier = await b.owner.query<{ hash: string }>(
          `SELECT hash FROM audit_log WHERE association_id = $1 ORDER BY id DESC LIMIT 1`,
          [bid],
        );
        await b.owner.query(`ALTER TABLE audit_log DISABLE TRIGGER audit_chainage`);
        falsifiee = (
          await b.owner.query<{ id: string }>(
            `INSERT INTO audit_log (association_id, acteur_type, action, entite_type, hash_precedent, hash)
           VALUES ($1, 'systeme', 'test.falsifie', 'test', $2, $3) RETURNING id`,
            [bid, dernier.rows[0]!.hash, 'f'.repeat(64)],
          )
        ).rows[0]!.id;
        await b.owner.query(`ALTER TABLE audit_log ENABLE TRIGGER audit_chainage`);
        await b.owner.query('COMMIT');
      } catch (e) {
        await b.owner.query('ROLLBACK');
        throw e;
      }
      const rompue = await chaines.verifierChaine(bid);
      expect(rompue).toMatchObject({
        premiereRupture: Number(falsifiee),
        motif: 'hash',
        lignes: intacte.lignes + 1,
      });

      const bilan = await chaines.verifier();
      expect(bilan.enEchec).toBe(0);
      expect(bilan.ruptures).toContainEqual({
        associationId: bid,
        lignes: intacte.lignes + 1,
        premiereRupture: Number(falsifiee),
        motif: 'hash',
      });
      expect(bilan.ruptures.find((r) => r.associationId === A.associationId)).toBeUndefined();
      const trace = await b.owner.query<{
        acteur_type: string;
        apres: { ruptures: { associationId: string }[] };
      }>(
        `SELECT acteur_type, apres FROM audit_log WHERE association_id IS NULL AND action = 'audit.chaine_rompue'
        ORDER BY id DESC LIMIT 1`,
      );
      expect(trace.rows[0]!.acteur_type).toBe('systeme');
      expect(trace.rows[0]!.apres.ruptures.map((r) => r.associationId)).toContain(bid);
    });

    it('E10-05 : export complet en ZIP (données, fichiers, manifeste), sans secret, réservé à association.modifier', async () => {
      const m = await creerMembre('Portable');
      const photo = multipart(IMAGES.png, 'photo.png', 'image/png');
      expect(
        (
          await appeler(b, 'PUT', `/v1/membres/${m.id}/photo`, {
            jeton: jetonP,
            corps: photo.corps,
            entetes: photo.entetes,
          })
        ).statusCode,
      ).toBe(200);
      const cle = (
        await b.owner.query<{ photo_cle: string }>(`SELECT photo_cle FROM membres WHERE id = $1`, [m.id])
      ).rows[0]!.photo_cle;
      await b.owner.query(
        `INSERT INTO notifications (association_id, membre_id, canal, modele_code, destinataire, contenu, statut)
       VALUES ($1, $2, 'sms', 'rappel_avant', '+2250102030405', 'Texte confidentiel du rappel', 'envoyee')`,
        [A.associationId, m.id],
      );

      // Contrôles de la demande.
      const jetonT = await jetonPourRole(b, jetonP, A.roles.tresorier);
      expect(
        (
          await appeler(b, 'POST', '/v1/rapports', {
            jeton: jetonT,
            corps: { type: 'export_association_complet', format: 'zip' },
          })
        ).statusCode,
      ).toBe(403);
      expect(
        (
          await appeler(b, 'POST', '/v1/rapports', {
            jeton: jetonP,
            corps: { type: 'export_association_complet', format: 'pdf' },
          })
        ).statusCode,
      ).toBe(422);

      const r = await appeler(b, 'POST', '/v1/rapports', {
        jeton: jetonP,
        corps: { type: 'export_association_complet', format: 'zip' },
      });
      expect(r.statusCode, r.body).toBe(202);
      await files.vider();
      const t = await appeler(b, 'GET', `/v1/taches/${r.json().id}`, { jeton: jetonP });
      expect(t.json(), t.body).toMatchObject({
        statut: 'terminee',
        resultat: { nomFichier: expect.stringMatching(/^export-complet-.+\.zip$/), url: expect.any(String) },
      });
      const u = new URL(t.json().resultat.url as string);
      const telechargement = await b.app.inject({ method: 'GET', url: `${u.pathname}${u.search}` });
      expect(telechargement.statusCode).toBe(200);
      const entrees = unzipSync(new Uint8Array(telechargement.rawPayload));
      const texte = (nom: string) => Buffer.from(entrees[nom]!).toString('utf8');

      const manifeste = JSON.parse(texte('manifeste.json')) as ManifesteExport;
      expect(manifeste).toMatchObject({
        format: 'assoflow-export-association',
        versionFormat: 1,
        versionSchema: expect.stringMatching(/^\d{4}_.+\.sql$/),
        association: { id: A.associationId, nom: 'Mutuelle Test-Conservation' },
      });
      expect(manifeste.tables.map((x) => x.nom)).toEqual(
        expect.arrayContaining([
          'association',
          'membres',
          'paiements',
          'mouvements',
          'notifications',
          'audit',
        ]),
      );
      for (const table of manifeste.tables) {
        const brut = entrees[table.fichier];
        expect(brut, table.fichier).toBeDefined();
        expect(sha256(brut!)).toBe(table.sha256);
        expect(brut!.length).toBe(table.octets);
        expect((JSON.parse(texte(table.fichier)) as unknown[]).length).toBe(table.lignes);
      }
      const membres = JSON.parse(texte('donnees/membres.json')) as Record<string, unknown>[];
      expect(membres.find((x) => x.id === m.id)).toMatchObject({ nom: 'Portable', photo_cle: cle });
      expect(membres.every((x) => !('empreinte_creation' in x))).toBe(true);
      const notifications = JSON.parse(texte('donnees/notifications.json')) as Record<string, unknown>[];
      expect(notifications.length).toBeGreaterThan(0);
      expect(notifications.every((x) => !('contenu' in x))).toBe(true);
      const audit = JSON.parse(texte('donnees/audit.json')) as { association_id: string; hash: string }[];
      expect(audit.length).toBeGreaterThan(0);
      expect(audit.every((x) => x.association_id === A.associationId && x.hash.length === 64)).toBe(true);

      // Fichier stocké joint, empreinte conforme au manifeste.
      const fichier = manifeste.fichiers.find((f) => f.cle === cle);
      expect(fichier).toMatchObject({ chemin: `fichiers/${cle}` });
      expect(sha256(entrees[`fichiers/${cle}`]!)).toBe(fichier!.sha256);
      expect(Buffer.from(entrees[`fichiers/${cle}`]!)).toEqual(await stockage.contenu(cle));

      // Jamais de secret : hash de mot de passe, TOTP, OTP, jetons de session, contenu des messages.
      const tout = Object.values(entrees)
        .map((x) => Buffer.from(x).toString('latin1'))
        .join('\n');
      for (const interdit of [
        'mot_de_passe_hash',
        '$argon2',
        'totp_secret',
        'codes_secours',
        'refresh_hash',
        'code_hash',
        'Texte confidentiel du rappel',
      ]) {
        expect(tout.includes(interdit), interdit).toBe(false);
      }
      const utilisateurs = JSON.parse(texte('donnees/utilisateurs.json')) as Record<string, unknown>[];
      expect(utilisateurs.length).toBeGreaterThan(0);
      expect(Object.keys(utilisateurs[0]!).sort()).toEqual(['id', 'nom', 'prenoms']);

      const trace = await b.owner.query<{ apres: Record<string, unknown> }>(
        `SELECT apres FROM audit_log WHERE association_id = $1 AND action = 'export.association_complet_genere'`,
        [A.associationId],
      );
      expect(trace.rows[0]!.apres).toMatchObject({ format: 'zip', fichiers: manifeste.fichiers.length });
    });
  },
);
