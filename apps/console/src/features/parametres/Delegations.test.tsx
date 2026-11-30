import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { session, session_commissaire } from '../../test/donnees';
import { rendreConsole } from '../../test/rendu';
import { requetesVers } from '../../test/serveur';

describe('A31 — Délégations (RF-ADM-032)', () => {
  it('liste les délégations avec période, statut et permission lisible', async () => {
    rendreConsole('/parametres/delegations', { session: session() });
    const tableau = await screen.findByRole('table', { name: 'Délégations' });
    const active = within(tableau).getAllByRole('row', { name: /Mariam Traoré/ })[0]!;
    expect(within(active).getByText('Active')).toBeInTheDocument();
    expect(within(active).getByText('Voyage')).toBeInTheDocument();
    expect(within(tableau).getByText('Expirée')).toBeInTheDocument();
  });

  it('crée une délégation de validation puis l’annule', async () => {
    const { utilisateur: u } = rendreConsole('/parametres/delegations', { session: session() });
    await u.click(await screen.findByRole('button', { name: 'Nouvelle délégation' }));
    const boite = await screen.findByRole('dialog', { name: 'Nouvelle délégation' });
    await u.type(within(boite).getByLabelText(/^Motif/), 'Absence du président');
    await u.click(within(boite).getByRole('button', { name: 'Déléguer' }));
    await waitFor(() => expect(requetesVers('POST', '/v1/delegations')).toHaveLength(1));
    const corps = requetesVers('POST', '/v1/delegations')[0]!.corps as Record<string, unknown>;
    expect(corps).toMatchObject({ permission: 'depense.valider', motif: 'Absence du président' });
    expect(typeof corps.delegataireId).toBe('string');

    await u.click(await screen.findByRole('button', { name: 'Annuler la délégation de Koffi Yao' }));
    const confirmation = await screen.findByRole('dialog', { name: 'Annuler la délégation' });
    await u.click(within(confirmation).getByRole('button', { name: 'Confirmer l’annulation' }));
    await waitFor(() => expect(requetesVers('POST', /\/delegations\/.+\/annuler/)).toHaveLength(1));
  });

  it('sans delegation.gerer : lecture seule', async () => {
    rendreConsole('/parametres/delegations', { session: session_commissaire() });
    await screen.findByRole('table', { name: 'Délégations' });
    expect(screen.queryByRole('button', { name: 'Nouvelle délégation' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Annuler la délégation/ })).not.toBeInTheDocument();
  });
});
