import { Module } from '@nestjs/common';
import { MembresModule } from '../membres/membres.module.js';
import { ChaineAuditService } from './chaine-audit.service.js';
import { ExportCompletService } from './export-complet.service.js';
import { PurgesService } from './purges.service.js';

/**
 * Conservation et portabilité (E10) : purges `purge.donnees` (E10-04, docs/03 §10), vérification de la chaîne
 * d'audit `audit.verifier_chaine` (docs/04 §7) et export complet d'une association (E10-05, RF-SUP-055).
 */
@Module({
  imports: [MembresModule],
  providers: [PurgesService, ChaineAuditService, ExportCompletService],
  exports: [PurgesService, ChaineAuditService],
})
export class ConservationModule {}
