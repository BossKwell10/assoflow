import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { session, session_commissaire, session_secretaire, utilisateur } from '../../test/donnees';
import { rendreConsole } from '../../test/rendu';
import { requetesVers } from '../../test/serveur';

describe('A26 — Journal d’audit (RF-ADM-040 à 044)', () => {
  it('liste les opérations, filtre par action et montre le détail avant / après', async () => {
    const { utilisateur: u, routeur } = rendreConsole('/audit', { session: session_commissaire() });
    const tableau = await screen.findByRole('table', { name: 'Journal d’audit' });
    expect(within(tableau).getAllByRole('row')).toHaveLength(3);
    expect(within(tableau).getByRole('row', { name: /depense\.payer/ })).toHaveTextContent('Koffi Yao');

    await u.type(screen.getByLabelText('Action'), 'depense.payer');
    await waitFor(() => expect(screen.queryByText('membre.modifier')).not.toBeInTheDocument());
    expect(routeur.state.location.search).toMatchObject({ action: 'depense.payer' });

    await u.click(screen.getByRole('button', { name: /Détail de depense\.payer/ }));
    const boite = await screen.findByRole('dialog', { name: 'Détail de l’opération' });
    const diff = within(boite).getByRole('table', { name: 'Avant / après' });
    const statut = within(diff).getByRole('row', { name: /statut/ });
    expect(statut).toHaveTextContent('validee');
    expect(statut).toHaveTextContent('payee');
    expect(within(statut).getByText('modifié')).toBeInTheDocument();
    expect(
      within(within(diff).getByRole('row', { name: /montant/ })).queryByText('modifié'),
    ).not.toBeInTheDocument();
    expect(within(boite).getByText(/abc123/)).toBeInTheDocument();
  });

  it('exporte le journal de la période filtrée (audit.exporter)', async () => {
    const { utilisateur: u } = rendreConsole('/audit?du=2027-03-01', { session: session_commissaire() });
    await screen.findByRole('table', { name: 'Journal d’audit' });
    await u.click(screen.getByRole('button', { name: 'Exporter le journal' }));
    await waitFor(() => expect(requetesVers('POST', '/v1/rapports')).toHaveLength(1));
    expect(requetesVers('POST', '/v1/rapports')[0]!.corps).toEqual({
      type: 'export_audit',
      format: 'xlsx',
      parametres: { debut: '2027-03-01' },
    });
    expect(await screen.findByRole('link', { name: 'Télécharger export_audit.xlsx' })).toBeInTheDocument();
  });

  it('sans audit.exporter, pas d’export ; sans audit.lire, accès refusé', async () => {
    const lecteur = utilisateur({
      role: { code: 'lecteur', libelle: 'Lecteur' },
      permissions: ['audit.lire'],
    });
    rendreConsole('/audit', { session: session(lecteur) });
    await screen.findByRole('table', { name: 'Journal d’audit' });
    expect(screen.queryByRole('button', { name: 'Exporter le journal' })).not.toBeInTheDocument();
  });

  it('refuse l’écran au secrétaire (pas de audit.lire)', async () => {
    rendreConsole('/audit', { session: session_secretaire() });
    expect(await screen.findByRole('heading', { name: 'Accès refusé' })).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'Navigation principale' });
    expect(within(nav).queryByRole('link', { name: 'Audit' })).not.toBeInTheDocument();
    expect(within(nav).getByRole('link', { name: 'Aide' })).toBeInTheDocument();
    expect(requetesVers('GET', '/v1/audit')).toHaveLength(0);
  });
});
