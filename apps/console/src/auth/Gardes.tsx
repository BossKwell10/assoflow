import { Alert, Button, Center, Loader, Stack } from '@mantine/core';
import { useNavigate, useRouterState } from '@tanstack/react-router';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { t } from '../i18n';
import { messageErreur } from '../shared/erreurs';
import { AccesRefuse } from './AccesRefuse';
import { useSession } from './SessionProvider';
import { SurveillanceInactivite } from './SurveillanceInactivite';

type Cible = '/connexion' | '/choix-association' | '/plateforme';

/**
 * Redirection unique (effet) : un <Navigate> rendu à chaque passage relancerait la navigation
 * pendant le chargement à la demande de l'écran cible.
 */
function Rediriger({ vers, avecRetour }: { vers: Cible; avecRetour?: boolean }) {
  const naviguer = useNavigate();
  const chemin = useRouterState({ select: (s) => s.location.href });
  // Figé au premier rendu : pendant la navigation, l'emplacement courant devient déjà la cible.
  const [retour] = useState(() =>
    avecRetour && chemin !== '/' && !chemin.startsWith(vers) ? chemin : undefined,
  );
  useEffect(() => {
    void naviguer({ to: vers, search: retour ? { redirect: retour } : {}, replace: true });
  }, [naviguer, vers, retour]);
  return <Chargement />;
}

function Chargement() {
  return (
    <Center mih="100vh">
      <Loader aria-label={t('commun.chargement')} />
    </Center>
  );
}

/** Exige une session ouverte ; sinon redirige vers /connexion en mémorisant la page demandée. */
export function ExigerSession({ children }: { children: ReactNode }) {
  const { statut } = useSession();
  if (statut === 'inconnu') return <Chargement />;
  if (statut === 'deconnecte') return <Rediriger vers="/connexion" avecRetour />;
  return (
    <>
      <SurveillanceInactivite />
      {children}
    </>
  );
}

/**
 * Garde de l'espace association : session ouverte, puis association active choisie.
 * Le TOTP est garanti par l'API : aucune session console n'est émise pour le bureau sans second facteur.
 */
export function ExigerEspaceAssociation({ children }: { children: ReactNode }) {
  return (
    <ExigerSession>
      <ExigerContexte>{children}</ExigerContexte>
    </ExigerSession>
  );
}

function ExigerContexte({ children }: { children: ReactNode }) {
  const { utilisateur, associationActive } = useSession();
  if (!utilisateur) return <Chargement />;
  // Agent de la plateforme sans accès à une association : son accueil est l'espace plateforme.
  if (!associationActive && utilisateur.rolePlateforme && utilisateur.acces.length === 0)
    return <Rediriger vers="/plateforme" />;
  if (!associationActive) return <Rediriger vers="/choix-association" avecRetour />;
  return children;
}

/**
 * Garde de l'espace plateforme (docs/08 §4.2) : session ouverte et rôle plateforme (`super_admin`,
 * `support`). Un utilisateur d'association sans rôle plateforme y voit « Accès refusé ».
 */
export function ExigerEspacePlateforme({ children }: { children: ReactNode }) {
  return (
    <ExigerSession>
      <ExigerRolePlateforme>{children}</ExigerRolePlateforme>
    </ExigerSession>
  );
}

function ExigerRolePlateforme({ children }: { children: ReactNode }) {
  const { utilisateur, contextePlateforme } = useSession();
  if (!utilisateur) return <Chargement />;
  if (!utilisateur.rolePlateforme)
    return (
      <Center mih="100vh" p="lg">
        <AccesRefuse />
      </Center>
    );
  // Jeton d'association (`aid`) : les routes plateforme le refuseraient, on bascule d'abord de contexte.
  if (!contextePlateforme) return <BasculerVersPlateforme />;
  return children;
}

/** Retour à l'espace plateforme (`POST /auth/contexte`, `associationId: null`) avant d'afficher l'écran. */
function BasculerVersPlateforme() {
  const { revenirEspacePlateforme } = useSession();
  const [erreur, setErreur] = useState<string>();
  const lance = useRef(false);
  const basculer = () => {
    setErreur(undefined);
    revenirEspacePlateforme().catch((e: unknown) => setErreur(messageErreur(e)));
  };
  useEffect(() => {
    if (lance.current) return;
    lance.current = true;
    basculer();
  });
  if (!erreur) return <Chargement />;
  return (
    <Center mih="100vh" p="lg">
      <Stack maw={420}>
        <Alert color="red" role="alert" title={t('entete.basculeImpossible')}>
          {erreur}
        </Alert>
        <Button onClick={basculer}>{t('commun.reessayer')}</Button>
      </Stack>
    </Center>
  );
}
