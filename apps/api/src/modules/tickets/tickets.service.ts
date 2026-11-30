import { Injectable } from '@nestjs/common';
import type { AuthRequete } from '../../common/auth/auth-requete.js';
import type { ContexteRequete } from '../../common/contexte.js';
import { referenceInvalide } from '../../common/base-de-donnees.js';
import { ErreurMetier } from '../../common/erreur-metier.js';
import { decoderCurseur, encoderCurseur } from '../../common/pagination.js';
import { DatabaseService, type Tx } from '../../infra/database.js';
import { AuditService } from '../audit/audit.service.js';

interface LigneTicket {
  id: string;
  association_id: string | null;
  association_nom: string | null;
  sujet: string;
  categorie: string;
  priorite: string;
  statut: string;
  assigne_a: string | null;
  created_at: Date;
  updated_at: Date;
  curseur_ts: string;
}

interface LigneMessage {
  id: string;
  auteur_id: string;
  auteur_nom: string;
  contenu: string;
  interne: boolean;
  created_at: Date;
}

const SELECT_TICKET = `SELECT t.id, t.association_id, a.nom AS association_nom, t.sujet, t.categorie, t.priorite,
       t.statut, t.assigne_a, t.created_at, t.updated_at, t.created_at::text AS curseur_ts
  FROM tickets_support t LEFT JOIN associations a ON a.id = t.association_id`;

/** Statuts après une réponse : un message du client relance le ticket, une réponse publique du support le prend. */
const APRES_MESSAGE_CLIENT: Record<string, string> = { en_attente_client: 'en_cours', resolu: 'ouvert' };
const APRES_REPONSE_SUPPORT: Record<string, string> = { ouvert: 'en_cours' };

export interface FiltresTickets {
  statut?: string;
  priorite?: string;
  associationId?: string;
  limite: number;
  curseur?: string;
}

/**
 * Tickets de support (E9-08, RF-SUP-020, RF-SUP-021). Côté tenant : la RLS (migration 0010) limite aux tickets de
 * l'association et masque les notes internes. Côté plateforme (`pf.support.acceder`) : tous les tickets.
 * Le contenu des messages n'est pas recopié dans l'audit (données personnelles possibles) : seule sa longueur.
 */
@Injectable()
export class TicketsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
  ) {}

  lister(contexte: ContexteRequete | undefined, f: FiltresTickets) {
    const position = decoderCurseur(f.curseur);
    return this.db.tx(async (tx) => {
      const r = await tx.query<LigneTicket>(
        `${SELECT_TICKET}
          WHERE ($1::text IS NULL OR t.statut = $1)
            AND ($2::text IS NULL OR t.priorite = $2)
            AND ($3::uuid IS NULL OR t.association_id = $3)
            AND ($4::timestamptz IS NULL OR (t.created_at, t.id) < ($4::timestamptz, $5::uuid))
          ORDER BY t.created_at DESC, t.id DESC LIMIT $6`,
        [
          f.statut ?? null,
          f.priorite ?? null,
          f.associationId ?? null,
          position?.ts ?? null,
          position?.id ?? null,
          f.limite + 1,
        ],
      );
      const lignes = r.rows.slice(0, f.limite);
      const derniere = r.rows.length > f.limite ? lignes[lignes.length - 1]! : null;
      return {
        donnees: lignes.map((l) => this.versDto(l)),
        page: {
          curseurSuivant: derniere ? encoderCurseur({ ts: derniere.curseur_ts, id: derniere.id }) : null,
          total: null,
        },
      };
    }, contexte);
  }

  /** Ouverture par un membre du bureau : ticket et premier message dans la même transaction. */
  ouvrir(auth: AuthRequete, p: { sujet: string; categorie: string; message: string }) {
    return this.db.tx(async (tx) => {
      const r = await tx.query<{ id: string }>(
        `INSERT INTO tickets_support (association_id, auteur_id, sujet, categorie)
         VALUES ($1, $2, $3, $4) RETURNING id`,
        [auth.associationId, auth.userId, p.sujet, p.categorie],
      );
      const id = r.rows[0]!.id;
      await tx.query(`INSERT INTO messages_ticket (ticket_id, auteur_id, contenu) VALUES ($1, $2, $3)`, [
        id,
        auth.userId,
        p.message,
      ]);
      await this.audit.tracer(tx, {
        associationId: auth.associationId!,
        action: 'ticket.ouvert',
        entiteType: 'ticket',
        entiteId: id,
        apres: { sujet: p.sujet, categorie: p.categorie },
      });
      return this.versDto(await this.lireLigne(tx, id, false));
    }, auth.contexte);
  }

  messages(contexte: ContexteRequete | undefined, ticketId: string) {
    return this.db.tx(async (tx) => {
      await this.lireLigne(tx, ticketId, false);
      const r = await tx.query<LigneMessage>(
        `SELECT m.id, m.auteur_id, u.prenoms || ' ' || u.nom AS auteur_nom, m.contenu, m.interne, m.created_at
           FROM messages_ticket m JOIN users u ON u.id = m.auteur_id
          WHERE m.ticket_id = $1 ORDER BY m.created_at, m.id`,
        [ticketId],
      );
      return r.rows.map((m) => ({
        id: m.id,
        auteur: { id: m.auteur_id, nom: m.auteur_nom },
        contenu: m.contenu,
        interne: m.interne,
        createdAt: m.created_at.toISOString(),
      }));
    }, contexte);
  }

  /** Réponse du tenant (jamais interne) ; refusée sur un ticket fermé. */
  repondreClient(auth: AuthRequete, ticketId: string, contenu: string) {
    return this.ajouterMessage(auth.contexte, auth.userId, ticketId, contenu, false, 'client');
  }

  /** Réponse ou note interne du support. */
  repondreSupport(auth: AuthRequete, ticketId: string, contenu: string, interne: boolean) {
    return this.ajouterMessage(auth.contexte, auth.userId, ticketId, contenu, interne, 'support');
  }

  /** Assignation, priorité, statut (RF-SUP-021). L'assigné doit avoir un rôle plateforme. */
  modifier(
    auth: AuthRequete,
    ticketId: string,
    p: { statut?: string; priorite?: string; assigneA?: string | null },
  ) {
    return this.db.tx(async (tx) => {
      const avant = await this.lireLigne(tx, ticketId, true);
      await this.entrerTenant(tx, avant);
      if (p.assigneA) {
        const u = await tx.query(
          `SELECT 1 FROM users WHERE id = $1 AND role_plateforme IS NOT NULL AND statut = 'actif'`,
          [p.assigneA],
        );
        if ((u.rowCount ?? 0) === 0) throw referenceInvalide('assigneA', 'Agent de support introuvable');
      }
      const initial = { statut: avant.statut, priorite: avant.priorite, assigneA: avant.assigne_a };
      const apres = {
        statut: p.statut ?? avant.statut,
        priorite: p.priorite ?? avant.priorite,
        assigneA: p.assigneA === undefined ? avant.assigne_a : p.assigneA,
      };
      const changes = (Object.keys(apres) as (keyof typeof apres)[]).filter((k) => apres[k] !== initial[k]);
      if (changes.length > 0) {
        await tx.query(
          `UPDATE tickets_support SET statut = $2, priorite = $3, assigne_a = $4 WHERE id = $1`,
          [ticketId, apres.statut, apres.priorite, apres.assigneA],
        );
        const trace = {
          action: 'ticket.modifie',
          entiteType: 'ticket',
          entiteId: ticketId,
          avant: Object.fromEntries(changes.map((k) => [k, initial[k]])),
          apres: Object.fromEntries(changes.map((k) => [k, apres[k]])),
        };
        await this.audit.tracer(tx, { associationId: null, ...trace });
        if (avant.association_id)
          await this.audit.tracer(tx, { associationId: avant.association_id, ...trace });
      }
      return this.versDto(await this.lireLigne(tx, ticketId, false));
    }, auth.contexte);
  }

  // ---------------------------------------------------------------------------

  private ajouterMessage(
    contexte: ContexteRequete,
    auteurId: string,
    ticketId: string,
    contenu: string,
    interne: boolean,
    origine: 'client' | 'support',
  ) {
    const plateforme = origine === 'support';
    return this.db.tx(async (tx) => {
      const t = await this.lireLigne(tx, ticketId, true);
      if (t.statut === 'ferme') throw new ErreurMetier('ETAT_INCOMPATIBLE', 'Ce ticket est fermé');
      if (plateforme) await this.entrerTenant(tx, t);
      const r = await tx.query<{ id: string }>(
        `INSERT INTO messages_ticket (ticket_id, auteur_id, contenu, interne) VALUES ($1, $2, $3, $4) RETURNING id`,
        [ticketId, auteurId, contenu, interne],
      );
      const suivant = interne
        ? undefined
        : (plateforme ? APRES_REPONSE_SUPPORT : APRES_MESSAGE_CLIENT)[t.statut];
      await tx.query(
        `UPDATE tickets_support SET statut = coalesce($2, statut), updated_at = now() WHERE id = $1`,
        [ticketId, suivant ?? null],
      );
      const trace = {
        action: interne ? 'ticket.note_interne_ajoutee' : 'ticket.message_ajoute',
        entiteType: 'ticket',
        entiteId: ticketId,
        apres: {
          messageId: r.rows[0]!.id,
          longueur: contenu.length,
          ...(suivant ? { statut: suivant } : {}),
        },
      };
      if (plateforme) await this.audit.tracer(tx, { associationId: null, ...trace });
      // Une note interne n'apparaît pas dans la chaîne du tenant (elle lui est invisible).
      if (t.association_id && !interne) {
        await this.audit.tracer(tx, { associationId: t.association_id, ...trace });
      }
      const m = await tx.query<LigneMessage>(
        `SELECT m.id, m.auteur_id, u.prenoms || ' ' || u.nom AS auteur_nom, m.contenu, m.interne, m.created_at
           FROM messages_ticket m JOIN users u ON u.id = m.auteur_id WHERE m.id = $1`,
        [r.rows[0]!.id],
      );
      const l = m.rows[0]!;
      return {
        id: l.id,
        auteur: { id: l.auteur_id, nom: l.auteur_nom },
        contenu: l.contenu,
        interne: l.interne,
        createdAt: l.created_at.toISOString(),
      };
    }, contexte);
  }

  private async lireLigne(tx: Tx, id: string, verrouiller: boolean): Promise<LigneTicket> {
    const r = await tx.query<LigneTicket>(
      `${SELECT_TICKET} WHERE t.id = $1${verrouiller ? ' FOR UPDATE OF t' : ''}`,
      [id],
    );
    if (!r.rows[0]) throw new ErreurMetier('INTROUVABLE', 'Ticket introuvable');
    return r.rows[0];
  }

  /**
   * Écriture plateforme dans la chaîne d'audit du tenant du ticket : la politique `audit_ecriture` exige
   * `association_id = app_association_id()`, posé pour le reste de la transaction une fois le ticket lu.
   */
  private async entrerTenant(tx: Tx, t: LigneTicket): Promise<void> {
    if (t.association_id) {
      await tx.query(`SELECT set_config('app.association_id', $1, true)`, [t.association_id]);
    }
  }

  private versDto(l: LigneTicket) {
    return {
      id: l.id,
      associationId: l.association_id,
      associationNom: l.association_nom,
      sujet: l.sujet,
      categorie: l.categorie,
      priorite: l.priorite,
      statut: l.statut,
      assigneA: l.assigne_a,
      createdAt: l.created_at.toISOString(),
      updatedAt: l.updated_at.toISOString(),
    };
  }
}
