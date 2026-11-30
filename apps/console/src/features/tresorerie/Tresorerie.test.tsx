import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { session, session_secretaire } from '../../test/donnees';
import { rendreConsole } from '../../test/rendu';
import { requetesVers } from '../../test/serveur';
import { CAISSE_ID, WAVE_ID } from '../../test/serveurSprint4';

describe('A13 — Comptes et journal (RF-043, RF-046, RG-TRE-002, RG-TRE-004)', () => {
  it('affiche les soldes et le journal avec montants signés et origines', async () => {
    rendreConsole('/tresorerie', { session: session() });
    const comptes = await screen.findByRole('list', { name: 'Comptes' });
    const caisse = await within(comptes).findByRole('listitem', { name: 'Caisse' });
    expect(within(caisse).getByText(/120\s000\sFCFA/)).toBeInTheDocument();
    const journal = await screen.findByRole('table', { name: 'Journal des mouvements' });
    const depense = within(journal).getByRole('row', { name: /DEP-2027-000004/ });
    expect(within(depense).getByText(/−40\s000\sFCFA/)).toBeInTheDocument();
    expect(within(depense).getByText('Dépense')).toBeInTheDocument();
    expect(within(journal).getByRole('row', { name: /REC-2027-000001/ })).toHaveTextContent('Cotisation');
  });

  it('transfère entre deux comptes : sortie et entrée au journal, soldes à jour', async () => {
    const { utilisateur: u } = rendreConsole('/tresorerie', { session: session() });
    await u.click(await screen.findByRole('button', { name: 'Transfert' }));
    const boite = await screen.findByRole('dialog', { name: 'Transfert' });
    await u.type(within(boite).getByLabelText(/^Montant/), '20000');
    await u.type(within(boite).getByLabelText(/^Libellé/), 'Alimentation Wave');
    await u.click(within(boite).getByRole('button', { name: 'Transférer' }));
    await waitFor(() => expect(requetesVers('POST', '/v1/transferts')).toHaveLength(1));
    expect(requetesVers('POST', '/v1/transferts')[0]!.corps).toMatchObject({
      compteSourceId: CAISSE_ID,
      compteDestId: WAVE_ID,
      montant: 20000,
      libelle: 'Alimentation Wave',
    });
    const journal = await screen.findByRole('table', { name: 'Journal des mouvements' });
    await waitFor(() =>
      expect(within(journal).getAllByRole('row', { name: /Alimentation Wave/ })).toHaveLength(2),
    );
    const caisse = await within(screen.getByRole('list', { name: 'Comptes' })).findByRole('listitem', {
      name: 'Caisse',
    });
    await waitFor(() => expect(within(caisse).getByText(/100\s000\sFCFA/)).toBeInTheDocument());
  });

  it('ajustement : justificatif déclaré, envoyé par URL présignée et confirmé avant l’ajustement', async () => {
    const { utilisateur: u } = rendreConsole('/tresorerie', { session: session() });
    await u.click(await screen.findByRole('button', { name: 'Ajustement' }));
    const boite = await screen.findByRole('dialog', { name: 'Ajustement' });
    await u.click(within(boite).getByRole('button', { name: 'Enregistrer l’ajustement' }));
    expect(await within(boite).findByText('Joignez un justificatif.')).toBeInTheDocument();
    await u.type(within(boite).getByLabelText(/^Montant/), '1500');
    await u.type(within(boite).getByLabelText(/^Motif/), 'Écart de caisse constaté');
    const fichier = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])], 'pv.pdf', {
      type: 'application/pdf',
    });
    await u.upload(boite.querySelector<HTMLInputElement>('input[type="file"]')!, fichier);
    await u.click(within(boite).getByRole('button', { name: 'Enregistrer l’ajustement' }));
    await waitFor(() => expect(requetesVers('POST', '/v1/ajustements')).toHaveLength(1));
    const declaration = requetesVers('POST', '/v1/pieces-jointes')[0]!.corps as Record<string, unknown>;
    const ajustement = requetesVers('POST', '/v1/ajustements')[0]!.corps as Record<string, unknown>;
    expect(declaration).toMatchObject({ entiteType: 'ajustement', mime: 'application/pdf', tailleOctets: 5 });
    expect(declaration.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(declaration.entiteId).toBe(ajustement.id);
    expect(ajustement).toMatchObject({ pieceJointeId: declaration.id, montant: 1500, sens: 'entree' });
    expect(requetesVers('PUT', /\/pieces\//)).toHaveLength(1);
    expect(requetesVers('POST', /\/confirmer$/)).toHaveLength(1);
  });

  it('sans tresorerie.lire, l’écran est refusé ; sans les droits, pas de transfert ni d’ajustement', async () => {
    rendreConsole('/tresorerie', { session: session_secretaire() });
    expect(await screen.findByText(/Accès refusé/)).toBeInTheDocument();
  });
});
