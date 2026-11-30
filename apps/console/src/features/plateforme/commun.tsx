import { Card, Group, Stack, Text, Title } from '@mantine/core';
import type { ReactNode } from 'react';
import type { AssociationStatut, DemandeAssociationStatut } from '../../api/generated/modeles';
import { t } from '../../i18n';
import { BadgeStatut, Statut } from '../../shared/Statut';

/** Statut d'une association (dictionnaire partagé `STATUTS.associationTenant`, docs/08 §2). */
export function BadgeAssociation({ statut }: { statut?: AssociationStatut }) {
  return <BadgeStatut domaine="associationTenant" valeur={statut} />;
}

/** Statut d'une demande de création (dictionnaire partagé `STATUTS.demandeAssociation`). */
export function BadgeDemande({ statut }: { statut?: DemandeAssociationStatut }) {
  return <BadgeStatut domaine="demandeAssociation" valeur={statut} />;
}

/** Statut d'un compte utilisateur (`actif`, `desactive`…) et verrouillage. */
export function BadgeCompte({ statut, verrouille }: { statut?: string; verrouille?: boolean }) {
  return (
    <Group gap={4}>
      {statut && (
        <Statut ton={statut === 'actif' ? 'succes' : 'neutre'}>
          {statut === 'actif' ? t('plateforme.utilisateurs.actif') : t('plateforme.utilisateurs.desactive')}
        </Statut>
      )}
      {verrouille && <Statut ton="alerte">{t('plateforme.utilisateurs.verrouille')}</Statut>}
    </Group>
  );
}

/** En-tête et largeur communs aux écrans de l'espace plateforme. */
export function PagePlateforme({
  titre,
  description,
  actions,
  children,
}: {
  titre: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Stack gap="lg" maw={1240}>
      <Group justify="space-between" align="flex-start">
        <Title order={1} size={28}>
          {titre}
        </Title>
        {actions}
      </Group>
      {description && <Text c="dimmed">{description}</Text>}
      {children}
    </Stack>
  );
}

/** Carte d'indicateur (P1). */
export function Indicateur({ titre, children }: { titre: string; children: ReactNode }) {
  return (
    <Card withBorder radius="lg" padding="lg">
      <Text size="sm" c="dimmed">
        {titre}
      </Text>
      <Text fw={600} size="xl">
        {children}
      </Text>
    </Card>
  );
}
