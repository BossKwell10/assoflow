import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { session, session_tresorier } from '../../test/donnees';
import { rendreConsole } from '../../test/rendu';
import { requetesVers } from '../../test/serveur';
import { DEP_MIENNE, DEP_SOUMISE, DEP_VALIDEE, optionsS6 } from '../../test/serveurSprint6';

describe('A14 à A16 — Dépenses (RF-040 à 045, RG-DEP-001 à 011)', () => {
  it('A14 : liste avec statut, catégorie, demandeur et validations reçues / requises', async () => {
    rendreConsole('/tresorerie/depenses', { session: session() });
    const tableau = await screen.findByRole('table', { name: 'Dépenses' });
    const double = within(tableau).getByRole('row', { name: /DEP-2027-000003/ });
    expect(within(double).getByText('0/2')).toBeInTheDocument();
    expect(within(double).getByText('Soumise')).toBeInTheDocument();
    expect(within(tableau).getByRole('row', { name: /DEP-2027-000002/ })).toHaveTextContent('Validée');
  });

  it('A14 : création, double validation annoncée au-delà du seuil (RG-DEP-002)', async () => {
    const { utilisateur: u, routeur } = rendreConsole('/tresorerie/depenses', { session: session() });
    await u.click(await screen.findByRole('button', { name: 'Nouvelle dépense' }));
    const boite = await screen.findByRole('dialog', { name: 'Nouvelle dépense' });
    await u.type(within(boite).getByLabelText(/^Libellé/), 'Achat de tôles');
    await u.type(within(boite).getByLabelText(/^Montant/), '150000');
    expect(await within(boite).findByText(/deux validations seront nécessaires/)).toBeInTheDocument();
    await u.type(within(boite).getByLabelText(/^Bénéficiaire/), 'Quincaillerie');
    await u.click(within(boite).getByRole('button', { name: 'Soumettre' }));
    await waitFor(() => expect(requetesVers('POST', '/v1/depenses')).toHaveLength(1));
    expect(requetesVers('POST', '/v1/depenses')[0]!.corps).toMatchObject({
      libelle: 'Achat de tôles',
      montant: 150000,
      categorieId: '0190a1b2-0000-7000-8000-0000000cd001',
      beneficiaire: 'Quincaillerie',
    });
    await waitFor(() => expect(routeur.state.location.pathname).toMatch(/^\/tresorerie\/depenses\/.+/));
  });

  it('A15 : approbation par le président ; le rejet exige un motif', async () => {
    const { utilisateur: u } = rendreConsole(`/tresorerie/depenses/${DEP_SOUMISE}`, { session: session() });
    await u.click(await screen.findByRole('button', { name: 'Rejeter la dépense DEP-2027-000001' }));
    let boite = await screen.findByRole('dialog', { name: 'Rejeter la dépense' });
    await u.click(within(boite).getByRole('button', { name: 'Rejeter' }));
    expect(requetesVers('POST', /\/decision$/)).toHaveLength(0);
    await u.click(within(boite).getByRole('button', { name: 'Annuler' }));

    await u.click(screen.getByRole('button', { name: 'Approuver la dépense DEP-2027-000001' }));
    boite = await screen.findByRole('dialog', { name: 'Approuver la dépense' });
    expect(within(boite).getByText(/40\s000\sFCFA/)).toBeInTheDocument();
    await u.click(within(boite).getByRole('button', { name: 'Approuver' }));
    await waitFor(() => expect(requetesVers('POST', /\/decision$/)).toHaveLength(1));
    expect(requetesVers('POST', /\/decision$/)[0]!.corps).toEqual({ decision: 'approuvee' });
    expect(await screen.findByText('Validée')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Approuver la dépense/ })).not.toBeInTheDocument();
  });

  it('A15 : sur sa propre dépense, ni approbation ni rejet (RG-DEP-003)', async () => {
    rendreConsole(`/tresorerie/depenses/${DEP_MIENNE}`, { session: session() });
    await screen.findByRole('heading', { name: /DEP-2027-000003/ });
    expect(screen.queryByRole('button', { name: /Approuver/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Rejeter/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Annuler la dépense' })).toBeInTheDocument();
  });

  it('A15 : le trésorier paie une dépense validée ; alerte de solde bas (RG-DEP-008, RG-DEP-011)', async () => {
    optionsS6.tresorier = true;
    const { utilisateur: u } = rendreConsole(`/tresorerie/depenses/${DEP_VALIDEE}`, {
      session: session_tresorier(),
    });
    await u.click(await screen.findByRole('button', { name: 'Payer' }));
    const boite = await screen.findByRole('dialog', { name: 'Payer la dépense' });
    expect(within(boite).getByText(/100\s000\sFCFA depuis « Caisse »/)).toBeInTheDocument();
    await u.click(within(boite).getByRole('button', { name: 'Payer' }));
    await waitFor(() => expect(requetesVers('POST', /\/payer$/)).toHaveLength(1));
    expect(await screen.findByText(/passé sous le seuil d’alerte/)).toBeInTheDocument();
    expect(await screen.findByText('Payée')).toBeInTheDocument();
  });

  it('A16 : dépenses à valider, approbation rapide depuis la liste', async () => {
    const { utilisateur: u } = rendreConsole('/tresorerie/a-valider', { session: session() });
    const tableau = await screen.findByRole('table', { name: 'Dépenses à valider' });
    expect(within(tableau).getByRole('row', { name: /DEP-2027-000001/ })).toBeInTheDocument();
    expect(within(tableau).queryByRole('row', { name: /DEP-2027-000003/ })).not.toBeInTheDocument();
    await u.click(within(tableau).getByRole('button', { name: 'Approuver la dépense DEP-2027-000001' }));
    const boite = await screen.findByRole('dialog', { name: 'Approuver la dépense' });
    await u.click(within(boite).getByRole('button', { name: 'Approuver' }));
    expect(await screen.findByText('Aucune dépense en attente de votre décision.')).toBeInTheDocument();
  });
});
