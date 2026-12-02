import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type { DemandeRapport } from '@assoflow/contracts';
import ExcelJS from 'exceljs';
import type { AuthRequete } from '../../common/auth/auth-requete.js';
import { invalide, referenceInvalide } from '../../common/base-de-donnees.js';
import { ErreurMetier } from '../../common/erreur-metier.js';
import { DatabaseService, type Tx } from '../../infra/database.js';
import { FilesService } from '../../infra/files/files.js';
import { STOCKAGE_OBJETS, type StockageObjets } from '../../infra/stockage/stockage-objets.js';
import { AuditLectureService } from '../audit/audit-lecture.service.js';
import { AuditService } from '../audit/audit.service.js';
import { lireDureesConservation } from '../conservation/durees.js';
import { DiffusionService } from '../notifications/diffusion.service.js';
import { TachesService, type TacheEnCours } from '../taches/taches.service.js';
import { calculerRapportFinancier, pdfRapportFinancier, xlsxRapportFinancier } from './rapport-financier.js';

/** Formats et permissions par type disponible ; les autres types répondent 422 `NON_DISPONIBLE`. */
const TYPES: Record<string, { formats: readonly string[]; permissions: readonly string[] }> = {
  export_cotisants: { formats: ['xlsx'], permissions: ['rapport.exporter'] },
  rapport_financier: { formats: ['pdf', 'xlsx'], permissions: ['rapport.exporter'] },
  export_membres: { formats: ['xlsx', 'csv'], permissions: ['rapport.exporter', 'membre.lire'] },
  export_audit: { formats: ['csv', 'jsonl'], permissions: ['audit.exporter'] },
  /** Portabilité (E10-05, RF-SUP-055) : gestionnaire dans ConservationModule (ExportCompletService). */
  export_association_complet: { formats: ['zip'], permissions: ['association.modifier'] },
};

const MIME: Record<string, string> = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
  csv: 'text/csv; charset=utf-8',
  jsonl: 'application/x-ndjson',
  zip: 'application/zip',
};

/** Ligne CSV (séparateur `;`, guillemets si nécessaire), sans fin de ligne. */
export function ligneCsv(valeurs: unknown[]): string {
  return valeurs
    .map((v) => {
      const s = v === null || v === undefined ? '' : String(v);
      return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    })
    .join(';');
}

/** CSV complet : BOM UTF-8 (Excel en français), séparateur `;`, fins de ligne CRLF. */
export function versCsv(entetes: string[], lignes: unknown[][]): Buffer {
  const texte = [entetes, ...lignes].map((l) => `${ligneCsv(l)}\r\n`).join('');
  return Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(texte, 'utf8')]);
}

const jour = () => new Date().toISOString().slice(0, 10);

/**
 * Rapports et exports asynchrones (E8-03, E8-04, docs/06 §7) : `POST /rapports` → tâche (file `rapports`) →
 * fichier `exports/<aid>/<tache>.<ext>` → URL de lecture de 5 min par `GET /taches/{id}`. Types disponibles :
 * `export_cotisants` (RF-039), `rapport_financier` (RF-071/072, RG-RAP-003), `export_membres` (RF-039),
 * `export_audit` (RF-ADM-042) ; `export_association_complet` (RF-SUP-055) est produit par ExportCompletService. La
 * demande et chaque génération sont tracées dans l'audit (docs/04 §7).
 * Les fichiers sont supprimés après `conservation.exports_jours` jours, 7 par défaut (`exports.purger`).
 */
@Injectable()
export class ExportsService implements OnModuleInit {
  private readonly logger = new Logger('Exports');

  constructor(
    private readonly db: DatabaseService,
    private readonly taches: TachesService,
    private readonly audit: AuditService,
    private readonly auditLecture: AuditLectureService,
    private readonly files: FilesService,
    private readonly diffusion: DiffusionService,
    @Inject(STOCKAGE_OBJETS) private readonly stockage: StockageObjets,
  ) {}

  onModuleInit(): void {
    this.taches.enregistrer('export_cotisants', (t) => this.exporterCotisants(t));
    this.taches.enregistrer('rapport_financier', (t) => this.rapportFinancier(t));
    this.taches.enregistrer('export_membres', (t) => this.exporterMembres(t));
    this.taches.enregistrer('export_audit', (t) => this.exporterAudit(t));
    this.files.planifier({
      nom: 'exports.purger',
      cron: '40 3 * * *',
      executer: () => this.diffusion.pourToutes('exports', (id) => this.purger(id)),
    });
  }

  async demander(auth: AuthRequete, d: DemandeRapport) {
    const type = TYPES[d.type];
    if (!type)
      throw invalide('type', 'NON_DISPONIBLE', 'Ce rapport sera disponible dans une prochaine version');
    if (!type.formats.includes(d.format)) {
      throw invalide('format', 'NON_DISPONIBLE', `Formats disponibles : ${type.formats.join(', ')}`);
    }
    const manquante = type.permissions.find((p) => !auth.permissions.includes(p));
    if (manquante) throw new ErreurMetier('PERMISSION_REFUSEE', `Permission requise : ${manquante}`);
    const p = d.parametres ?? {};
    if (p.debut && p.fin && p.debut > p.fin) {
      throw invalide('parametres.fin', 'PERIODE_INVALIDE', 'La date de fin précède la date de début');
    }
    let parametres: Record<string, unknown>;
    switch (d.type) {
      case 'export_cotisants':
        parametres = { campagneId: p.campagneId, exerciceId: p.exerciceId };
        break;
      case 'rapport_financier':
        if (!p.exerciceId && !(p.debut && p.fin)) {
          throw invalide(
            'parametres',
            'PERIODE_REQUISE',
            'Indiquez la période (debut et fin) ou l’exercice (exerciceId)',
          );
        }
        parametres = { format: d.format, debut: p.debut, fin: p.fin, exerciceId: p.exerciceId };
        break;
      case 'export_membres':
      case 'export_association_complet':
        parametres = { format: d.format };
        break;
      default:
        parametres = { format: d.format, debut: p.debut, fin: p.fin };
    }
    return this.taches.creer(auth, d.type, parametres, async (tx, id) => {
      if (p.campagneId && d.type === 'export_cotisants') {
        const r = await tx.query(`SELECT 1 FROM campagnes_cotisation WHERE id = $1`, [p.campagneId]);
        if (!r.rows[0]) throw referenceInvalide('parametres.campagneId', 'Campagne introuvable');
      }
      if (p.exerciceId && (d.type === 'export_cotisants' || d.type === 'rapport_financier')) {
        const r = await tx.query<{ date_debut: string; date_fin: string }>(
          `SELECT date_debut, date_fin FROM exercices WHERE id = $1`,
          [p.exerciceId],
        );
        if (!r.rows[0]) throw referenceInvalide('parametres.exerciceId', 'Exercice introuvable');
        if (d.type === 'rapport_financier') {
          parametres.debut = p.debut ?? r.rows[0].date_debut;
          parametres.fin = p.fin ?? r.rows[0].date_fin;
        }
      }
      await this.audit.tracer(tx, {
        associationId: auth.associationId!,
        action: 'rapport.demande',
        entiteType: 'tache',
        entiteId: id,
        apres: {
          type: d.type,
          format: d.format,
          parametres: JSON.parse(JSON.stringify(parametres)) as object,
        },
      });
    });
  }

  private async deposer(t: TacheEnCours, ext: string, contenu: Buffer): Promise<string> {
    const cle = `exports/${t.associationId}/${t.id}.${ext}`;
    await this.stockage.deposer(cle, contenu, MIME[ext]!);
    return cle;
  }

  private tracer(tx: Tx, t: TacheEnCours, action: string, apres: Record<string, unknown>) {
    return this.audit.tracer(tx, {
      associationId: t.associationId,
      acteurId: t.userId,
      action,
      entiteType: 'tache',
      entiteId: t.id,
      apres,
    });
  }

  // --- export_cotisants (RF-039, E4-12) ---------------------------------------------------------------------

  /** Une ligne par membre ayant des échéances dans le périmètre : dû, payé, reste échu, situation. */
  private async exporterCotisants(t: TacheEnCours): Promise<Record<string, unknown>> {
    const { campagneId, exerciceId } = t.parametres as { campagneId?: string; exerciceId?: string };
    const lignes = await this.db.tx(async (tx) => {
      const r = await tx.query<{
        numero: string;
        nom: string;
        prenoms: string;
        telephone: string | null;
        categorie: string | null;
        famille: string | null;
        echeances: number;
        du: string;
        paye: string;
        reste_echu: string;
        en_retard: number;
      }>(
        `SELECT m.numero, m.nom, m.prenoms, m.telephone, cat.libelle AS categorie, f.nom AS famille,
                count(*)::int AS echeances, sum(e.montant_du)::bigint AS du,
                sum(least(e.montant_paye, e.montant_du))::bigint AS paye,
                coalesce(sum(greatest(e.montant_du - e.montant_paye, 0)) FILTER (WHERE e.date_echeance <= current_date), 0)::bigint AS reste_echu,
                count(*) FILTER (WHERE e.situation = 'en_retard')::int AS en_retard
           FROM v_echeances_situation e
           JOIN campagnes_cotisation c ON c.id = e.campagne_id
           JOIN membres m ON m.id = e.membre_id
           LEFT JOIN categories_membres cat ON cat.id = m.categorie_id
           LEFT JOIN familles f ON f.id = m.famille_id
          WHERE ($1::uuid IS NULL OR e.campagne_id = $1) AND ($2::uuid IS NULL OR c.exercice_id = $2)
          GROUP BY m.id, m.numero, m.nom, m.prenoms, m.telephone, cat.libelle, f.nom
          ORDER BY m.numero`,
        [campagneId ?? null, exerciceId ?? null],
      );
      await this.tracer(tx, t, 'export.cotisants_genere', {
        format: 'xlsx',
        campagneId: campagneId ?? null,
        exerciceId: exerciceId ?? null,
        lignes: r.rows.length,
      });
      return r.rows;
    });
    await t.avancer(50);
    const classeur = new ExcelJS.Workbook();
    classeur.creator = 'AssoFlow';
    const feuille = classeur.addWorksheet('Cotisants');
    feuille.columns = [
      { header: 'Numéro', key: 'numero', width: 13 },
      { header: 'Nom', key: 'nom', width: 20 },
      { header: 'Prénoms', key: 'prenoms', width: 24 },
      { header: 'Téléphone', key: 'telephone', width: 16 },
      { header: 'Catégorie', key: 'categorie', width: 18 },
      { header: 'Famille', key: 'famille', width: 18 },
      { header: 'Échéances', key: 'echeances', width: 10 },
      { header: 'Dû (FCFA)', key: 'du', width: 12 },
      { header: 'Payé (FCFA)', key: 'paye', width: 12 },
      { header: 'Reste dû échu (FCFA)', key: 'reste', width: 18 },
      { header: 'Situation', key: 'situation', width: 12 },
    ];
    feuille.getRow(1).font = { bold: true };
    for (const l of lignes) {
      feuille.addRow({
        numero: l.numero,
        nom: l.nom,
        prenoms: l.prenoms,
        telephone: l.telephone ?? '',
        categorie: l.categorie ?? '',
        famille: l.famille ?? '',
        echeances: l.echeances,
        du: Number(l.du),
        paye: Number(l.paye),
        reste: Number(l.reste_echu),
        situation: l.en_retard > 0 ? 'En retard' : 'À jour',
      });
    }
    for (const c of ['du', 'paye', 'reste']) feuille.getColumn(c).numFmt = '#,##0';
    const cle = await this.deposer(t, 'xlsx', Buffer.from(await classeur.xlsx.writeBuffer()));
    return { _cle: cle, nomFichier: `cotisants-${jour()}.xlsx`, lignes: lignes.length };
  }

  // --- rapport_financier (RF-071, RF-072, RG-RAP-003) -------------------------------------------------------

  private async rapportFinancier(t: TacheEnCours): Promise<Record<string, unknown>> {
    const { format, debut, fin } = t.parametres as { format: 'pdf' | 'xlsx'; debut: string; fin: string };
    const rapport = await this.db.tx(async (tx) => {
      const r = await calculerRapportFinancier(tx, debut, fin);
      await this.tracer(tx, t, 'rapport.financier_genere', { format, debut, fin, ...r.totaux });
      return r;
    });
    await t.avancer(50);
    const contenu =
      format === 'pdf' ? await pdfRapportFinancier(rapport) : await xlsxRapportFinancier(rapport);
    const cle = await this.deposer(t, format, contenu);
    return {
      _cle: cle,
      nomFichier: `rapport-financier-${debut}-${fin}.${format}`,
      debut,
      fin,
      totaux: rapport.totaux,
      depenses: rapport.depenses.length,
      annulations: rapport.annulations.length,
    };
  }

  // --- export_membres (RF-039) -------------------------------------------------------------------------------

  private async exporterMembres(t: TacheEnCours): Promise<Record<string, unknown>> {
    const { format } = t.parametres as { format: 'xlsx' | 'csv' };
    const colonnes = [
      { header: 'Numéro', key: 'numero', width: 13 },
      { header: 'Nom', key: 'nom', width: 20 },
      { header: 'Prénoms', key: 'prenoms', width: 24 },
      { header: 'Sexe', key: 'sexe', width: 6 },
      { header: 'Téléphone', key: 'telephone', width: 16 },
      { header: 'Email', key: 'email', width: 24 },
      { header: 'Catégorie', key: 'categorie', width: 18 },
      { header: 'Famille', key: 'famille', width: 18 },
      { header: 'Village d’origine', key: 'village_origine', width: 18 },
      { header: 'Résidence', key: 'lieu_residence', width: 18 },
      { header: 'Pays', key: 'pays_residence', width: 6 },
      { header: 'Statut d’adhésion', key: 'statut_adhesion', width: 14 },
      { header: 'État', key: 'etat', width: 11 },
      { header: 'Date d’adhésion', key: 'date_adhesion', width: 14 },
    ] as const;
    const lignes = await this.db.tx(async (tx) => {
      const r = await tx.query<Record<(typeof colonnes)[number]['key'], string | null>>(
        `SELECT m.numero, m.nom, m.prenoms, m.sexe, m.telephone, m.email::text AS email, cat.libelle AS categorie,
                f.nom AS famille, m.village_origine, m.lieu_residence, m.pays_residence, m.statut_adhesion, m.etat,
                m.date_adhesion
           FROM membres m
           LEFT JOIN categories_membres cat ON cat.id = m.categorie_id
           LEFT JOIN familles f ON f.id = m.famille_id
          WHERE m.deleted_at IS NULL
          ORDER BY m.numero`,
      );
      await this.tracer(tx, t, 'export.membres_genere', { format, lignes: r.rows.length });
      return r.rows;
    });
    await t.avancer(50);
    let contenu: Buffer;
    if (format === 'csv') {
      contenu = versCsv(
        colonnes.map((c) => c.header),
        lignes.map((l) => colonnes.map((c) => l[c.key])),
      );
    } else {
      const classeur = new ExcelJS.Workbook();
      classeur.creator = 'AssoFlow';
      const feuille = classeur.addWorksheet('Membres');
      feuille.columns = colonnes.map((c) => ({ ...c }));
      feuille.getRow(1).font = { bold: true };
      for (const l of lignes) feuille.addRow(l);
      contenu = Buffer.from(await classeur.xlsx.writeBuffer());
    }
    const cle = await this.deposer(t, format, contenu);
    return { _cle: cle, nomFichier: `membres-${jour()}.${format}`, lignes: lignes.length };
  }

  // --- export_audit (RF-ADM-042) -----------------------------------------------------------------------------

  private async exporterAudit(t: TacheEnCours): Promise<Record<string, unknown>> {
    const { format, debut, fin } = t.parametres as { format: 'csv' | 'jsonl'; debut?: string; fin?: string };
    const filtres = { du: debut, au: fin };
    const entetes = [
      'id',
      'date',
      'acteurId',
      'acteur',
      'acteurType',
      'action',
      'entiteType',
      'entiteId',
      'avant',
      'apres',
      'ip',
      'hash',
    ];
    const morceaux: string[] = [];
    let n = 0;
    await this.db.tx(async (tx) => {
      for await (const lot of this.auditLecture.parcourir(tx, filtres)) {
        for (const e of lot) {
          n++;
          if (format === 'jsonl') {
            morceaux.push(JSON.stringify(e));
          } else {
            morceaux.push(
              ligneCsv([
                e.id,
                e.date,
                e.acteur?.id ?? '',
                e.acteur?.nom ?? '',
                e.acteurType,
                e.action,
                e.entiteType,
                e.entiteId ?? '',
                e.avant ? JSON.stringify(e.avant) : '',
                e.apres ? JSON.stringify(e.apres) : '',
                e.ip ?? '',
                e.hash,
              ]),
            );
          }
        }
      }
      await this.tracer(tx, t, 'export.audit_genere', {
        format,
        debut: debut ?? null,
        fin: fin ?? null,
        lignes: n,
      });
    });
    await t.avancer(50);
    const contenu =
      format === 'jsonl'
        ? Buffer.from(morceaux.map((m) => `${m}\n`).join(''), 'utf8')
        : Buffer.concat([
            versCsv(entetes, []),
            Buffer.from(morceaux.map((m) => `${m}\r\n`).join(''), 'utf8'),
          ]);
    const cle = await this.deposer(t, format, contenu);
    return { _cle: cle, nomFichier: `audit-${jour()}.${format}`, lignes: n };
  }

  // --- Purge (docs/03 §10 : fichiers d'export supprimés après `conservation.exports_jours`, 7 par défaut) -------

  async purger(associationId: string): Promise<number> {
    const contexte = { requestId: `job-exports-${associationId}`, associationId };
    const anciennes = await this.db.tx(
      async (tx) =>
        tx.query<{ id: string; cle: string }>(
          `SELECT id, resultat->>'_cle' AS cle FROM taches
            WHERE statut = 'terminee' AND resultat ? '_cle'
              AND termine_at < now() - make_interval(days => $1)`,
          [(await lireDureesConservation(tx)).exportsJours],
        ),
      contexte,
    );
    for (const l of anciennes.rows) {
      await this.stockage.supprimer(l.cle);
      await this.db.tx(
        (tx) =>
          tx.query(
            `UPDATE taches SET resultat = (resultat - '_cle') || '{"expire": true}'::jsonb WHERE id = $1`,
            [l.id],
          ),
        contexte,
      );
    }
    if (anciennes.rows.length > 0) {
      this.logger.log(`Exports purgés (${associationId}) : ${anciennes.rows.length} fichier(s)`);
    }
    return anciennes.rows.length;
  }
}
