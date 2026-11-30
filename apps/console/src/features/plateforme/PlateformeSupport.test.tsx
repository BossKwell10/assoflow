import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { rendreConsole } from '../../test/rendu';
import { requetesVers } from '../../test/serveur';
import {
  AGENT_PLATEFORME,
  session_plateforme,
  TICKET_A,
  UTILISATEUR_VERROUILLE,
} from '../../test/serveurSprint7';

describe('P6 — Utilisateurs (RF-SUP-010, 011)', () => {
  it('recherche, déverrouille et désactive avec motif', async () => {
    const { utilisateur: u, routeur } = rendreConsole('/plateforme/utilisateurs', {
      session: session_plateforme(),
    });
    const ligne = await screen.findByRole('row', { name: /Mariam Traoré/ });
    expect(ligne).toHaveTextContent('Mutuelle de Bécédi — Secrétaire');
    expect(ligne).toHaveTextContent('Verrouillé');
    await u.type(screen.getByLabelText(/^Rechercher/), 'Traoré');
    await waitFor(() => expect(routeur.state.location.search).toMatchObject({ q: 'Traoré' }));

    await u.click(screen.getByRole('button', { name: 'Déverrouiller Mariam Traoré' }));
    const deverrouillage = await screen.findByRole('dialog', { name: 'Déverrouiller le compte' });
    await u.click(within(deverrouillage).getByRole('button', { name: 'Déverrouiller' }));
    await waitFor(() =>
      expect(
        requetesVers('POST', `/v1/plateforme/utilisateurs/${UTILISATEUR_VERROUILLE}/deverrouiller`),
      ).toHaveLength(1),
    );
    await waitFor(() => expect(screen.queryByText('Verrouillé')).not.toBeInTheDocument());

    await u.click(screen.getByRole('button', { name: 'Désactiver Mariam Traoré' }));
    const boite = await screen.findByRole('dialog', { name: 'Désactiver le compte' });
    await u.type(within(boite).getByLabelText(/^Motif/), 'Départ du bureau');
    await u.click(within(boite).getByRole('button', { name: 'Désactiver' }));
    await waitFor(() =>
      expect(
        requetesVers('POST', `/v1/plateforme/utilisateurs/${UTILISATEUR_VERROUILLE}/desactiver`),
      ).toHaveLength(1),
    );
    expect(
      requetesVers('POST', `/v1/plateforme/utilisateurs/${UTILISATEUR_VERROUILLE}/desactiver`)[0]!.corps,
    ).toEqual({
      motif: 'Départ du bureau',
    });
    expect(await screen.findByText('Désactivé')).toBeInTheDocument();
  });
});

describe('P7, P8 — Synchronisations et SMS', () => {
  it('P7 : liste les appareils de toutes les associations et filtre les rejets', async () => {
    const { utilisateur: u, routeur } = rendreConsole('/plateforme/synchronisations', {
      session: session_plateforme('support'),
    });
    const ligne = await screen.findByRole('row', { name: /Tecno Spark 10/ });
    expect(ligne).toHaveTextContent('2 à corriger');
    expect(ligne).toHaveTextContent('05/03/2027 09:14');
    // Association de l'appareil (associationNom de GET /plateforme/appareils).
    expect(ligne).toHaveTextContent('Mutuelle de Bécédi');
    // Le support n'a pas pf.associations.gerer : pas de liste d'associations à charger.
    expect(screen.queryByLabelText('Association')).not.toBeInTheDocument();
    await u.click(screen.getByRole('checkbox', { name: 'Avec rejets non acquittés' }));
    await waitFor(() => expect(routeur.state.location.search).toMatchObject({ avecRejets: true }));
    expect(requetesVers('GET', '/v1/plateforme/associations')).toHaveLength(0);
  });

  it('P8 : consommation SMS rapportée au quota', async () => {
    rendreConsole('/plateforme/sms', { session: session_plateforme() });
    const ligne = await screen.findByRole('row', { name: /Bécédi/ });
    expect(ligne).toHaveTextContent('425 / 500 (85 %)');
    expect(ligne).toHaveTextContent('96 %');
    // Sans envoi ce mois-ci, le taux de remise est null.
    expect(screen.getByRole('row', { name: /Bonoua/ })).toHaveTextContent('—');
  });
});

describe('P9 — Tickets de support (RF-SUP-020, 021)', () => {
  it('change le statut, s’assigne le ticket, répond et ajoute une note interne', async () => {
    const { utilisateur: u } = rendreConsole('/plateforme/tickets', {
      session: session_plateforme('support'),
    });
    await u.click(await screen.findByRole('button', { name: 'Ouvrir le ticket SMS non reçus' }));
    expect(screen.getByRole('button', { name: 'Ouvrir le ticket SMS non reçus' })).toHaveTextContent(
      'Mutuelle de Bécédi',
    );
    const fil = await screen.findByRole('region', { name: 'Échanges : SMS non reçus' });
    expect(within(fil).getByText(/^Mutuelle de Bécédi ·/)).toBeInTheDocument();
    expect(
      await within(fil).findByText('Les membres ne reçoivent plus les reçus par SMS.'),
    ).toBeInTheDocument();

    await u.selectOptions(within(fil).getByLabelText('Statut'), 'Résolu');
    await waitFor(() => expect(requetesVers('PATCH', `/v1/plateforme/tickets/${TICKET_A}`)).toHaveLength(1));
    expect(requetesVers('PATCH', `/v1/plateforme/tickets/${TICKET_A}`)[0]!.corps).toEqual({
      statut: 'resolu',
    });

    await u.click(within(fil).getByRole('button', { name: 'M’assigner' }));
    await waitFor(() => expect(requetesVers('PATCH', `/v1/plateforme/tickets/${TICKET_A}`)).toHaveLength(2));
    expect(requetesVers('PATCH', `/v1/plateforme/tickets/${TICKET_A}`)[1]!.corps).toEqual({
      assigneA: AGENT_PLATEFORME,
    });
    expect(await within(fil).findByText('Assigné à moi')).toBeInTheDocument();

    await u.type(within(fil).getByLabelText('Votre réponse'), 'Passerelle Orange relancée.');
    await u.click(within(fil).getByRole('checkbox', { name: /Note interne/ }));
    await u.click(within(fil).getByRole('button', { name: 'Envoyer' }));
    await waitFor(() =>
      expect(requetesVers('POST', `/v1/plateforme/tickets/${TICKET_A}/messages`)).toHaveLength(1),
    );
    expect(requetesVers('POST', `/v1/plateforme/tickets/${TICKET_A}/messages`)[0]!.corps).toEqual({
      contenu: 'Passerelle Orange relancée.',
      interne: true,
    });
    expect(await within(fil).findByText('Passerelle Orange relancée.')).toBeInTheDocument();
    expect(within(fil).getByText('Note interne')).toBeInTheDocument();
  });
});

describe('P11 à P13 — Paramètres, modèles globaux, audit', () => {
  it('P11 : modifie un paramètre global (JSON validé localement)', async () => {
    const { utilisateur: u } = rendreConsole('/plateforme/parametres', { session: session_plateforme() });
    await u.click(await screen.findByRole('button', { name: 'Modifier app.version_minimale' }));
    const boite = await screen.findByRole('dialog', { name: 'Modifier app.version_minimale' });
    const champ = within(boite).getByLabelText(/^Valeur/);
    await u.clear(champ);
    await u.type(champ, '1.3.0');
    await u.click(within(boite).getByRole('button', { name: 'Enregistrer' }));
    expect(await within(boite).findByText('Valeur invalide : saisissez du JSON valide.')).toBeInTheDocument();
    expect(requetesVers('PUT', /\/v1\/plateforme\/parametres\//)).toHaveLength(0);
    await u.clear(champ);
    await u.type(champ, '"1.3.0"');
    await u.click(within(boite).getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() =>
      expect(requetesVers('PUT', '/v1/plateforme/parametres/app.version_minimale')).toHaveLength(1),
    );
    expect(requetesVers('PUT', '/v1/plateforme/parametres/app.version_minimale')[0]!.corps).toEqual({
      valeur: '1.3.0',
    });
  });

  it('P12 : modifie un modèle global avec l’éditeur de modèles', async () => {
    const { utilisateur: u } = rendreConsole('/plateforme/modeles', { session: session_plateforme() });
    await u.click(await screen.findByRole('button', { name: /Modifier.*Reçu de paiement/ }));
    const boite = await screen.findByRole('dialog');
    const texte = within(boite).getByLabelText(/Texte/);
    await u.clear(texte);
    await u.type(texte, 'Merci ! Reçu ');
    await u.click(within(boite).getByRole('button', { name: /numero_recu/ }));
    await u.click(within(boite).getByRole('button', { name: /Enregistrer/ }));
    await waitFor(() =>
      expect(requetesVers('PUT', '/v1/plateforme/modeles-notification/recu_paiement/sms')).toHaveLength(1),
    );
    expect(requetesVers('PUT', '/v1/plateforme/modeles-notification/recu_paiement/sms')[0]!.corps).toEqual({
      contenu: 'Merci ! Reçu {{numero_recu}}',
      langue: 'fr',
    });
    expect(requetesVers('PUT', /\/v1\/modeles-notification\//)).toHaveLength(0);
  });

  it('P13 : journal d’audit plateforme avec détail', async () => {
    const { utilisateur: u } = rendreConsole('/plateforme/audit', { session: session_plateforme() });
    const ligne = await screen.findByRole('row', { name: /association\.suspendre/ });
    expect(ligne).toHaveTextContent('Super Admin');
    await u.click(within(ligne).getByRole('button', { name: /Détail/ }));
    expect(await screen.findByRole('dialog', { name: 'Détail de l’opération' })).toBeInTheDocument();
  });
});
