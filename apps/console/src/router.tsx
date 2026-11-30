import type { Permission, PermissionPlateforme } from '@assoflow/contracts';
import { Alert, Button, Center, Loader, Stack } from '@mantine/core';
import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  Outlet,
  redirect,
  type RouteComponent,
} from '@tanstack/react-router';
import { ExigerPermission } from './auth/AccesRefuse';
import { ExigerEspaceAssociation, ExigerEspacePlateforme, ExigerSession } from './auth/Gardes';
import { ExigerPermissionPlateforme } from './auth/plateforme';
import { t } from './i18n';
import { Coquille } from './layout/Coquille';
import { CoquillePlateforme } from './layout/CoquillePlateforme';
import { validerRechercheAudit } from './features/audit/recherche';
import { validerRechercheDocuments } from './features/documents/recherche';
import {
  validerRechercheAssociationsPf,
  validerRechercheDemandesPf,
  validerRecherchePagine,
  validerRechercheSynchronisationsPf,
  validerRechercheTicketsPf,
  validerRechercheUtilisateursPf,
} from './features/plateforme/recherche';
import { validerRechercheCampagnes, validerRechercheEcheances } from './features/cotisations/recherche';
import { validerRechercheFamilles, validerRechercheMembres } from './features/membres/recherche';
import { validerRechercheCommunication } from './features/communication/recherche';
import { validerRechercheDepenses, validerRechercheJournal } from './features/tresorerie/recherche';
import { validerRechercheAppareils } from './features/parametres/rechercheAppareils';
import { validerRecherchePaiements, validerRechercheSaisie } from './features/paiements/recherche';
import { APlusTard } from './routes/APlusTard';

const rechercheRedirection = (recherche: Record<string, unknown>): { redirect?: string } =>
  typeof recherche.redirect === 'string' ? { redirect: recherche.redirect } : {};

/** Composant chargé à la demande puis protégé par permission (docs/08 §2 : routes chargées à la demande). */
function protege(permission: Permission | readonly Permission[], Composant: RouteComponent): RouteComponent {
  const Protege = () => (
    <ExigerPermission permission={permission}>
      <Composant />
    </ExigerPermission>
  );
  return Protege;
}

/** Écran de l'espace plateforme chargé à la demande et protégé par permission plateforme (docs/08 §4.2). */
function protegePf(
  permission: PermissionPlateforme | readonly PermissionPlateforme[],
  Composant: RouteComponent,
): RouteComponent {
  const Protege = () => (
    <ExigerPermissionPlateforme permission={permission}>
      <Composant />
    </ExigerPermissionPlateforme>
  );
  return Protege;
}

const Attente = () => (
  <Center p="xl">
    <Loader aria-label={t('commun.chargement')} />
  </Center>
);

const ErreurInattendue = () => (
  <Center p="xl">
    <Stack maw={480}>
      <Alert color="red" role="alert">
        {t('commun.erreurInattendue')}
      </Alert>
      <Button variant="default" onClick={() => window.location.reload()}>
        {t('commun.recharger')}
      </Button>
    </Stack>
  </Center>
);

const racine = createRootRoute({
  component: Outlet,
  pendingComponent: Attente,
  errorComponent: ErreurInattendue,
});

// --- Écrans publics (A0)
const connexion = createRoute({
  getParentRoute: () => racine,
  path: '/connexion',
  validateSearch: rechercheRedirection,
  component: lazyRouteComponent(() => import('./features/auth/Connexion'), 'Connexion'),
});
const motDePasseOublie = createRoute({
  getParentRoute: () => racine,
  path: '/mot-de-passe-oublie',
  component: lazyRouteComponent(() => import('./features/auth/DefinitionMotDePasse'), 'MotDePasseOublie'),
});
const premierAcces = createRoute({
  getParentRoute: () => racine,
  path: '/premier-acces',
  component: lazyRouteComponent(() => import('./features/auth/DefinitionMotDePasse'), 'PremierAcces'),
});

// --- Écran de session hors coquille
const ChoixAssociation = lazyRouteComponent(
  () => import('./features/auth/ChoixAssociation'),
  'ChoixAssociation',
);
const choixAssociation = createRoute({
  getParentRoute: () => racine,
  path: '/choix-association',
  validateSearch: rechercheRedirection,
  component: () => (
    <ExigerSession>
      <ChoixAssociation />
    </ExigerSession>
  ),
});

// --- Espace association (coquille protégée)
const espace = createRoute({
  getParentRoute: () => racine,
  id: 'espace',
  component: () => (
    <ExigerEspaceAssociation>
      <Coquille />
    </ExigerEspaceAssociation>
  ),
});

const ecrans: { path: string; titre: string; sprint: string; permission: Permission | Permission[] }[] = [
  { path: '/projets', titre: t('menu.projets'), sprint: 'phase 2', permission: 'projet.lire' },
];

/** Route de l'espace association protégée par permission ; le composant est chargé à la demande. */
const ecran = <P extends string>(path: P, permission: Permission | Permission[], composant: RouteComponent) =>
  createRoute({ getParentRoute: () => espace, path, component: protege(permission, composant) });

// --- Membres (A2 à A7, sprint 2)
const membres = createRoute({
  getParentRoute: () => espace,
  path: '/membres',
  validateSearch: validerRechercheMembres,
  component: protege(
    'membre.lire',
    lazyRouteComponent(() => import('./features/membres/ListeMembres'), 'ListeMembres'),
  ),
});
const familles = createRoute({
  getParentRoute: () => espace,
  path: '/membres/familles',
  validateSearch: validerRechercheFamilles,
  component: protege(
    'membre.lire',
    lazyRouteComponent(() => import('./features/membres/Familles'), 'ListeFamilles'),
  ),
});

// --- Cotisations (A8 à A10, sprint 3)
const cotisations = createRoute({
  getParentRoute: () => espace,
  path: '/cotisations',
  beforeLoad: () => {
    throw redirect({ to: '/cotisations/campagnes' });
  },
});
const campagnes = createRoute({
  getParentRoute: () => espace,
  path: '/cotisations/campagnes',
  validateSearch: validerRechercheCampagnes,
  component: protege(
    'cotisation.lire',
    lazyRouteComponent(() => import('./features/cotisations/ListeCampagnes'), 'ListeCampagnes'),
  ),
});
const echeances = createRoute({
  getParentRoute: () => espace,
  path: '/cotisations/echeances',
  validateSearch: validerRechercheEcheances,
  component: protege(
    'cotisation.lire',
    lazyRouteComponent(() => import('./features/cotisations/Echeances'), 'Echeances'),
  ),
});

// --- Paiements (A11, A12), communication (A21, A22), réunions (E6-08) : sprint 4
const paiements = createRoute({
  getParentRoute: () => espace,
  path: '/cotisations/paiements',
  validateSearch: validerRecherchePaiements,
  component: protege(
    'cotisation.lire',
    lazyRouteComponent(() => import('./features/paiements/ListePaiements'), 'ListePaiements'),
  ),
});
const saisiePaiements = createRoute({
  getParentRoute: () => espace,
  path: '/cotisations/paiements/saisie',
  validateSearch: validerRechercheSaisie,
  component: protege(
    'paiement.enregistrer',
    lazyRouteComponent(() => import('./features/paiements/SaisiePaiements'), 'SaisiePaiements'),
  ),
});
const communication = createRoute({
  getParentRoute: () => espace,
  path: '/communication',
  validateSearch: validerRechercheCommunication,
  component: protege(
    ['communication.annoncer', 'communication.modeles'],
    lazyRouteComponent(() => import('./features/communication/Communication'), 'Communication'),
  ),
});

// --- Appareils et rejets de synchronisation (A32) : sprint 5
const appareils = createRoute({
  getParentRoute: () => espace,
  path: '/parametres/appareils',
  validateSearch: validerRechercheAppareils,
  component: protege(
    'utilisateur.lire',
    lazyRouteComponent(() => import('./features/parametres/Appareils'), 'Appareils'),
  ),
});

// --- Trésorerie et dépenses (A13 à A16), délégations (A31) : sprint 6
const tresorerie = createRoute({
  getParentRoute: () => espace,
  path: '/tresorerie',
  validateSearch: validerRechercheJournal,
  component: protege(
    'tresorerie.lire',
    lazyRouteComponent(() => import('./features/tresorerie/Tresorerie'), 'Tresorerie'),
  ),
});
const depenses = createRoute({
  getParentRoute: () => espace,
  path: '/tresorerie/depenses',
  validateSearch: validerRechercheDepenses,
  component: protege(
    'depense.lire',
    lazyRouteComponent(() => import('./features/tresorerie/Depenses'), 'Depenses'),
  ),
});
const anciennesDepenses = createRoute({
  getParentRoute: () => espace,
  path: '/depenses',
  beforeLoad: () => {
    throw redirect({ to: '/tresorerie/depenses' });
  },
});

// --- Rapports (A24), audit (A26), documents (A23), aide (A34) : sprint 7
const audit = createRoute({
  getParentRoute: () => espace,
  path: '/audit',
  validateSearch: validerRechercheAudit,
  component: protege(
    'audit.lire',
    lazyRouteComponent(() => import('./features/audit/Audit'), 'Audit'),
  ),
});
const documents = createRoute({
  getParentRoute: () => espace,
  path: '/documents',
  validateSearch: validerRechercheDocuments,
  component: protege(
    'document.lire',
    lazyRouteComponent(() => import('./features/documents/Documents'), 'Documents'),
  ),
});
// A34 : ouverte à tous les utilisateurs de l'association (docs/08 §4.1).
const aide = createRoute({
  getParentRoute: () => espace,
  path: '/aide',
  component: lazyRouteComponent(() => import('./features/aide/Aide'), 'Aide'),
});

// --- Espace plateforme (P1 à P9, P11 à P13) : sprint 7 ; P10 (accès support) hors périmètre
const plateforme = createRoute({
  getParentRoute: () => racine,
  id: 'plateforme',
  component: () => (
    <ExigerEspacePlateforme>
      <CoquillePlateforme />
    </ExigerEspacePlateforme>
  ),
});
const ecranPf = <P extends string>(
  path: P,
  permission: PermissionPlateforme | PermissionPlateforme[],
  composant: RouteComponent,
  validateSearch?: (s: Record<string, unknown>) => object,
) =>
  createRoute({
    getParentRoute: () => plateforme,
    path,
    ...(validateSearch ? { validateSearch } : {}),
    component: protegePf(permission, composant),
  });
type EcransPlateforme = typeof import('./features/plateforme/index');
const lazyPf = (nom: keyof EcransPlateforme) =>
  lazyRouteComponent(() => import('./features/plateforme/index'), nom);

const routesPlateforme = [
  ecranPf('/plateforme', 'pf.statistiques.lire', lazyPf('TableauDeBordPlateforme')),
  ecranPf(
    '/plateforme/associations',
    'pf.associations.gerer',
    lazyPf('Associations'),
    validerRechercheAssociationsPf,
  ),
  ecranPf('/plateforme/associations/nouvelle', 'pf.associations.gerer', lazyPf('CreationAssociation')),
  ecranPf('/plateforme/associations/$id', 'pf.associations.gerer', lazyPf('FicheAssociation')),
  ecranPf('/plateforme/demandes', 'pf.demandes.traiter', lazyPf('Demandes'), validerRechercheDemandesPf),
  ecranPf(
    '/plateforme/utilisateurs',
    'pf.utilisateurs.gerer',
    lazyPf('Utilisateurs'),
    validerRechercheUtilisateursPf,
  ),
  ecranPf(
    '/plateforme/synchronisations',
    'pf.statistiques.lire',
    lazyPf('Synchronisations'),
    validerRechercheSynchronisationsPf,
  ),
  ecranPf('/plateforme/sms', 'pf.statistiques.lire', lazyPf('Sms')),
  ecranPf('/plateforme/tickets', 'pf.support.acceder', lazyPf('Tickets'), validerRechercheTicketsPf),
  ecranPf('/plateforme/parametres', 'pf.parametres.gerer', lazyPf('ParametresPlateforme')),
  ecranPf('/plateforme/modeles', 'pf.parametres.gerer', lazyPf('ModelesGlobaux')),
  ecranPf('/plateforme/audit', 'pf.audit.lire', lazyPf('AuditPlateforme'), validerRecherchePagine),
];

export const routeTree = racine.addChildren([
  connexion,
  motDePasseOublie,
  premierAcces,
  choixAssociation,
  espace.addChildren([
    createRoute({
      getParentRoute: () => espace,
      path: '/',
      component: protege(
        'rapport.lire',
        lazyRouteComponent(() => import('./features/rapports/TableauDeBord'), 'TableauDeBord'),
      ),
    }),
    ecran(
      '/rapports',
      'rapport.lire',
      lazyRouteComponent(() => import('./features/rapports/Rapports'), 'Rapports'),
    ),
    audit,
    documents,
    aide,
    membres,
    familles,
    ecran(
      '/membres/familles/$id',
      'membre.lire',
      lazyRouteComponent(() => import('./features/membres/Familles'), 'FicheFamille'),
    ),
    ecran(
      '/membres/doublons',
      'membre.lire',
      lazyRouteComponent(() => import('./features/membres/Doublons'), 'Doublons'),
    ),
    ecran(
      '/membres/import',
      'membre.importer',
      lazyRouteComponent(() => import('./features/membres/ImportMembres'), 'ImportMembres'),
    ),
    cotisations,
    campagnes,
    echeances,
    paiements,
    saisiePaiements,
    communication,
    appareils,
    tresorerie,
    depenses,
    anciennesDepenses,
    ecran(
      '/tresorerie/depenses/$id',
      'depense.lire',
      lazyRouteComponent(() => import('./features/tresorerie/DetailDepense'), 'DetailDepense'),
    ),
    ecran(
      '/tresorerie/a-valider',
      'depense.valider',
      lazyRouteComponent(() => import('./features/tresorerie/AValider'), 'AValider'),
    ),
    ecran(
      '/parametres/delegations',
      ['utilisateur.lire', 'delegation.gerer'],
      lazyRouteComponent(() => import('./features/parametres/Delegations'), 'Delegations'),
    ),
    ecran(
      '/reunions',
      'reunion.gerer',
      lazyRouteComponent(() => import('./features/reunions/Reunions'), 'Reunions'),
    ),
    ecran(
      '/cotisations/campagnes/nouvelle',
      'cotisation.gerer',
      lazyRouteComponent(() => import('./features/cotisations/FormulaireCampagne'), 'NouvelleCampagne'),
    ),
    ecran(
      '/cotisations/campagnes/$id',
      'cotisation.lire',
      lazyRouteComponent(() => import('./features/cotisations/DetailCampagne'), 'DetailCampagne'),
    ),
    ecran(
      '/cotisations/campagnes/$id/modifier',
      'cotisation.gerer',
      lazyRouteComponent(() => import('./features/cotisations/FormulaireCampagne'), 'ModificationCampagne'),
    ),
    ecran(
      '/membres/nouveau',
      'membre.creer',
      lazyRouteComponent(() => import('./features/membres/FormulaireMembre'), 'NouveauMembre'),
    ),
    ecran(
      '/membres/$id',
      'membre.lire',
      lazyRouteComponent(() => import('./features/membres/FicheMembre'), 'FicheMembre'),
    ),
    ecran(
      '/membres/$id/modifier',
      'membre.modifier',
      lazyRouteComponent(() => import('./features/membres/FormulaireMembre'), 'ModificationMembre'),
    ),
    ...ecrans.map((e) =>
      createRoute({
        getParentRoute: () => espace,
        path: e.path,
        component: protege(e.permission, () => <APlusTard titre={e.titre} sprint={e.sprint} />),
      }),
    ),
    createRoute({
      getParentRoute: () => espace,
      path: '/parametres',
      component: protege(
        ['association.modifier', 'exercice.gerer', 'utilisateur.lire', 'delegation.gerer'],
        lazyRouteComponent(() => import('./features/parametres/Parametres'), 'Parametres'),
      ),
    }),
    ecran(
      '/parametres/association',
      'association.modifier',
      lazyRouteComponent(
        () => import('./features/parametres/ParametresAssociation'),
        'ParametresAssociation',
      ),
    ),
    ecran(
      '/parametres/exercices',
      ['exercice.gerer', 'exercice.cloturer'],
      lazyRouteComponent(() => import('./features/parametres/Exercices'), 'Exercices'),
    ),
    ecran(
      '/parametres/categories',
      'association.modifier',
      lazyRouteComponent(() => import('./features/parametres/Categories'), 'Categories'),
    ),
    createRoute({
      getParentRoute: () => espace,
      path: '/parametres/utilisateurs',
      component: protege(
        ['utilisateur.lire', 'utilisateur.gerer'],
        lazyRouteComponent(() => import('./features/parametres/UtilisateursRoles'), 'UtilisateursRoles'),
      ),
    }),
  ]),
  plateforme.addChildren(routesPlateforme),
]);

export const creerRouteur = () => createRouter({ routeTree, defaultPendingComponent: Attente });

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof creerRouteur>;
  }
}
