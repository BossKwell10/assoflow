import { Injectable } from '@nestjs/common';
import {
  calculerSms,
  CODES_MODELES,
  estCodeModele,
  MODELES_NOTIFICATION,
  variablesInconnues,
  type CodeModele,
} from '@assoflow/contracts';
import type { ZodType } from 'zod';
import type { AuthRequete } from '../../common/auth/auth-requete.js';
import { introuvable, invalide } from '../../common/base-de-donnees.js';
import { valider } from '../../common/validation.js';
import { DatabaseService } from '../../infra/database.js';
import { AuditService } from '../audit/audit.service.js';
import { ctxPlateforme } from './commun.js';
import { estCleParametre, PARAMETRES_PLATEFORME, type CleParametre } from './schemas.js';

/**
 * Paramètres globaux (E9-07, RF-SUP-040, 043, 044) et modèles de messages globaux (RF-SUP-042).
 * Paramètres : liste blanche `PARAMETRES_PLATEFORME`, valeur par défaut tant qu'aucune n'est enregistrée.
 * Modèles : canal `sms`, langue `fr` ; mêmes contrôles de variables que la personnalisation par un tenant.
 */
@Injectable()
export class ParametresPlateformeService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
  ) {}

  lister(auth: AuthRequete) {
    return this.db.tx(async (tx) => {
      const r = await tx.query<{ cle: string; valeur: unknown }>(
        `SELECT cle, valeur FROM parametres_plateforme WHERE cle = ANY($1::text[])`,
        [Object.keys(PARAMETRES_PLATEFORME)],
      );
      const enBase = new Map(r.rows.map((l) => [l.cle, l.valeur]));
      return (Object.keys(PARAMETRES_PLATEFORME) as CleParametre[]).map((cle) => ({
        cle,
        valeur: enBase.has(cle) ? enBase.get(cle) : PARAMETRES_PLATEFORME[cle].defaut,
      }));
    }, ctxPlateforme(auth));
  }

  modifier(auth: AuthRequete, cleBrute: string, valeurBrute: unknown) {
    if (!estCleParametre(cleBrute)) throw introuvable('Paramètre inconnu');
    const cle = cleBrute;
    const valeur: unknown = valider(PARAMETRES_PLATEFORME[cle].schema as ZodType, valeurBrute);
    return this.db.tx(async (tx) => {
      const avant = await tx.query<{ valeur: unknown }>(
        `SELECT valeur FROM parametres_plateforme WHERE cle = $1 FOR UPDATE`,
        [cle],
      );
      await tx.query(
        `INSERT INTO parametres_plateforme (cle, valeur, updated_by, updated_at) VALUES ($1, $2, $3, now())
         ON CONFLICT (cle) DO UPDATE SET valeur = EXCLUDED.valeur, updated_by = EXCLUDED.updated_by,
                                         updated_at = now()`,
        [cle, JSON.stringify(valeur), auth.userId],
      );
      await this.audit.tracer(tx, {
        associationId: null,
        action: 'parametre_plateforme.modifie',
        entiteType: 'parametre_plateforme',
        entiteId: cle,
        avant: { valeur: avant.rows[0]?.valeur ?? PARAMETRES_PLATEFORME[cle].defaut },
        apres: { valeur },
      });
      return { cle, valeur };
    }, ctxPlateforme(auth));
  }

  listerModeles(auth: AuthRequete) {
    return this.db.tx(async (tx) => {
      const r = await tx.query<{ code: string; contenu: string }>(
        `SELECT code, contenu FROM modeles_notification
          WHERE association_id IS NULL AND canal = 'sms' AND langue = 'fr' AND actif`,
      );
      const enBase = new Map(r.rows.map((l) => [l.code, l.contenu]));
      return CODES_MODELES.map((code) => this.dtoModele(code, enBase.get(code)));
    }, ctxPlateforme(auth));
  }

  modifierModele(auth: AuthRequete, codeBrut: string, canal: string, contenu: string, langue?: string) {
    if (!estCodeModele(codeBrut) || canal !== 'sms') throw introuvable('Modèle introuvable');
    if (langue !== undefined && langue !== 'fr') {
      throw invalide('langue', 'LANGUE_NON_DISPONIBLE', 'Seul le français est disponible au MVP');
    }
    const code = codeBrut;
    const inconnues = variablesInconnues(code, contenu);
    if (inconnues.length > 0) {
      throw invalide(
        'contenu',
        'VARIABLE_INCONNUE',
        `Variable(s) inconnue(s) pour ce modèle : ${inconnues.map((v) => `{{${v}}}`).join(', ')}`,
      );
    }
    return this.db.tx(async (tx) => {
      const avant = await tx.query<{ contenu: string }>(
        `SELECT contenu FROM modeles_notification
          WHERE association_id IS NULL AND code = $1 AND canal = 'sms' AND langue = 'fr' FOR UPDATE`,
        [code],
      );
      await tx.query(
        `INSERT INTO modeles_notification (association_id, code, canal, langue, contenu)
         VALUES (NULL, $1, 'sms', 'fr', $2)
         ON CONFLICT (association_id, code, canal, langue)
         DO UPDATE SET contenu = EXCLUDED.contenu, actif = true, updated_at = now()`,
        [code, contenu],
      );
      await this.audit.tracer(tx, {
        associationId: null,
        action: 'modele_notification.global_modifie',
        entiteType: 'modele_notification',
        entiteId: `${code}/sms`,
        avant: { contenu: avant.rows[0]?.contenu ?? MODELES_NOTIFICATION[code].contenu },
        apres: { contenu },
      });
      return this.dtoModele(code, contenu);
    }, ctxPlateforme(auth));
  }

  private dtoModele(code: CodeModele, enBase: string | undefined) {
    const def = MODELES_NOTIFICATION[code];
    const contenu = enBase ?? def.contenu;
    return {
      code,
      canal: def.canal,
      langue: 'fr',
      libelle: def.libelle,
      contenu,
      contenuGlobal: contenu,
      variables: [...def.variables],
      personnalise: enBase !== undefined,
      unites: calculerSms(contenu).unites,
    };
  }
}
