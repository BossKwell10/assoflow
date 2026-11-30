import { screen } from '@testing-library/react';
import { http } from 'msw';
import { describe, expect, it } from 'vitest';
import { session } from './test/donnees';
import { rendreConsole } from './test/rendu';
import { probleme, serveur } from './test/serveur';

describe('console', () => {
  it('affiche la navigation et le tableau de bord', async () => {
    rendreConsole('/', { session: session() });
    expect(await screen.findByRole('heading', { name: 'Tableau de bord' })).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Navigation principale' })).toBeInTheDocument();
    expect(await screen.findByText('Membres actifs')).toBeInTheDocument();
  });

  it('signale un tableau de bord indisponible', async () => {
    serveur.use(
      http.get('*/v1/tableau-de-bord', () => probleme(503, 'INDISPONIBLE', 'Service indisponible')),
    );
    rendreConsole('/', { session: session() });
    expect(await screen.findByText('Service indisponible')).toBeInTheDocument();
  });

  it('exige une session : sans cookie de refresh, la racine mène à la connexion', async () => {
    const { routeur } = rendreConsole('/');
    expect(await screen.findByRole('heading', { name: 'Connexion' })).toBeInTheDocument();
    expect(routeur.state.location.pathname).toBe('/connexion');
  });
});
