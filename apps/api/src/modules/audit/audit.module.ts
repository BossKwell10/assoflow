import { Controller, Get, Module, Query } from '@nestjs/common';
import { Permission } from '../../common/auth/decorateurs.js';
import { lireLimite } from '../../common/pagination.js';
import { valider } from '../../common/validation.js';
import { AuditLectureService, filtresAuditSchema } from './audit-lecture.service.js';

/** A26 : journal d'audit du tenant (RF-ADM-040, 041, 044) ; l'écriture reste `AuditService.tracer` (InfraModule). */
@Controller('audit')
export class AuditController {
  constructor(private readonly lecture: AuditLectureService) {}

  @Get()
  @Permission('audit.lire')
  lister(@Query() q: Record<string, string | undefined>) {
    const { limite, curseur, ...filtres } = q;
    return this.lecture.lister(valider(filtresAuditSchema, filtres), lireLimite(limite), curseur);
  }
}

@Module({
  controllers: [AuditController],
  providers: [AuditLectureService],
  exports: [AuditLectureService],
})
export class AuditConsultationModule {}
