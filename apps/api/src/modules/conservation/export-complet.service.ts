import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { Zip, ZipDeflate, ZipPassThrough, type ZipInputFile } from 'fflate';
import { createHash } from 'node:crypto';
import { DatabaseService, type Tx } from '../../infra/database.js';
import { STOCKAGE_OBJETS, type StockageObjets } from '../../infra/stockage/stockage-objets.js';
import { AuditService } from '../audit/audit.service.js';
import { TachesService, type TacheEnCours } from '../taches/taches.service.js';

/** Version du format de l'archive (structure des fichiers et du manifeste). */
export const VERSION_FORMAT_EXPORT = 1;

interface TableExportee {
  /** Nom du fichier `donnees/<nom>.json`. */
  nom: string;
  requete: string;
  /** Colonnes jamais exportées (empreintes techniques, contenu des messages). */
  exclure?: readonly string[];
  /** Colonnes portant une clé de fichier stocké à joindre sous `fichiers/` (lignes non supprimées). */
  fichiers?: readonly string[];
}

/** Tables métier du tenant : filtre explicite sur l'association en plus de la RLS (défense en profondeur). */
const tenant = (table: string, ordre = 'id') =>
  `SELECT * FROM ${table} WHERE association_id = app_association_id() ORDER BY ${ordre}`;
const EMPREINTE = ['empreinte_creation'] as const;

/**
 * Contenu de l'archive (RF-SUP-055). Exclus : tout secret (aucune colonne de `users` hors identité, ni session,
 * OTP, jeton, appareil, clé d'idempotence), le contenu des notifications, les tâches et rejets techniques.
 */
const TABLES: readonly TableExportee[] = [
  {
    nom: 'association',
    requete: `SELECT * FROM associations WHERE id = app_association_id()`,
    exclure: ['sync_counter'],
    fichiers: ['logo_cle'],
  },
  {
    nom: 'utilisateurs',
    requete: `SELECT u.id, u.nom, u.prenoms FROM users u
               WHERE EXISTS (SELECT 1 FROM acces_association a
                              WHERE a.user_id = u.id AND a.association_id = app_association_id())
               ORDER BY u.id`,
  },
  { nom: 'roles', requete: tenant('roles') },
  { nom: 'acces_association', requete: tenant('acces_association') },
  { nom: 'delegations', requete: tenant('delegations') },
  { nom: 'exercices', requete: tenant('exercices', 'date_debut, id') },
  { nom: 'categories_membres', requete: tenant('categories_membres') },
  { nom: 'categories_depense', requete: tenant('categories_depense') },
  { nom: 'familles', requete: tenant('familles'), exclure: EMPREINTE },
  { nom: 'membres', requete: tenant('membres'), exclure: EMPREINTE, fichiers: ['photo_cle'] },
  { nom: 'ayants_droit', requete: tenant('ayants_droit'), exclure: EMPREINTE },
  { nom: 'consentements', requete: tenant('consentements', 'created_at, id') },
  { nom: 'projets', requete: tenant('projets') },
  { nom: 'campagnes_cotisation', requete: tenant('campagnes_cotisation') },
  { nom: 'echeances', requete: tenant('echeances') },
  { nom: 'comptes_tresorerie', requete: tenant('comptes_tresorerie') },
  { nom: 'paiements', requete: tenant('paiements'), exclure: EMPREINTE },
  { nom: 'imputations_paiement', requete: tenant('imputations_paiement') },
  { nom: 'depenses', requete: tenant('depenses'), exclure: EMPREINTE },
  { nom: 'validations_depense', requete: tenant('validations_depense') },
  { nom: 'transferts', requete: tenant('transferts') },
  { nom: 'ajustements', requete: tenant('ajustements') },
  { nom: 'mouvements', requete: tenant('mouvements') },
  { nom: 'documents', requete: tenant('documents'), fichiers: ['cle_stockage'] },
  { nom: 'pieces_jointes', requete: tenant('pieces_jointes'), fichiers: ['cle_stockage'] },
  { nom: 'reunions', requete: tenant('reunions') },
  { nom: 'presences', requete: tenant('presences') },
  { nom: 'annonces', requete: tenant('annonces'), fichiers: ['image_cle'] },
  { nom: 'notifications', requete: tenant('notifications', 'created_at, id'), exclure: ['contenu'] },
  { nom: 'consommation_sms', requete: tenant('consommation_sms', 'mois') },
  { nom: 'audit', requete: tenant('audit_log') },
];

/** Lignes lues par lot dans un curseur serveur (mémoire bornée même pour un gros journal d'audit). */
const LOT = 500;

export interface ManifesteExport {
  format: 'assoflow-export-association';
  versionFormat: number;
  versionSchema: string | null;
  genereLe: string;
  association: { id: string; nom: string };
  tables: { nom: string; fichier: string; lignes: number; octets: number; sha256: string }[];
  fichiers: { chemin: string; cle: string; octets: number; sha256: string }[];
  fichiersAbsents: string[];
}

/** Archive ZIP produite en flux : chaque entrée est compressée au fil de l'eau, les morceaux sont accumulés. */
class ArchiveZip {
  private readonly morceaux: Uint8Array[] = [];
  private erreur: Error | null = null;
  private terminee = false;
  private readonly zip = new Zip((e, data, final) => {
    if (e) this.erreur = e;
    else this.morceaux.push(data);
    if (final) this.terminee = true;
  });

  /** Ouvre une entrée ; `ecrire` pousse des morceaux, `fermer` la termine. Renvoie octets et empreinte SHA-256. */
  entree(chemin: string, compresser: boolean) {
    const f: ZipInputFile & { push(c: Uint8Array, final?: boolean): void } = compresser
      ? new ZipDeflate(chemin, { level: 6 })
      : new ZipPassThrough(chemin);
    this.zip.add(f);
    const hash = createHash('sha256');
    let octets = 0;
    return {
      ecrire: (texte: string | Buffer) => {
        const b = typeof texte === 'string' ? Buffer.from(texte, 'utf8') : texte;
        hash.update(b);
        octets += b.length;
        f.push(b);
      },
      fermer: () => {
        f.push(new Uint8Array(0), true);
        return { octets, sha256: hash.digest('hex') };
      },
    };
  }

  terminer(): Buffer {
    this.zip.end();
    if (this.erreur) throw this.erreur;
    if (!this.terminee) throw new Error('Archive ZIP incomplète');
    return Buffer.concat(this.morceaux);
  }
}

/**
 * Export complet d'une association (E10-05, RF-SUP-055, docs/06 §7) : `POST /rapports`
 * `{type: export_association_complet, format: zip}` (permission `association.modifier`) → tâche `rapports` →
 * `exports/<aid>/<tache>.zip`, purgé comme les autres exports. Archive : `donnees/<table>.json` (tableau JSON des
 * lignes, lues dans une seule transaction en lecture cohérente), `fichiers/<clé>` (logo, photos, pièces jointes et
 * documents reçus), `manifeste.json` (versions, date, nombre de lignes, tailles et empreintes SHA-256).
 */
@Injectable()
export class ExportCompletService implements OnModuleInit {
  constructor(
    private readonly db: DatabaseService,
    private readonly taches: TachesService,
    private readonly audit: AuditService,
    @Inject(STOCKAGE_OBJETS) private readonly stockage: StockageObjets,
  ) {}

  onModuleInit(): void {
    this.taches.enregistrer('export_association_complet', (t) => this.exporter(t));
  }

  async exporter(t: TacheEnCours): Promise<Record<string, unknown>> {
    const archive = new ArchiveZip();
    const genereLe = new Date().toISOString();
    const cles = new Set<string>();
    const { tables, association, versionSchema } = await this.db.tx(
      async (tx) => {
        const association = (
          await tx.query<{ id: string; nom: string }>(
            `SELECT id, nom FROM associations WHERE id = app_association_id()`,
          )
        ).rows[0];
        if (!association) throw new Error(`Association ${t.associationId} introuvable`);
        const versionSchema = (
          await tx.query<{ nom: string | null }>(`SELECT max(nom) AS nom FROM schema_migrations`)
        ).rows[0]!.nom;
        const tables: ManifesteExport['tables'] = [];
        for (const [i, table] of TABLES.entries()) {
          tables.push(await this.exporterTable(tx, archive, table, cles));
          await t.avancer((i + 1) * (60 / TABLES.length));
        }
        return { tables, association, versionSchema };
      },
      undefined,
      { lectureCoherente: true },
    );

    const fichiers: ManifesteExport['fichiers'] = [];
    const fichiersAbsents: string[] = [];
    let n = 0;
    for (const cle of [...cles].sort()) {
      const contenu = await this.stockage.contenu(cle).catch(() => null);
      if (!contenu) {
        fichiersAbsents.push(cle);
      } else {
        const chemin = `fichiers/${cle}`;
        const e = archive.entree(chemin, false);
        e.ecrire(contenu);
        fichiers.push({ chemin, cle, ...e.fermer() });
      }
      await t.avancer(60 + (++n * 35) / cles.size);
    }

    const manifeste: ManifesteExport = {
      format: 'assoflow-export-association',
      versionFormat: VERSION_FORMAT_EXPORT,
      versionSchema,
      genereLe,
      association,
      tables,
      fichiers,
      fichiersAbsents,
    };
    const m = archive.entree('manifeste.json', true);
    m.ecrire(`${JSON.stringify(manifeste, null, 2)}\n`);
    m.fermer();
    const contenu = archive.terminer();

    const cle = `exports/${t.associationId}/${t.id}.zip`;
    await this.stockage.deposer(cle, contenu, 'application/zip');
    const lignes = tables.reduce((s, x) => s + x.lignes, 0);
    await this.db.tx((tx) =>
      this.audit.tracer(tx, {
        associationId: t.associationId,
        acteurId: t.userId,
        action: 'export.association_complet_genere',
        entiteType: 'tache',
        entiteId: t.id,
        apres: {
          format: 'zip',
          tables: tables.length,
          lignes,
          fichiers: fichiers.length,
          fichiersAbsents: fichiersAbsents.length,
          octets: contenu.length,
          sha256: createHash('sha256').update(contenu).digest('hex'),
        },
      }),
    );
    return {
      _cle: cle,
      nomFichier: `export-complet-${genereLe.slice(0, 10)}.zip`,
      tables: tables.length,
      lignes,
      fichiers: fichiers.length,
    };
  }

  /** `donnees/<nom>.json` lu par curseur serveur, écrit en flux dans l'archive. */
  private async exporterTable(
    tx: Tx,
    archive: ArchiveZip,
    table: TableExportee,
    cles: Set<string>,
  ): Promise<ManifesteExport['tables'][number]> {
    const fichier = `donnees/${table.nom}.json`;
    const e = archive.entree(fichier, true);
    const exclure = new Set(table.exclure ?? []);
    let lignes = 0;
    e.ecrire('[');
    // Une erreur annule la transaction (curseur compris) : pas de fermeture à garantir.
    await tx.query(`DECLARE export_curseur NO SCROLL CURSOR FOR ${table.requete}`);
    for (;;) {
      const r = await tx.query<Record<string, unknown>>(`FETCH ${LOT} FROM export_curseur`);
      for (const ligne of r.rows) {
        const supprimee = ligne.deleted_at !== undefined && ligne.deleted_at !== null;
        const recue = ligne.statut_upload === undefined || ligne.statut_upload === 'recu';
        for (const col of table.fichiers ?? []) {
          const v = ligne[col];
          if (typeof v === 'string' && v !== '' && !supprimee && recue) cles.add(v);
        }
        const propre = Object.fromEntries(Object.entries(ligne).filter(([k]) => !exclure.has(k)));
        e.ecrire(`${lignes === 0 ? '\n' : ',\n'}${JSON.stringify(propre)}`);
        lignes++;
      }
      if (r.rows.length < LOT) break;
    }
    await tx.query(`CLOSE export_curseur`);
    e.ecrire(lignes === 0 ? ']\n' : '\n]\n');
    return { nom: table.nom, fichier, lignes, ...e.fermer() };
  }
}
