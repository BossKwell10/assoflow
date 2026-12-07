import { screen, waitFor, within } from '@testing-library/react';
import { http } from 'msw';
import { describe, expect, it } from 'vitest';
import { ASSO_A, session, utilisateur } from '../../test/donnees';
import { rendreConsole } from '../../test/rendu';
import { probleme, requetesVers, serveur } from '../../test/serveur';
import { DEMANDE_ID, session_plateforme } from '../../test/serveurSprint7';

const navigation = () => screen.getByRole('navigation', { name: 'Navigation principale' });

describe('Espace plateforme — accès (docs/08 §4.2)', () => {
  it('refuse l’espace plateforme à un utilisateur d’association', async () => {
    rendreConsole('/plateforme/associations', { session: session() });
    expect(await screen.findByRole('heading', { name: 'Accès refusé' })).toBeInTheDocument();
    expect(requetesVers('GET', /\/v1\/plateforme\//)).toHaveLength(0);
  });

  it('un agent sans association arrive sur le tableau de bord plateforme (P1)', async () => {
    const { routeur } = rendreConsole('/', { session: session_plateforme() });
    expect(await screen.findByRole('heading', { name: 'Tableau de bord plateforme' })).toBeInTheDocument();
    expect(routeur.state.location.pathname).toBe('/plateforme');
    expect(await screen.findByText('5210')).toBeInTheDocument();
    expect(screen.getByText(/9\s150\s000\sFCFA/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Supervision technique' })).toHaveAttribute(
      'href',
      'https://grafana.assoflow.ci/d/sante',
    );
    for (const entree of [
      'Associations',
      'Demandes',
      'Utilisateurs',
      'Synchronisations',
      'SMS',
      'Support',
      'Audit',
    ])
      expect(within(navigation()).getByRole('link', { name: entree })).toBeInTheDocument();
    expect(within(navigation()).queryByRole('link', { name: 'Membres' })).not.toBeInTheDocument();
  });

  it('un agent ayant aussi un accès association passe d’un espace à l’autre par le menu utilisateur', async () => {
    const mixte = { ...utilisateur(), rolePlateforme: 'super_admin' as const };
    // Session ouverte sur l'association (jeton `aid`, sans `pf`).
    const { utilisateur: u } = rendreConsole('/', { session: session(mixte) });
    await u.click(await screen.findByRole('button', { name: 'Menu utilisateur' }));
    await u.click(await screen.findByRole('menuitem', { name: 'Espace plateforme' }));
    expect(await screen.findByRole('heading', { name: 'Tableau de bord plateforme' })).toBeInTheDocument();
    // Le jeton d'association est d'abord échangé contre un jeton plateforme, puis seulement les écrans P* appellent l'API.
    expect(requetesVers('POST', '/v1/auth/contexte').map((r) => r.corps)).toEqual([{ associationId: null }]);
    expect(await screen.findByText('5210')).toBeInTheDocument();

    // Retour : l'agent choisit son association (pas de choix automatique pour un agent plateforme).
    await u.click(screen.getByRole('button', { name: 'Menu utilisateur' }));
    await u.click(await screen.findByRole('menuitem', { name: 'Espace association' }));
    await u.click(await screen.findByRole('button', { name: /Mutuelle de Bécédi/ }));
    expect(await screen.findByRole('heading', { name: 'Tableau de bord' })).toBeInTheDocument();
    expect(requetesVers('POST', '/v1/auth/contexte').map((r) => r.corps)).toEqual([
      { associationId: null },
      { associationId: ASSO_A },
    ]);
  });

  it('un agent connecté sans association active choisit entre son association et l’espace plateforme', async () => {
    const mixte = { ...utilisateur(), rolePlateforme: 'support' as const };
    const { utilisateur: u, routeur } = rendreConsole('/', { session: session(mixte, null) });
    expect(await screen.findByRole('button', { name: /Mutuelle de Bécédi/ })).toBeInTheDocument();
    expect(routeur.state.location.pathname).toBe('/choix-association');
    expect(requetesVers('POST', '/v1/auth/contexte')).toHaveLength(0);
    await u.click(screen.getByRole('link', { name: 'Espace plateforme' }));
    expect(await screen.findByRole('heading', { name: 'Tableau de bord plateforme' })).toBeInTheDocument();
    expect(requetesVers('POST', '/v1/auth/contexte').map((r) => r.corps)).toEqual([{ associationId: null }]);
  });

  it('un échec de bascule vers l’espace plateforme s’affiche et peut être retenté', async () => {
    const mixte = { ...utilisateur(), rolePlateforme: 'super_admin' as const };
    let echecs = 1;
    serveur.use(
      http.post('*/v1/auth/contexte', () => (echecs-- > 0 ? probleme(500, 'ERREUR_INTERNE') : undefined)),
    );
    const { utilisateur: u } = rendreConsole('/plateforme', { session: session(mixte) });
    expect(await screen.findByRole('alert')).toHaveTextContent('Impossible d’ouvrir l’espace plateforme');
    expect(requetesVers('GET', /\/v1\/plateforme\//)).toHaveLength(0);
    await u.click(screen.getByRole('button', { name: 'Réessayer' }));
    expect(await screen.findByRole('heading', { name: 'Tableau de bord plateforme' })).toBeInTheDocument();
  });

  it('le rôle support ne voit que ses entrées et n’ouvre pas la gestion des associations', async () => {
    rendreConsole('/plateforme/associations', { session: session_plateforme('support') });
    expect(await screen.findByRole('heading', { name: 'Accès refusé' })).toBeInTheDocument();
    expect(within(navigation()).getByRole('link', { name: 'Support' })).toBeInTheDocument();
    expect(within(navigation()).getByRole('link', { name: 'SMS' })).toBeInTheDocument();
    expect(within(navigation()).queryByRole('link', { name: 'Associations' })).not.toBeInTheDocument();
    expect(within(navigation()).queryByRole('link', { name: 'Paramètres' })).not.toBeInTheDocument();
    expect(requetesVers('GET', '/v1/plateforme/associations')).toHaveLength(0);
  });
});

describe('P2 à P5 — Associations et demandes', () => {
  it('P2 : liste et filtre les associations', async () => {
    const { utilisateur: u } = rendreConsole('/plateforme/associations', { session: session_plateforme() });
    const tableau = await screen.findByRole('table', { name: 'Associations' });
    const bonoua = within(tableau).getByRole('row', { name: /Mutuelle de Bonoua/ });
    expect(bonoua).toHaveTextContent('Suspendue');
    expect(bonoua).toHaveTextContent('Premium');
    expect(within(tableau).getByRole('row', { name: /Bécédi/ })).toHaveTextContent('320 / 500');
    await u.selectOptions(screen.getByLabelText('Statut'), 'Suspendue');
    await waitFor(() =>
      expect(screen.queryByRole('link', { name: 'Mutuelle de Bécédi' })).not.toBeInTheDocument(),
    );
    expect(screen.getByRole('link', { name: 'Mutuelle de Bonoua' })).toHaveAttribute(
      'href',
      expect.stringMatching(/\/plateforme\/associations\/.+b$/),
    );
  });

  it('P3 : suspend avec motif, change le plan, nomme un administrateur, montre l’historique', async () => {
    const { utilisateur: u } = rendreConsole(`/plateforme/associations/${ASSO_A}`, {
      session: session_plateforme(),
    });
    expect(await screen.findByRole('heading', { name: 'Mutuelle de Bécédi' })).toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: 'Suspendre' }));
    const boite = await screen.findByRole('dialog', { name: 'Suspendre l’association' });
    await u.click(within(boite).getByRole('button', { name: 'Suspendre' }));
    expect(requetesVers('POST', /suspendre$/)).toHaveLength(0);
    await u.type(within(boite).getByLabelText(/^Motif/), 'Impayé de l’abonnement');
    await u.click(within(boite).getByRole('button', { name: 'Suspendre' }));
    await waitFor(() =>
      expect(requetesVers('POST', `/v1/plateforme/associations/${ASSO_A}/suspendre`)).toHaveLength(1),
    );
    expect(requetesVers('POST', `/v1/plateforme/associations/${ASSO_A}/suspendre`)[0]!.corps).toEqual({
      motif: 'Impayé de l’abonnement',
    });
    expect(await screen.findByRole('button', { name: 'Réactiver' })).toBeInTheDocument();

    const plan = screen.getByRole('region', { name: 'Plan et quota SMS' });
    await u.selectOptions(within(plan).getByLabelText('Plan'), 'Premium');
    await u.clear(within(plan).getByLabelText('Quota SMS mensuel'));
    await u.type(within(plan).getByLabelText('Quota SMS mensuel'), '2000');
    await u.click(within(plan).getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() =>
      expect(requetesVers('PATCH', `/v1/plateforme/associations/${ASSO_A}`)).toHaveLength(1),
    );
    expect(requetesVers('PATCH', `/v1/plateforme/associations/${ASSO_A}`)[0]!.corps).toEqual({
      plan: 'premium',
      quotaSmsMensuel: 2000,
    });

    const admins = screen.getByRole('region', { name: 'Administrateurs' });
    expect(await within(admins).findByRole('row', { name: /Awa Koné/ })).toHaveTextContent('Président');
    await u.type(within(admins).getByLabelText('Téléphone'), '0707080910');
    await u.type(within(admins).getByLabelText('Nom'), 'Yao');
    await u.type(within(admins).getByLabelText('Prénoms'), 'Koffi');
    await u.click(within(admins).getByRole('button', { name: 'Nommer' }));
    await waitFor(() =>
      expect(requetesVers('POST', `/v1/plateforme/associations/${ASSO_A}/administrateurs`)).toHaveLength(1),
    );
    expect(
      requetesVers('POST', `/v1/plateforme/associations/${ASSO_A}/administrateurs`)[0]!.corps,
    ).toMatchObject({
      telephone: '+2250707080910',
      nom: 'Yao',
      prenoms: 'Koffi',
    });

    const historique = screen.getByRole('region', { name: 'Historique des actions' });
    expect(await within(historique).findByText('depense.payer')).toBeInTheDocument();
  });

  it('P4 : crée une association et son président (Idempotency-Key)', async () => {
    const { utilisateur: u } = rendreConsole('/plateforme/associations/nouvelle', {
      session: session_plateforme(),
    });
    await u.click(await screen.findByRole('button', { name: 'Créer l’association' }));
    expect(screen.getAllByText('Champ obligatoire.').length).toBeGreaterThanOrEqual(3);
    expect(requetesVers('POST', '/v1/plateforme/associations')).toHaveLength(0);

    await u.type(screen.getByLabelText(/^Nom$|^Nom \*/), 'Mutuelle de Gomon');
    await u.type(screen.getByLabelText(/^Village/), 'Gomon');
    await u.type(screen.getByLabelText(/^Région/), 'Agnéby-Tiassa');
    await u.type(screen.getByLabelText(/^Téléphone du président/), '0707070707');
    await u.type(screen.getByLabelText(/^Nom du président/), 'Brou');
    await u.type(screen.getByLabelText(/^Prénoms du président/), 'Ahou');
    await u.click(screen.getByRole('button', { name: 'Créer l’association' }));

    await waitFor(() => expect(requetesVers('POST', '/v1/plateforme/associations')).toHaveLength(1));
    const requete = requetesVers('POST', '/v1/plateforme/associations')[0]!;
    expect(requete.entetes.get('Idempotency-Key')).toBeTruthy();
    expect(requete.corps).toEqual({
      association: {
        nom: 'Mutuelle de Gomon',
        sigle: null,
        type: 'association',
        village: 'Gomon',
        sousPrefecture: null,
        region: 'Agnéby-Tiassa',
        telephone: null,
        email: null,
      },
      president: { telephone: '+2250707070707', nom: 'Brou', prenoms: 'Ahou' },
    });
    expect(
      await screen.findByText(/Invitation envoyée au président \(\+225 07 07 07 07 07\)/),
    ).toBeInTheDocument();
  });

  it('P5 : valide une demande après vérification d’identité, rejette avec motif', async () => {
    const { utilisateur: u } = rendreConsole('/plateforme/demandes', { session: session_plateforme() });
    const ligne = await screen.findByRole('row', { name: /ressortissants de Gomon/ });
    expect(ligne).toHaveTextContent('recepisse.pdf');
    expect(ligne).toHaveTextContent('REC-2027-118');

    await u.click(within(ligne).getByRole('button', { name: /^Valider la demande/ }));
    const boite = await screen.findByRole('dialog', { name: 'Valider la demande' });
    await u.click(within(boite).getByRole('button', { name: 'Valider' }));
    expect(
      await within(boite).findByText('Cochez la vérification d’identité avant de valider.'),
    ).toBeInTheDocument();
    expect(requetesVers('POST', /valider$/)).toHaveLength(0);
    await u.click(within(boite).getByRole('checkbox', { name: /vérifié l’identité/ }));
    await u.click(within(boite).getByRole('button', { name: 'Valider' }));
    await waitFor(() =>
      expect(requetesVers('POST', `/v1/plateforme/demandes/${DEMANDE_ID}/valider`)).toHaveLength(1),
    );
    await waitFor(() =>
      expect(screen.queryByRole('row', { name: /ressortissants de Gomon/ })).not.toBeInTheDocument(),
    );
  });

  it('P5 : rejet avec motif obligatoire', async () => {
    const { utilisateur: u } = rendreConsole('/plateforme/demandes', { session: session_plateforme() });
    await u.click(await screen.findByRole('button', { name: /^Rejeter la demande/ }));
    const boite = await screen.findByRole('dialog', { name: 'Rejeter la demande' });
    await u.type(within(boite).getByLabelText(/^Motif/), 'Récépissé illisible');
    await u.click(within(boite).getByRole('button', { name: 'Rejeter' }));
    await waitFor(() =>
      expect(requetesVers('POST', `/v1/plateforme/demandes/${DEMANDE_ID}/rejeter`)).toHaveLength(1),
    );
    expect(requetesVers('POST', `/v1/plateforme/demandes/${DEMANDE_ID}/rejeter`)[0]!.corps).toEqual({
      motif: 'Récépissé illisible',
    });
  });
});
