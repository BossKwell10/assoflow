import type { PermissionPlateforme } from '@assoflow/contracts';
import { Badge, Group, Menu, Text } from '@mantine/core';
import { Link, useRouterState } from '@tanstack/react-router';
import { usePermissionsPlateforme } from '../auth/plateforme';
import { useSession } from '../auth/SessionProvider';
import { t, type CleTexte } from '../i18n';
import { CoquilleBase, LienNavigation, lienActif, MenuUtilisateur } from './Coquille';

/** Menu de l'espace plateforme et permission de chaque entrée (docs/08 §4.2 ; P10 hors périmètre). */
export const MENU_PLATEFORME: {
  lien: string;
  cle: CleTexte;
  permissions: readonly PermissionPlateforme[];
}[] = [
  { lien: '/plateforme', cle: 'plateforme.menu.tableauDeBord', permissions: ['pf.statistiques.lire'] },
  {
    lien: '/plateforme/associations',
    cle: 'plateforme.menu.associations',
    permissions: ['pf.associations.gerer'],
  },
  { lien: '/plateforme/demandes', cle: 'plateforme.menu.demandes', permissions: ['pf.demandes.traiter'] },
  {
    lien: '/plateforme/utilisateurs',
    cle: 'plateforme.menu.utilisateurs',
    permissions: ['pf.utilisateurs.gerer'],
  },
  {
    lien: '/plateforme/synchronisations',
    cle: 'plateforme.menu.synchronisations',
    permissions: ['pf.statistiques.lire'],
  },
  { lien: '/plateforme/sms', cle: 'plateforme.menu.sms', permissions: ['pf.statistiques.lire'] },
  { lien: '/plateforme/tickets', cle: 'plateforme.menu.tickets', permissions: ['pf.support.acceder'] },
  { lien: '/plateforme/parametres', cle: 'plateforme.menu.parametres', permissions: ['pf.parametres.gerer'] },
  { lien: '/plateforme/modeles', cle: 'plateforme.menu.modeles', permissions: ['pf.parametres.gerer'] },
  { lien: '/plateforme/audit', cle: 'plateforme.menu.audit', permissions: ['pf.audit.lire'] },
];

const LIENS = MENU_PLATEFORME.map((m) => m.lien);

/** Coquille de l'espace plateforme (docs/08 §4.2) : même structure que l'espace association. */
export function CoquillePlateforme() {
  const chemin = useRouterState({ select: (s) => s.location.pathname });
  const accordees = usePermissionsPlateforme();
  const { utilisateur } = useSession();
  const role = utilisateur?.rolePlateforme;
  const actif = lienActif(chemin, LIENS);

  return (
    <CoquilleBase
      identite={
        <Group gap="xs" wrap="nowrap">
          <Text fw={600} size="sm">
            {t('plateforme.espace')}
          </Text>
          {role && (
            <Badge variant="light" radius="sm">
              {t(`plateforme.roles.${role}`)}
            </Badge>
          )}
        </Group>
      }
      menuUtilisateur={
        <MenuUtilisateur
          role={role ? t(`plateforme.roles.${role}`) : undefined}
          liens={
            (utilisateur?.acces.length ?? 0) > 0 ? (
              <Menu.Item component={Link} to="/">
                {t('plateforme.espaceAssociation')}
              </Menu.Item>
            ) : undefined
          }
        />
      }
      navigation={MENU_PLATEFORME.filter((m) => m.permissions.some((p) => accordees.includes(p))).map((m) => (
        <LienNavigation key={m.lien} lien={m.lien} libelle={t(m.cle)} actif={m.lien === actif} />
      ))}
    />
  );
}
