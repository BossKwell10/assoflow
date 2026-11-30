import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { session_commissaire, session_secretaire } from '../../test/donnees';
import { rendreConsole } from '../../test/rendu';
import { requetesVers } from '../../test/serveur';
import { DOC_STATUTS } from '../../test/serveurSprint7';

afterEach(() => vi.restoreAllMocks());

const pdf = () =>
  new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])], 'rapport.pdf', { type: 'application/pdf' });

describe('A23 — Documents (RF-ADM-050 à 053)', () => {
  it('liste les documents (catégorie, exercice, version, visibilité) et filtre par catégorie', async () => {
    const { utilisateur: u, routeur } = rendreConsole('/documents', { session: session_secretaire() });
    const tableau = await screen.findByRole('table', { name: 'Documents' });
    const pv = within(tableau).getByRole('row', { name: /PV AG mars/ });
    expect(pv).toHaveTextContent('Procès-verbaux');
    expect(pv).toHaveTextContent('2027');
    expect(pv).toHaveTextContent('v2');
    expect(pv).toHaveTextContent('Bureau seulement');
    expect(within(tableau).getByRole('row', { name: /Statuts 2010/ })).toHaveTextContent(
      'Partagé aux membres',
    );

    await u.selectOptions(screen.getByLabelText('Catégorie'), 'Statuts');
    await waitFor(() => expect(screen.queryByText('PV AG mars')).not.toBeInTheDocument());
    expect(routeur.state.location.search).toMatchObject({ categorie: 'statuts' });
  });

  it('dépose un document par URL présignée puis le confirme', async () => {
    const { utilisateur: u } = rendreConsole('/documents', { session: session_secretaire() });
    await u.click(await screen.findByRole('button', { name: 'Déposer un document' }));
    const boite = await screen.findByRole('dialog', { name: 'Déposer un document' });
    await u.click(within(boite).getByRole('button', { name: 'Envoyer' }));
    expect(
      await within(boite).findByText('Choisissez un fichier et saisissez un titre.'),
    ).toBeInTheDocument();

    await u.upload(boite.querySelector<HTMLInputElement>('input[type="file"]')!, pdf());
    await u.type(within(boite).getByLabelText(/^Titre/), 'Rapport moral 2026');
    await u.selectOptions(within(boite).getByLabelText('Catégorie'), 'Rapports');
    await u.click(within(boite).getByRole('checkbox', { name: /Partager aux membres/ }));
    await u.click(within(boite).getByRole('button', { name: 'Envoyer' }));

    await waitFor(() => expect(requetesVers('POST', /\/v1\/documents\/.+\/confirmer$/)).toHaveLength(1));
    const declaration = requetesVers('POST', '/v1/documents')[0]!.corps as Record<string, unknown>;
    expect(declaration).toMatchObject({
      titre: 'Rapport moral 2026',
      categorie: 'rapport',
      exerciceId: null,
      partageMembres: true,
      mime: 'application/pdf',
      tailleOctets: 5,
    });
    expect(declaration.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(requetesVers('PUT', /\/documents\//)).toHaveLength(1);
    expect(await screen.findByRole('row', { name: /Rapport moral 2026/ })).toHaveTextContent('Reçu');
  });

  it('ajoute une nouvelle version, renomme, partage et ouvre un document', async () => {
    const ouverture = vi.spyOn(window, 'open').mockReturnValue(null);
    const { utilisateur: u } = rendreConsole('/documents', { session: session_secretaire() });
    await u.click(await screen.findByRole('button', { name: 'Nouvelle version de « Statuts 2010 »' }));
    const boite = await screen.findByRole('dialog', { name: 'Nouvelle version de « Statuts 2010 »' });
    await u.upload(boite.querySelector<HTMLInputElement>('input[type="file"]')!, pdf());
    await u.click(within(boite).getByRole('button', { name: 'Envoyer' }));
    await waitFor(() =>
      expect(requetesVers('POST', `/v1/documents/${DOC_STATUTS}/versions`)).toHaveLength(1),
    );
    const corpsVersion = requetesVers('POST', `/v1/documents/${DOC_STATUTS}/versions`)[0]!.corps;
    expect(corpsVersion).toMatchObject({ titre: 'Statuts 2010', mime: 'application/pdf' });
    // DocumentVersion : catégorie, exercice et partage restent ceux du document.
    expect(corpsVersion).not.toHaveProperty('categorie');
    expect(corpsVersion).not.toHaveProperty('documentParentId');
    await waitFor(() => expect(screen.getAllByRole('row', { name: /Statuts 2010/ })).toHaveLength(2));

    const [ancienne] = screen.getAllByRole('button', { name: 'Modifier Statuts 2010' }).slice(-1);
    await u.click(ancienne!);
    const edition = await screen.findByRole('dialog', { name: 'Renommer ou partager' });
    await u.clear(within(edition).getByLabelText(/^Titre/));
    await u.type(within(edition).getByLabelText(/^Titre/), 'Statuts révisés');
    await u.click(within(edition).getByRole('checkbox', { name: 'Partager aux membres' }));
    await u.click(within(edition).getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(requetesVers('PATCH', `/v1/documents/${DOC_STATUTS}`)).toHaveLength(1));
    expect(requetesVers('PATCH', `/v1/documents/${DOC_STATUTS}`)[0]!.corps).toEqual({
      titre: 'Statuts révisés',
      partageMembres: false,
    });

    await u.click(await screen.findByRole('button', { name: 'Ouvrir Statuts révisés' }));
    await waitFor(() =>
      expect(ouverture).toHaveBeenCalledWith(
        `https://stockage.test/lecture/${DOC_STATUTS}`,
        '_blank',
        'noopener',
      ),
    );
  });

  it('sans document.gerer (commissaire), consultation seule', async () => {
    rendreConsole('/documents', { session: session_commissaire() });
    await screen.findByRole('table', { name: 'Documents' });
    expect(screen.queryByRole('button', { name: 'Déposer un document' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Nouvelle version/ })).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^Ouvrir/ }).length).toBeGreaterThan(0);
  });
});
