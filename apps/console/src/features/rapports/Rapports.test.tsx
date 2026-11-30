import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { session, session_commissaire, utilisateur } from '../../test/donnees';
import { rendreConsole } from '../../test/rendu';
import { requetesVers } from '../../test/serveur';

afterEach(() => vi.restoreAllMocks());

describe('A1 — Tableau de bord (RF-070, RF-ADM-001 à 004)', () => {
  it('affiche les indicateurs, les alertes, les soldes et l’activité récente', async () => {
    rendreConsole('/', { session: session() });
    await screen.findByRole('table', { name: 'Soldes par compte' });
    const recettes = screen.getByText('Recettes de l’exercice').closest('div')!;
    expect(within(recettes).getByText(/1\s250\s000\sFCFA/)).toBeInTheDocument();
    expect(within(recettes).getByText(/Mois en cours : 95\s000\sFCFA/)).toBeInTheDocument();
    expect(within(recettes).getByText(/Mois précédent : 210\s000\sFCFA/)).toBeInTheDocument();
    expect(within(recettes).getByText(/l’an dernier : 980\s000\sFCFA/)).toBeInTheDocument();
    const depenses = screen.getByText('Dépenses de l’exercice').closest('div')!;
    expect(within(depenses).getByText(/^430\s000\sFCFA/)).toBeInTheDocument();
    expect(within(depenses).getByText(/Mois précédent : 120\s000\sFCFA/)).toBeInTheDocument();
    expect(within(depenses).getByText(/l’an dernier : 380\s000\sFCFA/)).toBeInTheDocument();
    // Solde total fourni par l'API (soldeTotal).
    expect(screen.getByText(/^820\s000\sFCFA/)).toBeInTheDocument();
    expect(screen.getByText('118')).toBeInTheDocument();
    expect(screen.getByText('74 %')).toBeInTheDocument();
    expect(screen.getByText(/444\s000\sFCFA recouvrés sur 600\s000\sFCFA exigibles/)).toBeInTheDocument();
    expect(screen.getByText(/1 validée\(s\) à payer \(40\s000\sFCFA\)/)).toBeInTheDocument();

    const alertes = screen.getByRole('region', { name: 'Alertes' });
    expect(
      within(alertes).getByRole('link', { name: '12 membre(s) en retard de cotisation' }),
    ).toHaveAttribute('href', '/cotisations/echeances?situation=en_retard');
    // Les liens des alertes de l'API sont remplacés par les routes de la console.
    expect(
      within(alertes).getByRole('link', { name: /2 dépense\(s\) à valider \(85\s000\sFCFA\)/ }),
    ).toHaveAttribute('href', '/tresorerie/a-valider');
    expect(
      within(alertes).getByRole('link', { name: 'Quota SMS du mois consommé à 85 % (425/500)' }),
    ).toHaveAttribute('href', '/communication');
    expect(within(alertes).queryByText(/projet/)).not.toBeInTheDocument();

    const parMois = screen.getByRole('table', { name: 'Recettes et dépenses par mois' });
    expect(within(parMois).getByRole('row', { name: /2027-02.*555\s000.*240\s000/ })).toBeInTheDocument();

    const soldes = screen.getByRole('table', { name: 'Soldes par compte' });
    expect(within(soldes).getByRole('row', { name: /Orange Money.*500\s000/ })).toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'Activité récente' })).toHaveTextContent(
      'Paiement REC-2027-000120 — Jean Kouassi',
    );
    expect(screen.getByRole('link', { name: 'Saisir des paiements' })).toBeInTheDocument();
  });

  it('change d’exercice', async () => {
    const { utilisateur: u } = rendreConsole('/', { session: session() });
    await screen.findByRole('table', { name: 'Soldes par compte' });
    await u.selectOptions(screen.getByLabelText('Exercice'), '2026');
    expect(await screen.findByText('Exercice 2026')).toBeInTheDocument();
    expect(screen.getByText(/900\s000\sFCFA/)).toBeInTheDocument();
    expect(requetesVers('GET', '/v1/tableau-de-bord').length).toBeGreaterThanOrEqual(2);
  });

  it('masque les raccourcis non autorisés (commissaire aux comptes)', async () => {
    rendreConsole('/', { session: session_commissaire() });
    await screen.findByRole('table', { name: 'Soldes par compte' });
    expect(screen.queryByRole('link', { name: 'Saisir des paiements' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Nouveau membre' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Rapport mensuel' })).toBeInTheDocument();
    // Sans depense.valider, l'alerte n'est pas un lien vers la file de validation.
    expect(screen.queryByRole('link', { name: /2 dépense\(s\) à valider/ })).not.toBeInTheDocument();
    expect(screen.getByText(/2 dépense\(s\) à valider/)).toBeInTheDocument();
  });
});

describe('A24 — Rapports et exports (RF-071 à 075, RF-039)', () => {
  it('affiche le recouvrement par mois et par campagne', async () => {
    rendreConsole('/rapports', { session: session() });
    const parMois = await screen.findByRole('table', { name: 'Recouvrement par mois' });
    expect(
      within(parMois).getByRole('row', { name: /2027-02.*300\s000.*180\s000.*60 %/ }),
    ).toBeInTheDocument();
    const parCampagne = screen.getByRole('table', { name: 'Recouvrement par campagne' });
    const campagne = within(parCampagne).getByRole('row', { name: /Cotisation mensuelle 2027/ });
    expect(campagne).toHaveTextContent('75 %');
    expect(campagne).toHaveTextContent('14');
    expect(screen.getByText('Période : 01/01/2027 au 31/12/2027')).toBeInTheDocument();
  });

  it('demande un rapport financier Excel sur une période personnalisée, suit la tâche et propose le fichier', async () => {
    const { utilisateur: u } = rendreConsole('/rapports', { session: session() });
    await u.selectOptions(await screen.findByLabelText('Période'), 'Personnalisée');
    const section = screen.getByRole('region', { name: 'Rapport financier' });
    await u.click(within(section).getByRole('button', { name: 'Générer le rapport financier' }));
    expect(await within(section).findByText('Période invalide : vérifiez les dates.')).toBeInTheDocument();
    expect(requetesVers('POST', '/v1/rapports')).toHaveLength(0);

    await u.type(within(section).getByLabelText('Du'), '2027-01-01');
    await u.type(within(section).getByLabelText('Au'), '2027-03-31');
    await u.selectOptions(within(section).getByLabelText('Format'), 'Excel');
    await u.click(within(section).getByRole('button', { name: 'Générer le rapport financier' }));

    await waitFor(() => expect(requetesVers('POST', '/v1/rapports')).toHaveLength(1));
    expect(requetesVers('POST', '/v1/rapports')[0]!.corps).toEqual({
      type: 'rapport_financier',
      format: 'xlsx',
      parametres: { debut: '2027-01-01', fin: '2027-03-31' },
    });
    const lien = await within(section).findByRole('link', { name: 'Télécharger rapport_financier.xlsx' });
    expect(lien).toHaveAttribute('href', 'https://stockage.test/exports/rapport_financier.xlsx');
    expect(within(section).getByText('Terminée')).toBeInTheDocument();
  });

  it('calcule les bornes d’un trimestre', async () => {
    const { utilisateur: u } = rendreConsole('/rapports', { session: session() });
    await u.selectOptions(await screen.findByLabelText('Période'), 'Trimestre');
    const section = screen.getByRole('region', { name: 'Rapport financier' });
    await u.clear(within(section).getByLabelText('Année'));
    await u.type(within(section).getByLabelText('Année'), '2027');
    await u.selectOptions(within(section).getByLabelText('Trimestre'), 'T2');
    await u.click(within(section).getByRole('button', { name: 'Générer le rapport financier' }));
    await waitFor(() => expect(requetesVers('POST', '/v1/rapports')).toHaveLength(1));
    expect(requetesVers('POST', '/v1/rapports')[0]!.corps).toEqual({
      type: 'rapport_financier',
      format: 'pdf',
      parametres: { debut: '2027-04-01', fin: '2027-06-30' },
    });
  });

  it('demande les exports et télécharge le fichier d’une tâche récente', async () => {
    const ouverture = vi.spyOn(window, 'open').mockReturnValue(null);
    const { utilisateur: u } = rendreConsole('/rapports', { session: session() });
    const exports = await screen.findByRole('region', { name: 'Exports' });
    await u.click(within(exports).getByRole('button', { name: 'Exporter les membres' }));
    await waitFor(() => expect(requetesVers('POST', '/v1/rapports')).toHaveLength(1));
    expect(requetesVers('POST', '/v1/rapports')[0]!.corps).toEqual({
      type: 'export_membres',
      format: 'xlsx',
    });
    await u.click(within(exports).getByRole('button', { name: 'Exporter le journal d’audit' }));
    await waitFor(() => expect(requetesVers('POST', '/v1/rapports')).toHaveLength(2));
    expect(requetesVers('POST', '/v1/rapports')[1]!.corps).toEqual({ type: 'export_audit', format: 'xlsx' });

    const taches = screen.getByRole('table', { name: 'Dernières demandes' });
    await waitFor(() => expect(within(taches).getAllByRole('row').length).toBeGreaterThanOrEqual(3));
    const [premier] = within(taches).getAllByRole('button', { name: 'Télécharger : Export des membres' });
    await u.click(premier!);
    await waitFor(() => expect(ouverture).toHaveBeenCalled());
    expect(String(ouverture.mock.calls[0]![0])).toMatch(/^https:\/\/stockage\.test\/exports\//);
  });

  it('sans rapport.exporter, seules les statistiques sont visibles', async () => {
    const lecteur = utilisateur({
      role: { code: 'lecteur', libelle: 'Lecteur' },
      permissions: ['association.lire', 'rapport.lire'],
    });
    rendreConsole('/rapports', { session: session(lecteur) });
    await screen.findByRole('table', { name: 'Recouvrement par mois' });
    expect(screen.queryByRole('region', { name: 'Rapport financier' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Exporter les membres' })).not.toBeInTheDocument();
    expect(requetesVers('GET', '/v1/taches')).toHaveLength(0);
  });
});
