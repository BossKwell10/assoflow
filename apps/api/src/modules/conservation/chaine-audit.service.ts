import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type { ContexteRequete } from '../../common/contexte.js';
import { DatabaseService } from '../../infra/database.js';
import { FilesService } from '../../infra/files/files.js';
import { AuditService } from '../audit/audit.service.js';

export interface VerificationChaine {
  /** `null` = chaîne plateforme. */
  associationId: string | null;
  lignes: number;
  /** Identifiant (`audit_log.id`) de la première ligne en rupture ; `null` si la chaîne est intacte. */
  premiereRupture: number | null;
  motif: 'hash_precedent' | 'hash' | null;
}

export interface BilanChaines {
  chaines: number;
  lignes: number;
  ruptures: VerificationChaine[];
  /** Chaînes dont la vérification n'a pas pu s'exécuter (erreur technique). */
  enEchec: number;
}

/**
 * Vérification de la chaîne d'audit (docs/04 §7, docs/06 §3), job `audit.verifier_chaine` à 01:00 GMT : la
 * fonction `app_verifier_chaine_audit(uuid)` (migration 0012) recalcule chaque hash, chaîne plateforme puis chaque
 * association quel que soit son statut, une transaction par chaîne. Une rupture est journalisée en erreur et tracée
 * dans l'audit plateforme (`audit.chaine_rompue`).
 */
@Injectable()
export class ChaineAuditService implements OnModuleInit {
  private readonly logger = new Logger('ChaineAudit');
  private readonly contexte: ContexteRequete = {
    requestId: 'job-audit-verifier-chaine',
    rolePlateforme: 'super_admin',
  };

  constructor(
    private readonly db: DatabaseService,
    private readonly files: FilesService,
    private readonly audit: AuditService,
  ) {}

  onModuleInit(): void {
    this.files.planifier({
      nom: 'audit.verifier_chaine',
      cron: '0 1 * * *',
      executer: () => this.verifier(),
    });
  }

  /** Une chaîne (`null` = plateforme). */
  verifierChaine(associationId: string | null): Promise<VerificationChaine> {
    return this.db.tx(async (tx) => {
      const r = await tx.query<{ lignes: string; premiere_rupture: string | null; motif: string | null }>(
        `SELECT lignes, premiere_rupture, motif FROM app_verifier_chaine_audit($1::uuid)`,
        [associationId],
      );
      const l = r.rows[0]!;
      return {
        associationId,
        lignes: Number(l.lignes),
        premiereRupture: l.premiere_rupture === null ? null : Number(l.premiere_rupture),
        motif: l.motif as VerificationChaine['motif'],
      };
    }, this.contexte);
  }

  /** Toutes les chaînes (job planifié, tests, exploitation). */
  async verifier(): Promise<BilanChaines> {
    const associations = await this.db.tx(
      async (tx) => (await tx.query<{ id: string }>(`SELECT id FROM associations ORDER BY id`)).rows,
      this.contexte,
    );
    const bilan: BilanChaines = { chaines: 0, lignes: 0, ruptures: [], enEchec: 0 };
    for (const id of [null, ...associations.map((a) => a.id)]) {
      try {
        const v = await this.verifierChaine(id);
        bilan.chaines++;
        bilan.lignes += v.lignes;
        if (v.premiereRupture !== null) {
          bilan.ruptures.push(v);
          this.logger.error(
            `Chaîne d'audit rompue (${id ?? 'plateforme'}) : ligne ${v.premiereRupture}, motif ${v.motif}`,
          );
        }
      } catch (e) {
        bilan.enEchec++;
        this.logger.error(
          `Vérification de la chaîne ${id ?? 'plateforme'} en échec : ${(e as Error).message}`,
        );
      }
    }
    if (bilan.ruptures.length > 0) {
      await this.db.tx(
        (tx) =>
          this.audit.tracer(tx, {
            associationId: null,
            acteurId: null,
            acteurType: 'systeme',
            action: 'audit.chaine_rompue',
            entiteType: 'audit',
            apres: {
              chaines: bilan.chaines,
              lignes: bilan.lignes,
              ruptures: bilan.ruptures.map((r) => ({ ...r })),
            },
          }),
        this.contexte,
      );
    }
    this.logger.log(
      `Vérification de la chaîne d'audit : ${bilan.chaines} chaîne(s), ${bilan.lignes} ligne(s), ` +
        `${bilan.ruptures.length} rupture(s), ${bilan.enEchec} échec(s)`,
    );
    return bilan;
  }
}
