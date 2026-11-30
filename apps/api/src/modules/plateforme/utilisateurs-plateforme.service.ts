import { Inject, Injectable, Logger } from '@nestjs/common';
import { masquerTelephone } from '@assoflow/contracts';
import type { AuthRequete } from '../../common/auth/auth-requete.js';
import { PermissionsService } from '../../common/auth/permissions.service.js';
import { ErreurMetier } from '../../common/erreur-metier.js';
import { decoderCurseur } from '../../common/pagination.js';
import { DatabaseService, type Tx } from '../../infra/database.js';
import { FOURNISSEUR_SMS, type FournisseurSms } from '../../infra/sms/fournisseur-sms.js';
import { AuditService } from '../audit/audit.service.js';
import { ComptesService } from '../auth/comptes.service.js';
import { SessionsService } from '../auth/sessions.service.js';
import { ctxPlateforme, paginer } from './commun.js';

interface LigneUtilisateur {
  id: string;
  telephone: string;
  nom: string;
  prenoms: string;
  statut: string;
  verrouille: boolean;
  role_plateforme: string | null;
  curseur_ts: string;
}

interface LigneAcces {
  user_id: string;
  association_id: string;
  association_nom: string;
  role_code: string;
  role_libelle: string;
  permissions: string[];
}

const SELECT_UTILISATEUR = `SELECT id, telephone, nom, prenoms, statut,
       coalesce(verrouille_jusqua > now(), false) AS verrouille, role_plateforme, created_at::text AS curseur_ts
  FROM users`;

/**
 * Comptes utilisateurs vus par la plateforme (E9-06, RF-SUP-010, RF-SUP-011) : recherche, réinitialisation forcée
 * du mot de passe, déverrouillage, désactivation. Actions tracées dans la chaîne plateforme, téléphones masqués.
 */
@Injectable()
export class UtilisateursPlateformeService {
  private readonly logger = new Logger('Plateforme');

  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly comptes: ComptesService,
    private readonly sessions: SessionsService,
    private readonly permissions: PermissionsService,
    @Inject(FOURNISSEUR_SMS) private readonly sms: FournisseurSms,
  ) {}

  async rechercher(auth: AuthRequete, f: { q?: string; limite: number; curseur?: string }) {
    const position = decoderCurseur(f.curseur);
    return this.db.tx(async (tx) => {
      const texte = f.q ? `%${f.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
      const chiffres = f.q?.replace(/\D/g, '') ?? '';
      const r = await tx.query<LigneUtilisateur>(
        `${SELECT_UTILISATEUR}
          WHERE ($1::text IS NULL OR nom ILIKE $1 OR prenoms ILIKE $1 OR (prenoms || ' ' || nom) ILIKE $1
                 OR (nom || ' ' || prenoms) ILIKE $1 OR email ILIKE $1
                 OR ($2::text <> '' AND length($2) >= 4 AND telephone LIKE '%' || $2 || '%'))
            AND ($3::timestamptz IS NULL OR (created_at, id) < ($3::timestamptz, $4::uuid))
          ORDER BY created_at DESC, id DESC LIMIT $5`,
        [texte, chiffres, position?.ts ?? null, position?.id ?? null, f.limite + 1],
      );
      const ids = r.rows.slice(0, f.limite).map((u) => u.id);
      const acces = ids.length
        ? (await tx.query<LigneAcces>(`SELECT * FROM plateforme_acces_utilisateurs($1::uuid[])`, [ids])).rows
        : [];
      return paginer(r.rows, f.limite, (u) => ({
        id: u.id,
        telephone: u.telephone,
        nom: u.nom,
        prenoms: u.prenoms,
        statut: u.statut,
        verrouille: u.verrouille,
        rolePlateforme: u.role_plateforme,
        acces: acces
          .filter((a) => a.user_id === u.id)
          .map((a) => ({
            associationId: a.association_id,
            associationNom: a.association_nom,
            role: { code: a.role_code, libelle: a.role_libelle },
            permissions: a.permissions,
          })),
      }));
    }, ctxPlateforme(auth));
  }

  /**
   * RF-SUP-011 : le mot de passe est effacé (la connexion échoue jusqu'à la réinitialisation par OTP,
   * `POST /auth/otp/demander` avec `but = reinitialisation`) et toutes les sessions sont révoquées. Un SMS informe
   * la personne (message plateforme hors modèle, comme l'OTP).
   */
  async reinitialiserMotDePasse(auth: AuthRequete, id: string, motif: string): Promise<void> {
    const u = await this.db.tx(async (tx) => {
      const u = await this.lireActif(tx, id);
      await tx.query(`UPDATE users SET mot_de_passe_hash = NULL WHERE id = $1`, [id]);
      const sessions = await this.sessions.revoquerUtilisateur(tx, id);
      await this.audit.tracer(tx, {
        associationId: null,
        action: 'utilisateur.mot_de_passe_reinitialise',
        entiteType: 'utilisateur',
        entiteId: id,
        apres: { motif, telephone: masquerTelephone(u.telephone), sessionsRevoquees: sessions },
      });
      return u;
    }, ctxPlateforme(auth));
    try {
      await this.sms.envoyer({
        to: u.telephone,
        texte:
          'AssoFlow : votre mot de passe a ete reinitialise par le support. Choisissez-en un nouveau avec "Mot de passe oublie".',
        ref: `reinitialisation:${id}`,
      });
    } catch (e) {
      this.logger.error(`SMS de réinitialisation ${id} impossible : ${(e as Error).message}`);
    }
  }

  async deverrouiller(auth: AuthRequete, id: string): Promise<void> {
    await this.db.tx(async (tx) => {
      const u = await this.lire(tx, id);
      const { etaitVerrouille } = await this.comptes.deverrouiller(tx, id);
      await this.audit.tracer(tx, {
        associationId: null,
        action: 'utilisateur.deverrouille',
        entiteType: 'utilisateur',
        entiteId: id,
        apres: { telephone: masquerTelephone(u.telephone), etaitVerrouille },
      });
    }, ctxPlateforme(auth));
  }

  /** Désactivation (RF-SUP-010) : sessions révoquées, permissions invalidées dans chaque tenant. */
  async desactiver(auth: AuthRequete, id: string, motif: string): Promise<void> {
    if (id === auth.userId) {
      throw new ErreurMetier('ETAT_INCOMPATIBLE', 'Vous ne pouvez pas désactiver votre propre compte');
    }
    const tenants = await this.db.tx(async (tx) => {
      const u = await this.lireActif(tx, id);
      await tx.query(`UPDATE users SET statut = 'desactive' WHERE id = $1`, [id]);
      const sessions = await this.sessions.revoquerUtilisateur(tx, id);
      const acces = await tx.query<LigneAcces>(`SELECT * FROM plateforme_acces_utilisateurs($1::uuid[])`, [
        [id],
      ]);
      await this.audit.tracer(tx, {
        associationId: null,
        action: 'utilisateur.desactive',
        entiteType: 'utilisateur',
        entiteId: id,
        avant: { statut: 'actif' },
        apres: {
          statut: 'desactive',
          motif,
          telephone: masquerTelephone(u.telephone),
          sessionsRevoquees: sessions,
        },
      });
      return acces.rows.map((a) => a.association_id);
    }, ctxPlateforme(auth));
    for (const aid of tenants) await this.permissions.invalider(aid, id);
  }

  private async lire(tx: Tx, id: string): Promise<{ telephone: string; statut: string }> {
    const r = await tx.query<{ telephone: string; statut: string }>(
      `SELECT telephone, statut FROM users WHERE id = $1 FOR UPDATE`,
      [id],
    );
    if (!r.rows[0]) throw new ErreurMetier('INTROUVABLE', 'Utilisateur introuvable');
    return r.rows[0];
  }

  private async lireActif(tx: Tx, id: string) {
    const u = await this.lire(tx, id);
    if (u.statut !== 'actif') throw new ErreurMetier('ETAT_INCOMPATIBLE', 'Ce compte est désactivé');
    return u;
  }
}
