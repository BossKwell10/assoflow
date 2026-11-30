import { PERMISSIONS_ROLES_PLATEFORME, type PermissionPlateforme } from '@assoflow/contracts';
import type { ReactNode } from 'react';
import { AccesRefuse } from './AccesRefuse';
import { useSession } from './SessionProvider';

const AUCUNE: readonly PermissionPlateforme[] = [];

/**
 * Permissions plateforme (`pf.*`, docs/04 §4) déduites du rôle plateforme renvoyé par `GET /auth/moi`
 * (`rolePlateforme`, claim `pf` du jeton). L'API refait le contrôle à chaque appel.
 */
export function usePermissionsPlateforme(): readonly PermissionPlateforme[] {
  const role = useSession().utilisateur?.rolePlateforme;
  return role ? PERMISSIONS_ROLES_PLATEFORME[role] : AUCUNE;
}

/** Vrai si au moins une des permissions plateforme est accordée. */
export function useAuMoinsUnePermissionPlateforme(
  permissions: PermissionPlateforme | readonly PermissionPlateforme[],
): boolean {
  const accordees = usePermissionsPlateforme();
  const liste = typeof permissions === 'string' ? [permissions] : permissions;
  return liste.some((p) => accordees.includes(p));
}

/** Rendu conditionnel par permission plateforme : un élément non autorisé est masqué. */
export function SiPlateforme({
  permission,
  children,
}: {
  permission: PermissionPlateforme | readonly PermissionPlateforme[];
  children: ReactNode;
}) {
  return useAuMoinsUnePermissionPlateforme(permission) ? children : null;
}

/** Garde de route de l'espace plateforme : « Accès refusé » sans la permission. */
export function ExigerPermissionPlateforme({
  permission,
  children,
}: {
  permission: PermissionPlateforme | readonly PermissionPlateforme[];
  children: ReactNode;
}) {
  return useAuMoinsUnePermissionPlateforme(permission) ? children : <AccesRefuse />;
}
