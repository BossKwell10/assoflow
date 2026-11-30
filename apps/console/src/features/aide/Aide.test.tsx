import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { session, utilisateur } from '../../test/donnees';
import { rendreConsole } from '../../test/rendu';
import { requetesVers } from '../../test/serveur';
import { TICKET_A } from '../../test/serveurSprint7';

describe('A34 — Aide et tickets de support (RF-SUP-020)', () => {
  it('suit un ticket et répond au support', async () => {
    const { utilisateur: u } = rendreConsole('/aide', { session: session() });
    expect(
      await screen.findByRole('button', { name: 'Je n’arrive plus à me connecter.' }),
    ).toBeInTheDocument();
    await u.click(await screen.findByRole('button', { name: 'Ouvrir le ticket SMS non reçus' }));
    const fil = await screen.findByRole('region', { name: 'Échanges : SMS non reçus' });
    expect(within(fil).getByText('En cours')).toBeInTheDocument();
    expect(await within(fil).findByText('Nous regardons la passerelle.')).toBeInTheDocument();

    await u.type(within(fil).getByLabelText('Votre réponse'), 'Merci, toujours rien ce matin.');
    await u.click(within(fil).getByRole('button', { name: 'Envoyer' }));
    await waitFor(() => expect(requetesVers('POST', `/v1/tickets/${TICKET_A}/messages`)).toHaveLength(1));
    expect(requetesVers('POST', `/v1/tickets/${TICKET_A}/messages`)[0]!.corps).toEqual({
      contenu: 'Merci, toujours rien ce matin.',
    });
    expect(await within(fil).findByText('Merci, toujours rien ce matin.')).toBeInTheDocument();
    expect(within(fil).queryByRole('checkbox', { name: /Note interne/ })).not.toBeInTheDocument();
  });

  it('ouvre un ticket (sujet, catégorie, message)', async () => {
    const { utilisateur: u } = rendreConsole('/aide', { session: session() });
    const formulaire = await screen.findByRole('region', { name: 'Ouvrir un ticket' });
    expect(within(formulaire).getByRole('button', { name: 'Envoyer au support' })).toBeDisabled();
    await u.type(within(formulaire).getByLabelText(/^Sujet/), 'Reçu introuvable');
    await u.selectOptions(within(formulaire).getByLabelText('Catégorie'), 'Paiement');
    await u.type(within(formulaire).getByLabelText(/^Message/), 'Le reçu REC-12 n’apparaît pas.');
    await u.click(within(formulaire).getByRole('button', { name: 'Envoyer au support' }));
    await waitFor(() => expect(requetesVers('POST', '/v1/tickets')).toHaveLength(1));
    expect(requetesVers('POST', '/v1/tickets')[0]!.corps).toEqual({
      sujet: 'Reçu introuvable',
      categorie: 'paiement',
      message: 'Le reçu REC-12 n’apparaît pas.',
    });
    const fil = await screen.findByRole('region', { name: 'Échanges : Reçu introuvable' });
    expect(await within(fil).findByText('Le reçu REC-12 n’apparaît pas.')).toBeInTheDocument();
  });

  it('est ouverte à tous les rôles', async () => {
    const membreSeul = utilisateur({
      role: { code: 'membre', libelle: 'Membre' },
      permissions: ['association.lire'],
    });
    rendreConsole('/aide', { session: session(membreSeul) });
    expect(await screen.findByRole('heading', { name: 'Aide', level: 1 })).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'Navigation principale' });
    expect(within(nav).getByRole('link', { name: 'Aide' })).toHaveAttribute('aria-current', 'page');
  });
});
