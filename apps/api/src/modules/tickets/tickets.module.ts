import { Body, Controller, Get, Module, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import type { AuthRequete } from '../../common/auth/auth-requete.js';
import { Auth, Permission, PermiseTenantSuspendu } from '../../common/auth/decorateurs.js';
import { ErreurMetier } from '../../common/erreur-metier.js';
import { lireLimite } from '../../common/pagination.js';
import { valider } from '../../common/validation.js';
import { TicketsService } from './tickets.service.js';

const CATEGORIES = ['connexion', 'synchronisation', 'paiement', 'sms', 'donnees', 'autre'] as const;
const PRIORITES = ['basse', 'normale', 'haute', 'urgente'] as const;
const STATUTS = ['ouvert', 'en_cours', 'en_attente_client', 'resolu', 'ferme'] as const;

const contenu = z.string().trim().min(1, 'Message obligatoire').max(5000);

const ouvertureSchema = z.object({
  sujet: z.string().trim().min(3).max(200),
  categorie: z.enum(CATEGORIES),
  message: contenu,
});

const messageSchema = z.object({ contenu, interne: z.boolean().optional() });

const majSchema = z
  .object({
    statut: z.enum(STATUTS),
    priorite: z.enum(PRIORITES),
    assigneA: z.uuid().nullable(),
  })
  .partial();

const filtresTenant = z.object({ limite: z.string().optional(), curseur: z.string().optional() });

const filtresPlateforme = z.object({
  statut: z.enum(STATUTS).optional(),
  priorite: z.enum(PRIORITES).optional(),
  associationId: z.uuid().optional(),
  limite: z.string().optional(),
  curseur: z.string().optional(),
});

const idPipe = new ParseUUIDPipe({
  exceptionFactory: () => new ErreurMetier('INTROUVABLE', 'Ressource introuvable'),
});

/**
 * Tickets de l'association (RF-SUP-020). Ouvrir un ticket et y répondre restent possibles pour une association
 * suspendue (RG-ASS-004) : c'est le moyen de contacter le support.
 */
@Controller('tickets')
export class TicketsController {
  constructor(private readonly tickets: TicketsService) {}

  @Get()
  @Permission('association.lire')
  lister(@Auth() auth: AuthRequete, @Query() query: unknown) {
    const f = valider(filtresTenant, query);
    return this.tickets.lister(auth.contexte, { limite: lireLimite(f.limite), curseur: f.curseur });
  }

  @Post()
  @Permission('association.lire')
  @PermiseTenantSuspendu()
  ouvrir(@Auth() auth: AuthRequete, @Body() corps: unknown) {
    return this.tickets.ouvrir(auth, valider(ouvertureSchema, corps));
  }

  @Get(':id/messages')
  @Permission('association.lire')
  messages(@Auth() auth: AuthRequete, @Param('id', idPipe) id: string) {
    return this.tickets.messages(auth.contexte, id);
  }

  @Post(':id/messages')
  @Permission('association.lire')
  @PermiseTenantSuspendu()
  repondre(@Auth() auth: AuthRequete, @Param('id', idPipe) id: string, @Body() corps: unknown) {
    return this.tickets.repondreClient(auth, id, valider(messageSchema, corps).contenu);
  }
}

/** File des tickets de la plateforme (P9, RF-SUP-020, RF-SUP-021) : super-admin et support. */
@Controller('plateforme/tickets')
export class TicketsPlateformeController {
  constructor(private readonly tickets: TicketsService) {}

  @Get()
  @Permission('pf.support.acceder')
  lister(@Auth() auth: AuthRequete, @Query() query: unknown) {
    const f = valider(filtresPlateforme, query);
    return this.tickets.lister(auth.contexte, { ...f, limite: lireLimite(f.limite) });
  }

  @Patch(':id')
  @Permission('pf.support.acceder')
  modifier(@Auth() auth: AuthRequete, @Param('id', idPipe) id: string, @Body() corps: unknown) {
    return this.tickets.modifier(auth, id, valider(majSchema, corps));
  }

  @Get(':id/messages')
  @Permission('pf.support.acceder')
  messages(@Auth() auth: AuthRequete, @Param('id', idPipe) id: string) {
    return this.tickets.messages(auth.contexte, id);
  }

  @Post(':id/messages')
  @Permission('pf.support.acceder')
  repondre(@Auth() auth: AuthRequete, @Param('id', idPipe) id: string, @Body() corps: unknown) {
    const m = valider(messageSchema, corps);
    return this.tickets.repondreSupport(auth, id, m.contenu, m.interne ?? false);
  }
}

/** Support (E9-08) : tickets côté association et côté plateforme. */
@Module({
  controllers: [TicketsController, TicketsPlateformeController],
  providers: [TicketsService],
})
export class TicketsModule {}
