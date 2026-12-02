import { associationMajSchema, telephoneSchema } from '@assoflow/contracts';
import { z } from 'zod';

/** Schémas des requêtes du tag « Plateforme » (docs/openapi.yaml, E9). */

const requis = (max: number) => z.string().trim().min(1, 'Champ obligatoire').max(max);

/** `POST /plateforme/associations` (CreationAssociation) : association + président (RG-ASS-001). */
export const creationAssociationSchema = z.object({
  association: associationMajSchema.extend({
    nom: requis(150),
    village: requis(100),
    region: requis(100),
  }),
  president: z.object({
    telephone: telephoneSchema,
    nom: requis(100),
    prenoms: requis(150),
  }),
});
export type CreationAssociationPlateforme = z.infer<typeof creationAssociationSchema>;

/** `PATCH /plateforme/associations/{id}` (MajPlateformeAssociation, RF-SUP-004). */
export const majPlateformeAssociationSchema = z
  .object({
    plan: z.enum(['gratuit', 'premium']),
    quotaSmsMensuel: z.number().int().min(0).max(10_000_000),
  })
  .partial();

export const filtresAssociationsSchema = z.object({
  q: z.string().trim().max(100).optional(),
  statut: z.enum(['active', 'suspendue', 'archivee']).optional(),
  plan: z.enum(['gratuit', 'premium']).optional(),
  region: z.string().trim().max(100).optional(),
  limite: z.string().optional(),
  curseur: z.string().optional(),
});

export const paginationSchema = z.object({
  limite: z.string().optional(),
  curseur: z.string().optional(),
});

/** `POST /public/demandes-association` (DemandeAssociation, RF-SUP-013) : champs en lecture seule ignorés. */
export const demandeAssociationSchema = z.object({
  nom: requis(150),
  village: requis(100),
  region: requis(100),
  recepisseNumero: z
    .string()
    .trim()
    .max(100)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional(),
  demandeurNom: requis(150),
  demandeurTel: telephoneSchema,
  demandeurRole: requis(100),
});

export const filtresDemandesSchema = z.object({
  statut: z.enum(['en_attente', 'validee', 'rejetee']).optional(),
  limite: z.string().optional(),
  curseur: z.string().optional(),
});

export const filtresUtilisateursSchema = z.object({
  q: z.string().trim().max(100).optional(),
  limite: z.string().optional(),
  curseur: z.string().optional(),
});

export const filtresAppareilsSchema = z.object({
  associationId: z.uuid().optional(),
  avecRejets: z.string().optional(),
  inactifsDepuisJours: z
    .string()
    .regex(/^\d{1,4}$/, 'Nombre de jours attendu')
    .transform(Number)
    .optional(),
  limite: z.string().optional(),
  curseur: z.string().optional(),
});

export const parametreSchema = z.object({ valeur: z.unknown() });

/**
 * Paramètres globaux modifiables (RF-SUP-040, RF-SUP-043, RF-SUP-044) : liste blanche, chaque clé a son schéma et
 * sa valeur par défaut. Toute autre clé → 404.
 */
export const PARAMETRES_PLATEFORME = {
  'app.version_minimale': {
    schema: z.string().regex(/^\d+\.\d+\.\d+$/, 'Version au format x.y.z attendue'),
    defaut: '1.0.0',
  },
  'sms.expediteur': {
    schema: z.string().regex(/^[A-Za-z0-9 ]{1,11}$/, '11 caractères alphanumériques au plus (sender ID)'),
    defaut: 'AssoFlow',
  },
  'sms.ordre_fournisseurs': {
    schema: z
      .array(z.enum(['agregateur_a', 'agregateur_b', 'simulateur', 'simulateur_b', 'journal']))
      .min(1)
      .max(5)
      .refine((v) => new Set(v).size === v.length, 'Fournisseur en double'),
    defaut: ['agregateur_a', 'agregateur_b'],
  },
  'langues.disponibles': {
    schema: z
      .array(z.string().regex(/^[a-z]{2}$/))
      .min(1)
      .max(10)
      .refine((v) => v.includes('fr'), 'Le français reste disponible'),
    defaut: ['fr'],
  },
  /** Contenu des notifications envoyées effacé après ce délai (docs/03 §10 : 13 mois ≈ 396 jours). */
  'conservation.notifications_jours': {
    schema: z.number().int().min(30).max(3650),
    defaut: 396,
  },
  'conservation.sessions_jours': {
    schema: z.number().int().min(7).max(3650),
    defaut: 90,
  },
  'conservation.exports_jours': {
    schema: z.number().int().min(1).max(90),
    defaut: 7,
  },
  'conservation.demandes_rejetees_jours': {
    schema: z.number().int().min(30).max(3650),
    defaut: 365,
  },
  /** Lien « Supervision » du tableau de bord plateforme (P1, E9-09) ; chaîne vide = pas de lien. */
  'supervision.url': {
    schema: z.union([
      z.literal(''),
      z
        .string()
        .max(500)
        .regex(/^https:\/\/[^\s/?#]+[^\s]*$/, 'Adresse https:// attendue'),
    ]),
    defaut: '',
  },
} as const satisfies Record<string, { schema: z.ZodType; defaut: unknown }>;
export type CleParametre = keyof typeof PARAMETRES_PLATEFORME;

export function estCleParametre(cle: string): cle is CleParametre {
  return Object.prototype.hasOwnProperty.call(PARAMETRES_PLATEFORME, cle);
}
