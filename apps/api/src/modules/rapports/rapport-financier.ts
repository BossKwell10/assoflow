import { formatMontant } from '@assoflow/contracts';
import ExcelJS from 'exceljs';
import type { Content, TDocumentDefinitions } from 'pdfmake/interfaces.js';
import { genererPdf } from '../../common/pdf.js';
import type { Tx } from '../../infra/database.js';

export interface RapportFinancier {
  association: { nom: string; sigle: string | null };
  debut: string;
  fin: string;
  comptes: {
    compteId: string;
    libelle: string;
    type: string;
    ouverture: number;
    entrees: number;
    sorties: number;
    cloture: number;
  }[];
  entreesParOrigine: { origine: string; libelle: string; montant: number }[];
  sortiesParCategorie: { origine: string; categorieId: string | null; libelle: string; montant: number }[];
  depenses: {
    numero: string;
    date: string;
    libelle: string;
    categorie: string;
    beneficiaire: string;
    compte: string;
    montant: number;
  }[];
  annulations: {
    numeroRecu: string;
    numeroRecuAnnule: string;
    date: string;
    compte: string;
    montant: number;
    motif: string;
  }[];
  totaux: { ouverture: number; entrees: number; sorties: number; cloture: number };
}

const LIBELLES_ENTREES: Record<string, string> = {
  paiement: 'Cotisations et paiements des membres',
  transfert: 'Transferts reçus d’un autre compte',
  ajustement: 'Ajustements de trésorerie (entrées)',
  solde_initial: 'Soldes initiaux',
};

const LIBELLES_SORTIES: Record<string, string> = {
  annulation_paiement: 'Annulations de paiements',
  transfert: 'Transferts vers un autre compte',
  ajustement: 'Ajustements de trésorerie (sorties)',
};

/**
 * RG-RAP-003 (RF-071) : sur la période `[debut, fin]` (dates métier, bornes incluses) et depuis le journal
 * `mouvements` (RG-TRE-001) : solde d'ouverture par compte (solde initial + mouvements antérieurs), entrées par
 * origine, sorties par catégorie de dépense (les autres sorties par nature), solde de clôture par compte, liste des
 * dépenses payées et des annulations de paiement. Invariant : ouverture + entrées − sorties = clôture.
 */
export async function calculerRapportFinancier(
  tx: Tx,
  debut: string,
  fin: string,
): Promise<RapportFinancier> {
  const a = await tx.query<{ nom: string; sigle: string | null }>(
    `SELECT nom, sigle FROM associations WHERE id = app_association_id()`,
  );
  const comptes = await tx.query<{
    id: string;
    libelle: string;
    type: string;
    ouverture: string;
    entrees: string;
    sorties: string;
  }>(
    `SELECT c.id, c.libelle, c.type,
            c.solde_initial + coalesce(sum(CASE WHEN mv.sens = 'entree' THEN mv.montant ELSE -mv.montant END)
                                         FILTER (WHERE mv.date_operation < $1::date), 0) AS ouverture,
            coalesce(sum(mv.montant) FILTER (WHERE mv.sens = 'entree' AND mv.date_operation BETWEEN $1 AND $2), 0)
              AS entrees,
            coalesce(sum(mv.montant) FILTER (WHERE mv.sens = 'sortie' AND mv.date_operation BETWEEN $1 AND $2), 0)
              AS sorties
       FROM comptes_tresorerie c LEFT JOIN mouvements mv ON mv.compte_id = c.id
      GROUP BY c.id ORDER BY c.type, c.libelle`,
    [debut, fin],
  );
  const entrees = await tx.query<{ origine: string; montant: string }>(
    `SELECT origine_type AS origine, sum(montant) AS montant FROM mouvements
      WHERE sens = 'entree' AND date_operation BETWEEN $1 AND $2
      GROUP BY origine_type ORDER BY sum(montant) DESC`,
    [debut, fin],
  );
  const sorties = await tx.query<{
    origine: string;
    categorie_id: string | null;
    libelle: string | null;
    montant: string;
  }>(
    `SELECT mv.origine_type AS origine, cd.id AS categorie_id, cd.libelle, sum(mv.montant) AS montant
       FROM mouvements mv LEFT JOIN categories_depense cd ON cd.id = mv.categorie_depense_id
      WHERE mv.sens = 'sortie' AND mv.date_operation BETWEEN $1 AND $2
      GROUP BY mv.origine_type, cd.id, cd.libelle ORDER BY (mv.origine_type = 'depense') DESC, sum(mv.montant) DESC`,
    [debut, fin],
  );
  const depenses = await tx.query<{
    numero: string;
    date: string;
    libelle: string;
    categorie: string;
    beneficiaire: string;
    compte: string;
    montant: string;
  }>(
    `SELECT d.numero, mv.date_operation AS date, d.libelle, cd.libelle AS categorie, d.beneficiaire,
            c.libelle AS compte, mv.montant
       FROM mouvements mv
       JOIN depenses d ON d.id = mv.origine_id
       JOIN categories_depense cd ON cd.id = d.categorie_id
       JOIN comptes_tresorerie c ON c.id = mv.compte_id
      WHERE mv.origine_type = 'depense' AND mv.sens = 'sortie' AND mv.date_operation BETWEEN $1 AND $2
      ORDER BY mv.date_operation, d.numero`,
    [debut, fin],
  );
  const annulations = await tx.query<{
    numero_recu: string;
    numero_recu_annule: string;
    date: string;
    compte: string;
    montant: string;
    motif: string;
  }>(
    `SELECT an.numero_recu, o.numero_recu AS numero_recu_annule, mv.date_operation AS date, c.libelle AS compte,
            mv.montant, an.motif
       FROM mouvements mv
       JOIN paiements an ON an.id = mv.origine_id
       JOIN paiements o ON o.id = an.annule_paiement_id
       JOIN comptes_tresorerie c ON c.id = mv.compte_id
      WHERE mv.origine_type = 'annulation_paiement' AND mv.date_operation BETWEEN $1 AND $2
      ORDER BY mv.date_operation, an.numero_recu`,
    [debut, fin],
  );
  const lignesComptes = comptes.rows.map((c) => {
    const ouverture = Number(c.ouverture);
    const e = Number(c.entrees);
    const s = Number(c.sorties);
    return {
      compteId: c.id,
      libelle: c.libelle,
      type: c.type,
      ouverture,
      entrees: e,
      sorties: s,
      cloture: ouverture + e - s,
    };
  });
  const somme = (k: 'ouverture' | 'entrees' | 'sorties' | 'cloture') =>
    lignesComptes.reduce((t, c) => t + c[k], 0);
  return {
    association: a.rows[0]!,
    debut,
    fin,
    comptes: lignesComptes,
    entreesParOrigine: entrees.rows.map((x) => ({
      origine: x.origine,
      libelle: LIBELLES_ENTREES[x.origine] ?? x.origine,
      montant: Number(x.montant),
    })),
    sortiesParCategorie: sorties.rows.map((x) => ({
      origine: x.origine,
      categorieId: x.categorie_id,
      libelle:
        x.origine === 'depense'
          ? `Dépenses — ${x.libelle ?? 'sans catégorie'}`
          : (LIBELLES_SORTIES[x.origine] ?? x.origine),
      montant: Number(x.montant),
    })),
    depenses: depenses.rows.map((d) => ({ ...d, montant: Number(d.montant) })),
    annulations: annulations.rows.map((x) => ({
      numeroRecu: x.numero_recu,
      numeroRecuAnnule: x.numero_recu_annule,
      date: x.date,
      compte: x.compte,
      montant: Number(x.montant),
      motif: x.motif,
    })),
    totaux: {
      ouverture: somme('ouverture'),
      entrees: somme('entrees'),
      sorties: somme('sorties'),
      cloture: somme('cloture'),
    },
  };
}

const dateFr = (iso: string) => iso.split('-').reverse().join('/');
const nomAssociation = (r: RapportFinancier) =>
  r.association.sigle ? `${r.association.nom} (${r.association.sigle})` : r.association.nom;
const montant = (n: number) => ({ text: formatMontant(n, false), alignment: 'right' as const });

function tableau(entetes: string[], lignes: (string | Content)[][], largeurs: (string | number)[]): Content {
  return {
    table: {
      headerRows: 1,
      widths: largeurs,
      body: [entetes.map((e) => ({ text: e, bold: true, fillColor: '#f1f3f5' })), ...lignes],
    },
    layout: 'lightHorizontalLines',
    fontSize: 8,
    margin: [0, 4, 0, 10],
  };
}

const titre = (t: string): Content => ({ text: t, bold: true, fontSize: 11, margin: [0, 8, 0, 2] });

/** PDF A4 du rapport financier (RF-072). Montants en FCFA. */
export function pdfRapportFinancier(r: RapportFinancier): Promise<Buffer> {
  const vide = (n: number, colonnes: number): (string | Content)[][] =>
    n === 0
      ? [
          [
            { text: 'Aucune ligne sur la période', italics: true, colSpan: colonnes },
            ...Array(colonnes - 1).fill(''),
          ],
        ]
      : [];
  const definition: TDocumentDefinitions = {
    pageSize: 'A4',
    pageMargins: [36, 36, 36, 40],
    info: { title: `Rapport financier ${r.debut} – ${r.fin}`, creator: 'AssoFlow' },
    defaultStyle: { font: 'Roboto', fontSize: 9 },
    footer: (page, pages) => ({
      text: `${nomAssociation(r)} — rapport financier du ${dateFr(r.debut)} au ${dateFr(r.fin)} — page ${page}/${pages}`,
      fontSize: 7,
      color: '#868e96',
      margin: [36, 10, 36, 0],
    }),
    content: [
      { text: nomAssociation(r), bold: true, fontSize: 13 },
      {
        text: `RAPPORT FINANCIER du ${dateFr(r.debut)} au ${dateFr(r.fin)}`,
        bold: true,
        fontSize: 14,
        color: '#1c7ed6',
        margin: [0, 6, 0, 2],
      },
      { text: 'Montants en francs CFA (XOF).', fontSize: 8, color: '#555555' },
      titre('Synthèse'),
      tableau(
        ['Solde d’ouverture', 'Entrées', 'Sorties', 'Solde de clôture'],
        [
          [
            montant(r.totaux.ouverture),
            montant(r.totaux.entrees),
            montant(r.totaux.sorties),
            montant(r.totaux.cloture),
          ],
        ],
        ['*', '*', '*', '*'],
      ),
      titre('Soldes par compte'),
      tableau(
        ['Compte', 'Ouverture', 'Entrées', 'Sorties', 'Clôture'],
        r.comptes.map((c) => [
          c.libelle,
          montant(c.ouverture),
          montant(c.entrees),
          montant(c.sorties),
          montant(c.cloture),
        ]),
        ['*', 'auto', 'auto', 'auto', 'auto'],
      ),
      titre('Entrées par origine'),
      tableau(
        ['Origine', 'Montant'],
        [
          ...r.entreesParOrigine.map((e) => [e.libelle, montant(e.montant)]),
          ...vide(r.entreesParOrigine.length, 2),
        ],
        ['*', 'auto'],
      ),
      titre('Sorties par catégorie'),
      tableau(
        ['Catégorie', 'Montant'],
        [
          ...r.sortiesParCategorie.map((s) => [s.libelle, montant(s.montant)]),
          ...vide(r.sortiesParCategorie.length, 2),
        ],
        ['*', 'auto'],
      ),
      titre('Dépenses payées'),
      tableau(
        ['N°', 'Date', 'Libellé', 'Catégorie', 'Bénéficiaire', 'Compte', 'Montant'],
        [
          ...r.depenses.map((d) => [
            d.numero,
            dateFr(d.date),
            d.libelle,
            d.categorie,
            d.beneficiaire,
            d.compte,
            montant(d.montant),
          ]),
          ...vide(r.depenses.length, 7),
        ],
        ['auto', 'auto', '*', 'auto', 'auto', 'auto', 'auto'],
      ),
      titre('Annulations de paiements'),
      tableau(
        ['N° annulation', 'Reçu annulé', 'Date', 'Compte', 'Motif', 'Montant'],
        [
          ...r.annulations.map((x) => [
            x.numeroRecu,
            x.numeroRecuAnnule,
            dateFr(x.date),
            x.compte,
            x.motif,
            montant(x.montant),
          ]),
          ...vide(r.annulations.length, 6),
        ],
        ['auto', 'auto', 'auto', 'auto', '*', 'auto'],
      ),
      {
        text: `Généré par AssoFlow le ${dateFr(new Date().toISOString().slice(0, 10))}`,
        fontSize: 7,
        color: '#868e96',
        margin: [0, 12, 0, 0],
      },
    ],
  };
  return genererPdf(definition);
}

/** Classeur Excel du rapport financier (RF-072) : une feuille par section. */
export async function xlsxRapportFinancier(r: RapportFinancier): Promise<Buffer> {
  const classeur = new ExcelJS.Workbook();
  classeur.creator = 'AssoFlow';
  const feuille = (
    nom: string,
    colonnes: { header: string; key: string; width: number; montant?: boolean }[],
    lignes: Record<string, unknown>[],
  ) => {
    const f = classeur.addWorksheet(nom);
    f.columns = colonnes.map(({ header, key, width }) => ({ header, key, width }));
    f.getRow(1).font = { bold: true };
    for (const l of lignes) f.addRow(l);
    for (const c of colonnes.filter((x) => x.montant)) f.getColumn(c.key).numFmt = '#,##0';
    return f;
  };
  const synthese = feuille(
    'Synthèse',
    [
      { header: 'Rubrique', key: 'rubrique', width: 32 },
      { header: 'Montant (FCFA)', key: 'montant', width: 18, montant: true },
    ],
    [
      { rubrique: 'Solde d’ouverture', montant: r.totaux.ouverture },
      { rubrique: 'Entrées', montant: r.totaux.entrees },
      { rubrique: 'Sorties', montant: r.totaux.sorties },
      { rubrique: 'Solde de clôture', montant: r.totaux.cloture },
    ],
  );
  synthese.insertRow(1, [
    `${nomAssociation(r)} — rapport financier du ${dateFr(r.debut)} au ${dateFr(r.fin)}`,
  ]);
  synthese.getRow(1).font = { bold: true };
  feuille(
    'Comptes',
    [
      { header: 'Compte', key: 'libelle', width: 26 },
      { header: 'Type', key: 'type', width: 14 },
      { header: 'Ouverture', key: 'ouverture', width: 14, montant: true },
      { header: 'Entrées', key: 'entrees', width: 14, montant: true },
      { header: 'Sorties', key: 'sorties', width: 14, montant: true },
      { header: 'Clôture', key: 'cloture', width: 14, montant: true },
    ],
    r.comptes,
  );
  feuille(
    'Entrées',
    [
      { header: 'Origine', key: 'libelle', width: 40 },
      { header: 'Montant (FCFA)', key: 'montant', width: 16, montant: true },
    ],
    r.entreesParOrigine,
  );
  feuille(
    'Sorties',
    [
      { header: 'Catégorie', key: 'libelle', width: 40 },
      { header: 'Montant (FCFA)', key: 'montant', width: 16, montant: true },
    ],
    r.sortiesParCategorie,
  );
  feuille(
    'Dépenses',
    [
      { header: 'N°', key: 'numero', width: 18 },
      { header: 'Date', key: 'date', width: 12 },
      { header: 'Libellé', key: 'libelle', width: 32 },
      { header: 'Catégorie', key: 'categorie', width: 20 },
      { header: 'Bénéficiaire', key: 'beneficiaire', width: 24 },
      { header: 'Compte', key: 'compte', width: 18 },
      { header: 'Montant (FCFA)', key: 'montant', width: 16, montant: true },
    ],
    r.depenses,
  );
  feuille(
    'Annulations',
    [
      { header: 'N° annulation', key: 'numeroRecu', width: 18 },
      { header: 'Reçu annulé', key: 'numeroRecuAnnule', width: 18 },
      { header: 'Date', key: 'date', width: 12 },
      { header: 'Compte', key: 'compte', width: 18 },
      { header: 'Motif', key: 'motif', width: 32 },
      { header: 'Montant (FCFA)', key: 'montant', width: 16, montant: true },
    ],
    r.annulations,
  );
  return Buffer.from(await classeur.xlsx.writeBuffer());
}
