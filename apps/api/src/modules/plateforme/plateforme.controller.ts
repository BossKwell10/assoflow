import { Body, Controller, Get, Headers, HttpCode, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { accesInvitationSchema, modelePersonnaliseSchema, motifSchema } from '@assoflow/contracts';
import type { AuthRequete } from '../../common/auth/auth-requete.js';
import { Auth, Permission, Public } from '../../common/auth/decorateurs.js';
import { lireBooleen, lireLimite } from '../../common/pagination.js';
import { valider } from '../../common/validation.js';
import { AssociationsPlateformeService } from './associations-plateforme.service.js';
import { AuditPlateformeService } from './audit-plateforme.service.js';
import { idPipe } from './commun.js';
import { DemandesService } from './demandes.service.js';
import { ParametresPlateformeService } from './parametres-plateforme.service.js';
import {
  creationAssociationSchema,
  demandeAssociationSchema,
  filtresAppareilsSchema,
  filtresAssociationsSchema,
  filtresDemandesSchema,
  filtresUtilisateursSchema,
  majPlateformeAssociationSchema,
  paginationSchema,
  parametreSchema,
} from './schemas.js';
import { StatistiquesPlateformeService } from './statistiques.service.js';
import { UtilisateursPlateformeService } from './utilisateurs-plateforme.service.js';

/** Associations (P2 à P4) : E9-01, E9-02, E9-04 (historique). */
@Controller('plateforme/associations')
export class AssociationsPlateformeController {
  constructor(
    private readonly associations: AssociationsPlateformeService,
    private readonly audit: AuditPlateformeService,
  ) {}

  @Get()
  @Permission('pf.associations.gerer')
  lister(@Auth() auth: AuthRequete, @Query() query: unknown) {
    const f = valider(filtresAssociationsSchema, query);
    return this.associations.lister(auth, { ...f, limite: lireLimite(f.limite) });
  }

  @Post()
  @Permission('pf.associations.gerer')
  creer(
    @Auth() auth: AuthRequete,
    @Body() corps: unknown,
    @Headers('idempotency-key') cle: string | undefined,
  ) {
    return this.associations.creer(auth, valider(creationAssociationSchema, corps), cle);
  }

  @Get(':id')
  @Permission('pf.associations.gerer')
  lire(@Auth() auth: AuthRequete, @Param('id', idPipe) id: string) {
    return this.associations.lire(auth, id);
  }

  @Patch(':id')
  @Permission('pf.associations.gerer')
  modifier(@Auth() auth: AuthRequete, @Param('id', idPipe) id: string, @Body() corps: unknown) {
    return this.associations.modifier(auth, id, valider(majPlateformeAssociationSchema, corps));
  }

  @Post(':id/suspendre')
  @HttpCode(200)
  @Permission('pf.associations.gerer')
  suspendre(@Auth() auth: AuthRequete, @Param('id', idPipe) id: string, @Body() corps: unknown) {
    return this.associations.changerStatut(auth, id, 'suspendre', valider(motifSchema, corps).motif);
  }

  @Post(':id/reactiver')
  @HttpCode(200)
  @Permission('pf.associations.gerer')
  reactiver(@Auth() auth: AuthRequete, @Param('id', idPipe) id: string, @Body() corps: unknown) {
    return this.associations.changerStatut(auth, id, 'reactiver', valider(motifSchema, corps).motif);
  }

  @Post(':id/archiver')
  @HttpCode(200)
  @Permission('pf.associations.gerer')
  archiver(@Auth() auth: AuthRequete, @Param('id', idPipe) id: string, @Body() corps: unknown) {
    return this.associations.changerStatut(auth, id, 'archiver', valider(motifSchema, corps).motif);
  }

  @Get(':id/historique')
  @Permission('pf.audit.lire')
  historique(@Auth() auth: AuthRequete, @Param('id', idPipe) id: string, @Query() query: unknown) {
    const f = valider(paginationSchema, query);
    return this.audit.lister(auth, id, lireLimite(f.limite), f.curseur);
  }

  @Get(':id/administrateurs')
  @Permission('pf.utilisateurs.gerer')
  administrateurs(@Auth() auth: AuthRequete, @Param('id', idPipe) id: string) {
    return this.associations.administrateurs(auth, id);
  }

  @Post(':id/administrateurs')
  @Permission('pf.utilisateurs.gerer')
  nommer(
    @Auth() auth: AuthRequete,
    @Param('id', idPipe) id: string,
    @Body() corps: unknown,
    @Headers('idempotency-key') cle: string | undefined,
  ) {
    return this.associations.nommerAdministrateur(auth, id, valider(accesInvitationSchema, corps), cle);
  }
}

/** Formulaire public de demande de création (RF-SUP-013). */
@Controller('public/demandes-association')
export class DemandesPubliquesController {
  constructor(private readonly demandes: DemandesService) {}

  @Post()
  @Public()
  deposer(@Body() corps: unknown) {
    return this.demandes.deposer(valider(demandeAssociationSchema, corps));
  }
}

/** Demandes de création (P5) : E9-05. */
@Controller('plateforme/demandes')
export class DemandesPlateformeController {
  constructor(private readonly demandes: DemandesService) {}

  @Get()
  @Permission('pf.demandes.traiter')
  lister(@Auth() auth: AuthRequete, @Query() query: unknown) {
    const f = valider(filtresDemandesSchema, query);
    return this.demandes.lister(auth, { ...f, limite: lireLimite(f.limite) });
  }

  @Post(':id/valider')
  @Permission('pf.demandes.traiter')
  valider(@Auth() auth: AuthRequete, @Param('id', idPipe) id: string) {
    return this.demandes.valider(auth, id);
  }

  @Post(':id/rejeter')
  @HttpCode(200)
  @Permission('pf.demandes.traiter')
  rejeter(@Auth() auth: AuthRequete, @Param('id', idPipe) id: string, @Body() corps: unknown) {
    return this.demandes.rejeter(auth, id, valider(motifSchema, corps).motif);
  }
}

/** Utilisateurs (P6) : E9-06. */
@Controller('plateforme/utilisateurs')
export class UtilisateursPlateformeController {
  constructor(private readonly utilisateurs: UtilisateursPlateformeService) {}

  @Get()
  @Permission('pf.utilisateurs.gerer')
  rechercher(@Auth() auth: AuthRequete, @Query() query: unknown) {
    const f = valider(filtresUtilisateursSchema, query);
    return this.utilisateurs.rechercher(auth, { ...f, limite: lireLimite(f.limite) });
  }

  @Post(':id/reinitialiser-mot-de-passe')
  @HttpCode(204)
  @Permission('pf.utilisateurs.gerer')
  async reinitialiser(@Auth() auth: AuthRequete, @Param('id', idPipe) id: string, @Body() corps: unknown) {
    await this.utilisateurs.reinitialiserMotDePasse(auth, id, valider(motifSchema, corps).motif);
  }

  @Post(':id/deverrouiller')
  @HttpCode(204)
  @Permission('pf.utilisateurs.gerer')
  async deverrouiller(@Auth() auth: AuthRequete, @Param('id', idPipe) id: string) {
    await this.utilisateurs.deverrouiller(auth, id);
  }

  @Post(':id/desactiver')
  @HttpCode(204)
  @Permission('pf.utilisateurs.gerer')
  async desactiver(@Auth() auth: AuthRequete, @Param('id', idPipe) id: string, @Body() corps: unknown) {
    await this.utilisateurs.desactiver(auth, id, valider(motifSchema, corps).motif);
  }
}

/** Indicateurs, paramètres, modèles globaux et audit plateforme (P1, P7, P8, P11 à P13) : E9-03, E9-04, E9-07. */
@Controller('plateforme')
export class PlateformeController {
  constructor(
    private readonly statistiques: StatistiquesPlateformeService,
    private readonly parametres: ParametresPlateformeService,
    private readonly audit: AuditPlateformeService,
  ) {}

  @Get('statistiques')
  @Permission('pf.statistiques.lire')
  lireStatistiques(@Auth() auth: AuthRequete) {
    return this.statistiques.statistiques(auth);
  }

  @Get('sms')
  @Permission('pf.statistiques.lire')
  sms(@Auth() auth: AuthRequete) {
    return this.statistiques.sms(auth);
  }

  @Get('appareils')
  @Permission('pf.statistiques.lire')
  appareils(@Auth() auth: AuthRequete, @Query() query: unknown) {
    const f = valider(filtresAppareilsSchema, query);
    return this.statistiques.appareils(auth, {
      associationId: f.associationId,
      avecRejets: lireBooleen(f.avecRejets, 'avecRejets'),
      inactifsDepuisJours: f.inactifsDepuisJours,
      limite: lireLimite(f.limite),
      curseur: f.curseur,
    });
  }

  @Get('parametres')
  @Permission('pf.parametres.gerer')
  listerParametres(@Auth() auth: AuthRequete) {
    return this.parametres.lister(auth);
  }

  @Put('parametres/:cle')
  @Permission('pf.parametres.gerer')
  modifierParametre(@Auth() auth: AuthRequete, @Param('cle') cle: string, @Body() corps: unknown) {
    return this.parametres.modifier(auth, cle, valider(parametreSchema, corps).valeur);
  }

  @Get('modeles-notification')
  @Permission('pf.parametres.gerer')
  listerModeles(@Auth() auth: AuthRequete) {
    return this.parametres.listerModeles(auth);
  }

  @Put('modeles-notification/:code/:canal')
  @Permission('pf.parametres.gerer')
  modifierModele(
    @Auth() auth: AuthRequete,
    @Param('code') code: string,
    @Param('canal') canal: string,
    @Body() corps: unknown,
  ) {
    const m = valider(modelePersonnaliseSchema, corps);
    return this.parametres.modifierModele(auth, code, canal, m.contenu, m.langue);
  }

  @Get('audit')
  @Permission('pf.audit.lire')
  lireAudit(@Auth() auth: AuthRequete, @Query() query: unknown) {
    const f = valider(paginationSchema, query);
    return this.audit.lister(auth, null, lireLimite(f.limite), f.curseur);
  }
}
