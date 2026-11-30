import { formatMontant } from '@assoflow/contracts';
import { Alert, Button, Group } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  getGetDepensesAValiderQueryKey,
  getGetDepensesIdQueryKey,
  getGetDepensesQueryKey,
  postDepensesIdAnnuler,
  postDepensesIdDecision,
  postDepensesIdPayer,
} from '../../api/generated/depenses/depenses';
import type { Depense } from '../../api/generated/modeles';
import { getGetComptesQueryKey, getGetMouvementsQueryKey } from '../../api/generated/tresorerie/tresorerie';
import { t } from '../../i18n';
import { ConfirmationAction } from '../../shared/ConfirmationAction';

type Action = 'approuver' | 'rejeter' | 'payer' | 'annuler';

/**
 * Actions sur une dépense selon les droits calculés par l'API (`peutValider`, `peutPayer`, `peutAnnuler`) :
 * approbation, rejet motivé (RG-DEP-005), décaissement (RG-DEP-008, alerte RG-DEP-011), annulation (RG-DEP-009).
 * Les refus de l'API (AUTO_VALIDATION_INTERDITE, PRESIDENT_REQUIS, JUSTIFICATIF_REQUIS, SOLDE_INSUFFISANT…)
 * s'affichent dans la boîte de confirmation.
 */
export function ActionsDepense({
  depense,
  compact = false,
  onApres,
}: {
  depense: Depense;
  compact?: boolean;
  onApres?: (resultat: Depense) => void;
}) {
  const client = useQueryClient();
  const [action, setAction] = useState<Action>();
  const [alerteSolde, setAlerteSolde] = useState(false);
  const resume = t('depenses.resume', {
    numero: depense.numero ?? '',
    libelle: depense.libelle,
    montant: formatMontant(depense.montant),
  });

  const rafraichir = async (resultat: Depense) => {
    await Promise.all([
      client.invalidateQueries({ queryKey: getGetDepensesQueryKey() }),
      client.invalidateQueries({ queryKey: getGetDepensesAValiderQueryKey() }),
      client.invalidateQueries({ queryKey: getGetDepensesIdQueryKey(depense.id) }),
      client.invalidateQueries({ queryKey: getGetComptesQueryKey() }),
      client.invalidateQueries({ queryKey: getGetMouvementsQueryKey() }),
    ]);
    onApres?.(resultat);
  };

  const executer = async (motif?: string) => {
    let resultat: Depense;
    switch (action) {
      case 'approuver':
        resultat = await postDepensesIdDecision(depense.id, { decision: 'approuvee' });
        break;
      case 'rejeter':
        resultat = await postDepensesIdDecision(depense.id, { decision: 'rejetee', motif });
        break;
      case 'payer':
        resultat = await postDepensesIdPayer(depense.id, {});
        setAlerteSolde(resultat.alerteSolde === true);
        break;
      default:
        resultat = await postDepensesIdAnnuler(depense.id, { motif: motif! });
    }
    await rafraichir(resultat);
  };

  const taille = compact ? 'xs' : 'sm';
  return (
    <>
      <Group gap="xs">
        {depense.peutValider && (
          <>
            <Button
              size={taille}
              color="green"
              onClick={() => setAction('approuver')}
              aria-label={t('depenses.approuverDepense', { numero: depense.numero ?? '' })}
            >
              {t('depenses.approuver')}
            </Button>
            <Button
              size={taille}
              color="red"
              variant="light"
              onClick={() => setAction('rejeter')}
              aria-label={t('depenses.rejeterDepense', { numero: depense.numero ?? '' })}
            >
              {t('depenses.rejeter')}
            </Button>
          </>
        )}
        {!compact && depense.peutPayer && (
          <Button size={taille} onClick={() => setAction('payer')}>
            {t('depenses.payer')}
          </Button>
        )}
        {!compact && depense.peutAnnuler && (
          <Button size={taille} variant="default" onClick={() => setAction('annuler')}>
            {t('depenses.annulerDepense')}
          </Button>
        )}
      </Group>
      {alerteSolde && (
        <Alert color="orange" role="alert" mt="sm" title={t('depenses.alerteSoldeTitre')}>
          {t('depenses.alerteSolde', { compte: depense.compteLibelle ?? '' })}
        </Alert>
      )}
      <ConfirmationAction
        ouvert={action !== undefined}
        onFermer={() => setAction(undefined)}
        titre={action ? t(`depenses.titre_${action}`) : ''}
        resume={
          action === 'payer'
            ? t('depenses.resumePayer', {
                montant: formatMontant(depense.montant),
                compte: depense.compteLibelle ?? '',
                numero: depense.numero ?? '',
              })
            : resume
        }
        libelleConfirmer={action ? t(`depenses.confirmer_${action}`) : ''}
        motifRequis={action === 'rejeter' || action === 'annuler'}
        danger={action === 'rejeter' || action === 'annuler'}
        onConfirmer={executer}
      />
    </>
  );
}
