import { definirStatut } from '@assoflow/contracts';
import {
  Alert,
  Button,
  Card,
  Grid,
  Group,
  NativeSelect,
  Stack,
  Text,
  Title,
  UnstyledButton,
} from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  TicketPriorite,
  TicketStatut,
  type GetPlateformeTicketsParams,
  type PatchPlateformeTicketsIdBody,
  type Ticket,
} from '../../api/generated/modeles';
import {
  getGetPlateformeTicketsIdMessagesQueryKey,
  getGetPlateformeTicketsQueryKey,
  patchPlateformeTicketsId,
  postPlateformeTicketsIdMessages,
  useGetPlateformeAssociations,
  useGetPlateformeTickets,
  useGetPlateformeTicketsIdMessages,
} from '../../api/generated/plateforme/plateforme';
import { useAuMoinsUnePermissionPlateforme } from '../../auth/plateforme';
import { useSession } from '../../auth/SessionProvider';
import { t } from '../../i18n';
import { messageErreur } from '../../shared/erreurs';
import { formatDateHeure } from '../../shared/format';
import { sansVides, useRechercheTableau } from '../../shared/rechercheUrl';
import { BadgePriorite, BadgeTicket, FilMessages } from '../aide/commun';
import { PagePlateforme } from './commun';
import type { RechercheTicketsPf } from './recherche';

/** Traitement d'un ticket : statut, priorité, assignation (RF-SUP-021), réponses et notes internes. */
function TraitementTicket({ ticket }: { ticket: Ticket }) {
  const client = useQueryClient();
  const moi = useSession().utilisateur?.id;
  const messages = useGetPlateformeTicketsIdMessages(ticket.id!);
  const [erreur, setErreur] = useState<unknown>();

  const modifier = async (maj: PatchPlateformeTicketsIdBody) => {
    setErreur(undefined);
    try {
      await patchPlateformeTicketsId(ticket.id!, maj);
      await client.invalidateQueries({ queryKey: getGetPlateformeTicketsQueryKey() });
    } catch (e) {
      setErreur(e);
    }
  };

  return (
    <Card
      withBorder
      radius="lg"
      padding="lg"
      component="section"
      aria-label={t('aide.conversation', { sujet: ticket.sujet })}
    >
      <Stack>
        <Stack gap={0}>
          <Title order={2} size={18}>
            {ticket.sujet}
          </Title>
          <Text size="sm" c="dimmed">
            {ticket.associationNom ?? '—'} · {t(`aide.categories.${ticket.categorie}`)} ·{' '}
            {formatDateHeure(ticket.createdAt)}
          </Text>
        </Stack>
        <Group align="flex-end">
          <NativeSelect
            label={t('plateforme.tickets.statut')}
            value={ticket.statut ?? 'ouvert'}
            onChange={(e) => void modifier({ statut: e.currentTarget.value as TicketStatut })}
            data={Object.values(TicketStatut).map((s) => ({
              value: s,
              label: definirStatut('ticket', s).libelle,
            }))}
          />
          <NativeSelect
            label={t('plateforme.tickets.priorite')}
            value={ticket.priorite ?? 'normale'}
            onChange={(e) => void modifier({ priorite: e.currentTarget.value as TicketPriorite })}
            data={Object.values(TicketPriorite).map((p) => ({
              value: p,
              label: definirStatut('ticketPriorite', p).libelle,
            }))}
          />
          {moi && ticket.assigneA !== moi && (
            <Button variant="light" onClick={() => void modifier({ assigneA: moi })}>
              {t('plateforme.tickets.mAssigner')}
            </Button>
          )}
          {moi && ticket.assigneA === moi && <Text size="sm">{t('plateforme.tickets.assigneAMoi')}</Text>}
        </Group>
        {erreur !== undefined && (
          <Alert color="red" role="alert">
            {messageErreur(erreur)}
          </Alert>
        )}
        <FilMessages
          messages={messages.data}
          chargement={messages.isPending}
          erreur={messages.error ?? undefined}
          noteInterne
          onEnvoyer={async (m) => {
            await postPlateformeTicketsIdMessages(ticket.id!, m);
            await client.invalidateQueries({
              queryKey: getGetPlateformeTicketsIdMessagesQueryKey(ticket.id!),
            });
          }}
        />
      </Stack>
    </Card>
  );
}

/** P9 — Tickets de support (RF-SUP-020, 021) : file, priorité, assignation, réponses, notes internes. */
export function Tickets() {
  const { recherche, modifier, curseur, pagination } = useRechercheTableau<RechercheTicketsPf>();
  const moi = useSession().utilisateur?.id;
  const voitAssociations = useAuMoinsUnePermissionPlateforme('pf.associations.gerer');
  const associations = useGetPlateformeAssociations(
    { limite: 200 },
    { query: { enabled: voitAssociations } },
  );
  const tickets = useGetPlateformeTickets(
    sansVides<GetPlateformeTicketsParams>({
      statut: recherche.statut,
      priorite: recherche.priorite,
      associationId: recherche.associationId,
      limite: 50,
      curseur,
    }),
  );
  const [choisiId, setChoisiId] = useState<string>();
  const liste = tickets.data?.donnees ?? [];
  const choisi = liste.find((x) => x.id === choisiId);

  return (
    <PagePlateforme titre={t('plateforme.tickets.titre')}>
      <Group align="flex-end">
        <NativeSelect
          label={t('plateforme.tickets.statut')}
          value={recherche.statut ?? ''}
          onChange={(e) => modifier({ statut: e.currentTarget.value || undefined })}
          data={[
            { value: '', label: t('plateforme.tous') },
            ...Object.values(TicketStatut).map((s) => ({
              value: s,
              label: definirStatut('ticket', s).libelle,
            })),
          ]}
        />
        <NativeSelect
          label={t('plateforme.tickets.priorite')}
          value={recherche.priorite ?? ''}
          onChange={(e) => modifier({ priorite: e.currentTarget.value || undefined })}
          data={[
            { value: '', label: t('plateforme.toutes') },
            ...Object.values(TicketPriorite).map((p) => ({
              value: p,
              label: definirStatut('ticketPriorite', p).libelle,
            })),
          ]}
        />
        {voitAssociations && (
          <NativeSelect
            label={t('plateforme.synchronisations.association')}
            value={recherche.associationId ?? ''}
            onChange={(e) => modifier({ associationId: e.currentTarget.value || undefined })}
            data={[
              { value: '', label: t('plateforme.toutes') },
              ...(associations.data?.donnees ?? []).map((a) => ({
                value: a.association?.id ?? '',
                label: a.association?.nom ?? '',
              })),
            ]}
          />
        )}
      </Group>
      {tickets.isError && (
        <Alert color="red" role="alert">
          {messageErreur(tickets.error)}
        </Alert>
      )}
      <Grid>
        <Grid.Col span={{ base: 12, md: 5 }}>
          <Stack
            gap="xs"
            component="ul"
            p={0}
            m={0}
            style={{ listStyle: 'none' }}
            aria-label={t('plateforme.tickets.file')}
          >
            {tickets.isSuccess && liste.length === 0 && (
              <Text c="dimmed">{t('plateforme.tickets.aucun')}</Text>
            )}
            {liste.map((x) => (
              <li key={x.id}>
                <UnstyledButton
                  w="100%"
                  p="sm"
                  mih={44}
                  onClick={() => setChoisiId(x.id)}
                  aria-current={x.id === choisiId ? 'true' : undefined}
                  aria-label={t('aide.ouvrirConversation', { sujet: x.sujet })}
                  style={{
                    border: '1px solid #E3E6EA',
                    borderRadius: 12,
                    background: x.id === choisiId ? '#F1F8F7' : '#fff',
                  }}
                >
                  <Stack gap={4}>
                    <Group justify="space-between" wrap="nowrap">
                      <Text size="sm" fw={600}>
                        {x.sujet}
                      </Text>
                      <BadgeTicket statut={x.statut} />
                    </Group>
                    <Group gap={6}>
                      <BadgePriorite priorite={x.priorite} />
                      <Text size="xs" c="dimmed">
                        {x.associationNom ?? '—'} · {formatDateHeure(x.updatedAt ?? x.createdAt)}
                      </Text>
                      {x.assigneA && (
                        <Text size="xs" c="dimmed">
                          {x.assigneA === moi
                            ? t('plateforme.tickets.assigneAMoi')
                            : t('plateforme.tickets.assigne')}
                        </Text>
                      )}
                    </Group>
                  </Stack>
                </UnstyledButton>
              </li>
            ))}
          </Stack>
          {(pagination.aPrecedente || tickets.data?.page.curseurSuivant) && (
            <Group justify="flex-end" mt="xs">
              <Button variant="default" disabled={!pagination.aPrecedente} onClick={pagination.precedente}>
                {t('commun.pagePrecedente')}
              </Button>
              <Button
                variant="default"
                disabled={!tickets.data?.page.curseurSuivant}
                onClick={() =>
                  tickets.data?.page.curseurSuivant && pagination.suivante(tickets.data.page.curseurSuivant)
                }
              >
                {t('commun.pageSuivante')}
              </Button>
            </Group>
          )}
        </Grid.Col>
        <Grid.Col span={{ base: 12, md: 7 }}>
          {choisi ? (
            <TraitementTicket key={choisi.id} ticket={choisi} />
          ) : (
            <Card withBorder radius="lg" padding="lg">
              <Text c="dimmed">{t('aide.choisirTicket')}</Text>
            </Card>
          )}
        </Grid.Col>
      </Grid>
    </PagePlateforme>
  );
}
