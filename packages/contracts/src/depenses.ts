import { z } from 'zod';
import { montantSchema } from './montant.js';
import { PERMISSIONS, PERMISSIONS_RESERVEES_PRESIDENT } from './permissions.js';
import { UUID_V7 } from './uuid.js';

/** Schémas des dépenses, de la trésorerie et des délégations (E7, RG-DEP, RG-TRE, RF-ADM-032). */

export const STATUTS_DEPENSE = ['soumise', 'validee', 'rejetee', 'payee', 'annulee'] as const;
export type StatutDepense = (typeof STATUTS_DEPENSE)[number];
export const DECISIONS_DEPENSE = ['approuvee', 'rejetee'] as const;
export const STATUTS_DELEGATION = ['a_venir', 'active', 'expiree', 'annulee'] as const;

/** Montant d'une dépense ou d'une opération de trésorerie : entier FCFA strictement positif. */
const montantOperation = montantSchema.min(1, 'Montant strictement positif').max(1_000_000_000_000);

const texte = (max: number) => z.string().trim().min(1, 'Champ obligatoire').max(max);
const texteOptionnel = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional();

/** `POST /depenses` (Depense) : id UUIDv7 client, statut `soumise` à la réception (RG-DEP-001). */
export const depenseCreationSchema = z.object({
  id: z.string().regex(UUID_V7, 'UUIDv7 attendu'),
  libelle: texte(200),
  montant: montantOperation,
  dateDepense: z.iso.date(),
  categorieId: z.uuid(),
  beneficiaire: texte(150),
  beneficiaireMembreId: z.uuid().nullable().optional(),
  compteId: z.uuid(),
  projetId: z.uuid().nullable().optional(),
});
export type DepenseCreation = z.infer<typeof depenseCreationSchema>;

/** `PATCH /depenses/{id}` (DepenseMaj) : champs modifiables d'une dépense soumise (RG-DEP-010). */
export const depenseMajSchema = z
  .object({
    libelle: texte(200),
    categorieId: z.uuid(),
    beneficiaire: texte(150),
    beneficiaireMembreId: z.uuid().nullable(),
    projetId: z.uuid().nullable(),
  })
  .partial();
export type DepenseMaj = z.infer<typeof depenseMajSchema>;

/** `POST /depenses/{id}/decision` (Decision) : motif obligatoire pour un rejet (RG-DEP-005). */
export const decisionDepenseSchema = z
  .object({ decision: z.enum(DECISIONS_DEPENSE), motif: texteOptionnel(500) })
  .superRefine((d, ctx) => {
    if (d.decision === 'rejetee' && (!d.motif || d.motif.length < 3)) {
      ctx.addIssue({
        code: 'custom',
        path: ['motif'],
        message: 'Motif obligatoire pour un rejet (3 caractères min.)',
      });
    }
  });
export type DecisionDepense = z.infer<typeof decisionDepenseSchema>;

/** `POST /transferts` (TransfertCreation, RG-TRE-002). */
export const transfertSchema = z
  .object({
    compteSourceId: z.uuid(),
    compteDestId: z.uuid(),
    montant: montantOperation,
    dateTransfert: z.iso.date(),
    libelle: texte(200),
  })
  .refine((t) => t.compteSourceId !== t.compteDestId, {
    path: ['compteDestId'],
    message: 'Choisissez deux comptes différents',
  });
export type TransfertCreation = z.infer<typeof transfertSchema>;

/** `POST /ajustements` (AjustementCreation, RG-TRE-004) : motif et pièce justificative obligatoires. */
export const ajustementSchema = z.object({
  id: z.uuid(),
  compteId: z.uuid(),
  sens: z.enum(['entree', 'sortie']),
  montant: montantOperation,
  dateOperation: z.iso.date(),
  motif: z.string().trim().min(3).max(500),
  pieceJointeId: z.uuid(),
});
export type AjustementCreation = z.infer<typeof ajustementSchema>;

/** `PATCH /comptes/{id}` : seuls les champs descriptifs et l'activation (le solde vient du journal). */
export const compteMajSchema = z
  .object({
    libelle: texte(100),
    banqueOuOperateur: texteOptionnel(100),
    numeroCompte: texteOptionnel(50),
    actif: z.boolean(),
  })
  .partial();
export type CompteMaj = z.infer<typeof compteMajSchema>;

/** Durée maximale d'une délégation (contrainte de la table `delegations`). */
export const DELEGATION_DUREE_MAX_JOURS = 90;

/** Permissions délégables : toutes sauf celles réservées au président (gestion des accès et des rôles). */
export const PERMISSIONS_DELEGABLES = PERMISSIONS.filter((p) => !PERMISSIONS_RESERVEES_PRESIDENT.includes(p));

/** `POST /delegations` (Delegation, RF-ADM-032). */
export const delegationSchema = z
  .object({
    delegataireId: z.uuid(),
    permission: z.enum(PERMISSIONS_DELEGABLES as [string, ...string[]]),
    debut: z.iso.datetime({ offset: true }),
    fin: z.iso.datetime({ offset: true }),
    motif: texteOptionnel(500),
  })
  .superRefine((d, ctx) => {
    const debut = Date.parse(d.debut);
    const fin = Date.parse(d.fin);
    if (fin <= debut) ctx.addIssue({ code: 'custom', path: ['fin'], message: 'La fin doit suivre le début' });
    if (fin - debut > DELEGATION_DUREE_MAX_JOURS * 86_400_000) {
      ctx.addIssue({ code: 'custom', path: ['fin'], message: `${DELEGATION_DUREE_MAX_JOURS} jours au plus` });
    }
  });
export type DelegationCreation = z.infer<typeof delegationSchema>;

/** RG-DEP-002 : deux validations au-delà du seuil de double validation (valeur figée à la création). */
export function validationsRequises(montant: number, seuilDoubleValidation: number): 1 | 2 {
  return montant > seuilDoubleValidation ? 2 : 1;
}
