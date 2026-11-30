import { Injectable } from '@nestjs/common';
import { masquerTelephone } from '@assoflow/contracts';
import { z } from 'zod';
import { ErreurMetier } from '../../common/erreur-metier.js';
import { decoderCurseurTri, encoderCurseurTri } from '../../common/pagination.js';
import { DatabaseService, type Tx } from '../../infra/database.js';

/** Filtres du journal d'audit du tenant (`GET /audit`, export `export_audit`). */
export const filtresAuditSchema = z.object({
  acteurId: z.uuid().optional(),
  action: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[a-z_]+(\.[a-z_]+)?$/, 'Action attendue : « entite » ou « entite.verbe_passe »')
    .optional(),
  entiteType: z.string().trim().min(1).max(40).optional(),
  entiteId: z.string().trim().min(1).max(64).optional(),
  du: z.iso.date().optional(),
  au: z.iso.date().optional(),
});
export type FiltresAudit = z.infer<typeof filtresAuditSchema>;

interface LigneAudit {
  id: string;
  created_at: Date;
  acteur_id: string | null;
  acteur_nom: string | null;
  acteur_type: string;
  action: string;
  entite_type: string;
  entite_id: string | null;
  avant: unknown;
  apres: unknown;
  ip: string | null;
  hash: string;
}

export interface EntreeAuditDto {
  id: number;
  date: string;
  acteur: { id: string; nom: string } | null;
  acteurType: string;
  action: string;
  entiteType: string;
  entiteId: string | null;
  avant: Record<string, unknown> | null;
  apres: Record<string, unknown> | null;
  ip: string | null;
  hash: string;
}

/** Clés jamais exposées, même si une trace ancienne les contenait (docs/04 §7 : aucun secret). */
const CLE_SENSIBLE =
  /(mot_?de_?passe|password|secret|jeton|token|otp|totp|code_?secours|hash_?mdp|pepper|cle_?privee)/i;
const TELEPHONE = /\+[1-9]\d{7,14}/g;

/** Retire les clés sensibles et masque les téléphones en clair (défense en profondeur). */
export function assainir(valeur: unknown): unknown {
  if (typeof valeur === 'string') return valeur.replace(TELEPHONE, (t) => masquerTelephone(t));
  if (Array.isArray(valeur)) return valeur.map(assainir);
  if (valeur && typeof valeur === 'object') {
    return Object.fromEntries(
      Object.entries(valeur as Record<string, unknown>)
        .filter(([k]) => !CLE_SENSIBLE.test(k))
        .map(([k, v]) => [k, assainir(v)]),
    );
  }
  return valeur;
}

function versDto(l: LigneAudit): EntreeAuditDto {
  const objet = (v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v) ? (assainir(v) as Record<string, unknown>) : null;
  return {
    id: Number(l.id),
    date: l.created_at.toISOString(),
    acteur: l.acteur_id ? { id: l.acteur_id, nom: l.acteur_nom ?? '' } : null,
    acteurType: l.acteur_type,
    action: l.action,
    entiteType: l.entite_type,
    entiteId: l.entite_id,
    avant: objet(l.avant),
    apres: objet(l.apres),
    ip: l.ip,
    hash: l.hash,
  };
}

/**
 * Consultation du journal d'audit du tenant (A26, RF-ADM-040 à 044) : uniquement la chaîne de l'association active
 * (jamais la chaîne plateforme), filtrable, du plus récent au plus ancien, curseur sur l'identifiant (ordre de
 * chaînage, migration 0006).
 */
@Injectable()
export class AuditLectureService {
  constructor(private readonly db: DatabaseService) {}

  /** Page de `limite` entrées antérieures à `avantId` (exclu). */
  async page(tx: Tx, f: FiltresAudit, limite: number, avantId: string | null): Promise<LigneAudit[]> {
    const params: unknown[] = [];
    const p = (v: unknown) => {
      params.push(v);
      return `$${params.length}`;
    };
    const conditions = ['a.association_id = app_association_id()'];
    if (f.acteurId) conditions.push(`a.acteur_id = ${p(f.acteurId)}::uuid`);
    if (f.action) {
      conditions.push(
        f.action.includes('.')
          ? `a.action = ${p(f.action)}`
          : `a.action LIKE ${p(`${f.action.replace(/_/g, '\\_')}.%`)}`,
      );
    }
    if (f.entiteType) conditions.push(`a.entite_type = ${p(f.entiteType)}`);
    if (f.entiteId) conditions.push(`a.entite_id = ${p(f.entiteId)}`);
    if (f.du) conditions.push(`a.created_at >= (${p(f.du)}::date::timestamp AT TIME ZONE 'UTC')`);
    if (f.au) conditions.push(`a.created_at < ((${p(f.au)}::date + 1)::timestamp AT TIME ZONE 'UTC')`);
    if (avantId) conditions.push(`a.id < ${p(avantId)}::bigint`);
    const r = await tx.query<LigneAudit>(
      `SELECT a.id::text AS id, a.created_at, a.acteur_id,
              CASE WHEN u.id IS NULL THEN NULL ELSE trim(u.prenoms || ' ' || u.nom) END AS acteur_nom,
              a.acteur_type, a.action, a.entite_type, a.entite_id, a.avant, a.apres, host(a.ip) AS ip, a.hash
         FROM audit_log a LEFT JOIN users u ON u.id = a.acteur_id
        WHERE ${conditions.join(' AND ')}
        ORDER BY a.id DESC LIMIT ${p(limite)}`,
      params,
    );
    return r.rows;
  }

  lister(f: FiltresAudit, limite: number, curseur?: string) {
    const position = decoderCurseurTri(curseur, 'audit');
    if (position && !/^\d{1,19}$/.test(position.id)) {
      throw new ErreurMetier('VALIDATION', 'Curseur invalide', [
        { champ: 'curseur', code: 'INVALIDE', message: 'Curseur invalide' },
      ]);
    }
    return this.db.tx(async (tx) => {
      const lignes = await this.page(tx, f, limite + 1, position?.id ?? null);
      const donnees = lignes.slice(0, limite);
      const derniere = lignes.length > limite ? donnees[donnees.length - 1]! : null;
      return {
        donnees: donnees.map(versDto),
        page: {
          curseurSuivant: derniere
            ? encoderCurseurTri({ tri: 'audit', valeur: derniere.id, id: derniere.id })
            : null,
          total: null,
        },
      };
    });
  }

  /** Parcourt tout le périmètre filtré par lots (export), dans la transaction fournie. */
  async *parcourir(tx: Tx, f: FiltresAudit, lot = 2000): AsyncGenerator<EntreeAuditDto[]> {
    let avant: string | null = null;
    for (;;) {
      const lignes = await this.page(tx, f, lot, avant);
      if (lignes.length === 0) return;
      yield lignes.map(versDto);
      if (lignes.length < lot) return;
      avant = lignes[lignes.length - 1]!.id;
    }
  }
}
