import { Body, Controller, Get, HttpCode, Module, Param, Patch, Post, Query } from '@nestjs/common';
import type { AuthRequete } from '../../common/auth/auth-requete.js';
import { Auth, Permission } from '../../common/auth/decorateurs.js';
import { lireLimite } from '../../common/pagination.js';
import { valider } from '../../common/validation.js';
import { idPipe } from '../utilisateurs/acces.controller.js';
import {
  documentCreationSchema,
  documentMajSchema,
  DocumentsService,
  documentVersionSchema,
  filtresDocumentsSchema,
} from './documents.service.js';

/** Documents de l'association (E8-05, A23). */
@Controller('documents')
export class DocumentsController {
  constructor(private readonly documents: DocumentsService) {}

  @Get()
  @Permission('document.lire')
  lister(@Auth() auth: AuthRequete, @Query() q: Record<string, string | undefined>) {
    const { limite, curseur, ...filtres } = q;
    return this.documents.lister(auth, valider(filtresDocumentsSchema, filtres), lireLimite(limite), curseur);
  }

  @Post()
  @Permission('document.gerer')
  declarer(@Auth() auth: AuthRequete, @Body() corps: unknown) {
    return this.documents.declarer(auth, valider(documentCreationSchema, corps));
  }

  @Post(':id/versions')
  @Permission('document.gerer')
  nouvelleVersion(@Auth() auth: AuthRequete, @Param('id', idPipe) id: string, @Body() corps: unknown) {
    return this.documents.nouvelleVersion(auth, id, valider(documentVersionSchema, corps));
  }

  @Post(':id/url-upload')
  @HttpCode(200)
  @Permission('document.gerer')
  urlUpload(@Param('id', idPipe) id: string) {
    return this.documents.urlUpload(id);
  }

  @Post(':id/confirmer')
  @HttpCode(200)
  @Permission('document.gerer')
  confirmer(@Auth() auth: AuthRequete, @Param('id', idPipe) id: string) {
    return this.documents.confirmer(auth, id);
  }

  @Patch(':id')
  @Permission('document.gerer')
  modifier(@Auth() auth: AuthRequete, @Param('id', idPipe) id: string, @Body() corps: unknown) {
    return this.documents.modifier(auth, id, valider(documentMajSchema, corps));
  }

  @Get(':id/url-telechargement')
  @Permission('document.lire')
  urlTelechargement(@Auth() auth: AuthRequete, @Param('id', idPipe) id: string) {
    return this.documents.urlTelechargement(auth, id);
  }
}

@Module({
  controllers: [DocumentsController],
  providers: [DocumentsService],
})
export class DocumentsModule {}
