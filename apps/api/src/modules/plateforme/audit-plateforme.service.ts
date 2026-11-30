import { Injectable } from '@nestjs/common';
import type { AuthRequete } from '../../common/auth/auth-requete.js';
import { ErreurMetier } from '../../common/erreur-metier.js';
import { decoderCurseurTri, encoderCurseurTri } from '../../common/pagination.js';
import { DatabaseService } from '../../infra/database.js';
import { ctxPlateforme } from './commun.js';

interface LigneAudit {
  id: string;
  created_at: Date;
  acteur_id: string | null;
  acteur_nom: string | null;
  acteur_type: string;
  action: string;
  entite_type: string;
  entite_id: string | null;
  avant: Record<string, unknown> | null;
  apres: Record<string, unknown> | null;
  ip: string | null;
  hash: string;
}

/**
 * Lecture du journal d'audit par la plateforme (E9-04, RF-SUP-005, RF-SUP-052) : chaîne plateforme
 * (`association_id NULL`, politique `audit_lecture` réservée au super-admin) ou chaîne d'un tenant (contexte RLS
 * posé sur ce tenant). Ordre antéchronologique, curseur sur l'id.
 */
@Injectable()
export class AuditPlateformeService {
  constructor(private readonly db: DatabaseService) {}

  async lister(auth: AuthRequete, associationId: string | null, limite: number, curseur?: string) {
    const position = decoderCurseurTri(curseur, 'audit');
    if (position && !/^\d+$/.test(position.valeur)) {
      throw new ErreurMetier('VALIDATION', 'Curseur invalide', [
        { champ: 'curseur', code: 'INVALIDE', message: 'Curseur invalide' },
      ]);
    }
    return this.db.tx(
      async (tx) => {
        if (associationId) {
          const a = await tx.query(`SELECT 1 FROM associations WHERE id = $1`, [associationId]);
          if ((a.rowCount ?? 0) === 0) throw new ErreurMetier('INTROUVABLE', 'Association introuvable');
        }
        const r = await tx.query<LigneAudit>(
          `SELECT l.id::text AS id, l.created_at, l.acteur_id, u.prenoms || ' ' || u.nom AS acteur_nom,
                  l.acteur_type, l.action, l.entite_type, l.entite_id, l.avant, l.apres, host(l.ip) AS ip, l.hash
             FROM audit_log l LEFT JOIN users u ON u.id = l.acteur_id
            WHERE l.association_id IS NOT DISTINCT FROM $1::uuid
              AND ($2::bigint IS NULL OR l.id < $2::bigint)
            ORDER BY l.id DESC LIMIT $3`,
          [associationId, position?.valeur ?? null, limite + 1],
        );
        const lignes = r.rows.slice(0, limite);
        const derniere = r.rows.length > limite ? lignes[lignes.length - 1]! : null;
        return {
          donnees: lignes.map((l) => ({
            id: Number(l.id),
            date: l.created_at.toISOString(),
            acteur: l.acteur_id ? { id: l.acteur_id, nom: l.acteur_nom ?? '' } : null,
            acteurType: l.acteur_type,
            action: l.action,
            entiteType: l.entite_type,
            entiteId: l.entite_id,
            avant: l.avant,
            apres: l.apres,
            ip: l.ip,
            hash: l.hash,
          })),
          page: {
            curseurSuivant: derniere
              ? encoderCurseurTri({ tri: 'audit', valeur: derniere.id, id: derniere.id })
              : null,
            total: null,
          },
        };
      },
      ctxPlateforme(auth, associationId ?? undefined),
    );
  }
}
