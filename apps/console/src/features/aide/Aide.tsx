import {
  Accordion,
  Alert,
  Button,
  Card,
  Grid,
  Group,
  NativeSelect,
  Stack,
  Text,
  Textarea,
  TextInput,
  Title,
  UnstyledButton,
} from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { PostTicketsBodyCategorie, type Ticket } from '../../api/generated/modeles';
import {
  getGetTicketsIdMessagesQueryKey,
  getGetTicketsQueryKey,
  postTickets,
  postTicketsIdMessages,
  useGetTickets,
  useGetTicketsIdMessages,
} from '../../api/generated/support/support';
import { t } from '../../i18n';
import { erreursDeChamps, messageErreur } from '../../shared/erreurs';
import { formatDateHeure } from '../../shared/format';
import { BadgeTicket, FilMessages } from './commun';

const CATEGORIES = Object.values(PostTicketsBodyCategorie);
const FAQ = ['connexion', 'synchronisation', 'recu', 'sms'] as const;

function NouveauTicket({ onCree }: { onCree: (ticket: Ticket) => void }) {
  const client = useQueryClient();
  const [sujet, setSujet] = useState('');
  const [categorie, setCategorie] = useState<PostTicketsBodyCategorie>('autre');
  const [message, setMessage] = useState('');
  const [enCours, setEnCours] = useState(false);
  const [erreur, setErreur] = useState<unknown>();
  const erreurs = erreursDeChamps(erreur);

  const ouvrir = async () => {
    setEnCours(true);
    setErreur(undefined);
    try {
      const ticket = await postTickets({ sujet: sujet.trim(), categorie, message: message.trim() });
      await client.invalidateQueries({ queryKey: getGetTicketsQueryKey() });
      setSujet('');
      setMessage('');
      onCree(ticket);
    } catch (e) {
      setErreur(e);
    } finally {
      setEnCours(false);
    }
  };

  return (
    <Card withBorder radius="lg" padding="lg" component="section" aria-labelledby="titre-nouveau-ticket">
      <Stack>
        <Title order={2} size={18} id="titre-nouveau-ticket">
          {t('aide.nouveauTicket')}
        </Title>
        <TextInput
          label={t('aide.sujet')}
          required
          value={sujet}
          error={erreurs.sujet}
          onChange={(e) => setSujet(e.currentTarget.value)}
        />
        <NativeSelect
          label={t('aide.categorie')}
          value={categorie}
          onChange={(e) => setCategorie(e.currentTarget.value as PostTicketsBodyCategorie)}
          data={CATEGORIES.map((c) => ({ value: c, label: t(`aide.categories.${c}`) }))}
        />
        <Textarea
          label={t('aide.message')}
          required
          rows={4}
          value={message}
          error={erreurs.message}
          onChange={(e) => setMessage(e.currentTarget.value)}
        />
        {erreur !== undefined && (
          <Alert color="red" role="alert">
            {messageErreur(erreur)}
          </Alert>
        )}
        <Group justify="flex-end">
          <Button loading={enCours} disabled={!sujet.trim() || !message.trim()} onClick={() => void ouvrir()}>
            {t('aide.ouvrirTicket')}
          </Button>
        </Group>
      </Stack>
    </Card>
  );
}

function ConversationTicket({ ticket }: { ticket: Ticket }) {
  const client = useQueryClient();
  const messages = useGetTicketsIdMessages(ticket.id!);
  return (
    <Card
      withBorder
      radius="lg"
      padding="lg"
      component="section"
      aria-label={t('aide.conversation', { sujet: ticket.sujet })}
    >
      <Stack>
        <Group justify="space-between">
          <Title order={2} size={18}>
            {ticket.sujet}
          </Title>
          <BadgeTicket statut={ticket.statut} />
        </Group>
        <FilMessages
          messages={messages.data}
          chargement={messages.isPending}
          erreur={messages.error ?? undefined}
          onEnvoyer={async (m) => {
            await postTicketsIdMessages(ticket.id!, m);
            await client.invalidateQueries({ queryKey: getGetTicketsIdMessagesQueryKey(ticket.id!) });
          }}
        />
      </Stack>
    </Card>
  );
}

/** A34 — Aide : FAQ, ouverture de tickets de support, suivi et échanges (RF-SUP-020). */
export function Aide() {
  const tickets = useGetTickets({ limite: 50 });
  const [choisiId, setChoisiId] = useState<string>();
  const liste = tickets.data?.donnees ?? [];
  const choisi = liste.find((x) => x.id === choisiId);

  return (
    <Stack gap="lg" maw={1240}>
      <Title order={1} size={28}>
        {t('aide.titre')}
      </Title>
      <Card withBorder radius="lg" padding="lg" component="section" aria-labelledby="titre-faq">
        <Title order={2} size={18} id="titre-faq" mb="sm">
          {t('aide.faq')}
        </Title>
        <Accordion>
          {FAQ.map((q) => (
            <Accordion.Item key={q} value={q}>
              <Accordion.Control>{t(`aide.questions.${q}.q`)}</Accordion.Control>
              <Accordion.Panel>{t(`aide.questions.${q}.r`)}</Accordion.Panel>
            </Accordion.Item>
          ))}
        </Accordion>
      </Card>
      <Grid>
        <Grid.Col span={{ base: 12, md: 5 }}>
          <Stack>
            <NouveauTicket onCree={(x) => setChoisiId(x.id)} />
            <Card withBorder radius="lg" padding="lg" component="section" aria-labelledby="titre-mes-tickets">
              <Title order={2} size={18} id="titre-mes-tickets" mb="sm">
                {t('aide.mesTickets')}
              </Title>
              {tickets.isError && (
                <Alert color="red" role="alert">
                  {messageErreur(tickets.error)}
                </Alert>
              )}
              {tickets.isSuccess && liste.length === 0 && <Text c="dimmed">{t('aide.aucunTicket')}</Text>}
              <Stack gap="xs" component="ul" p={0} m={0} style={{ listStyle: 'none' }}>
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
                        background: x.id === choisiId ? '#F1F8F7' : undefined,
                      }}
                    >
                      <Group justify="space-between" wrap="nowrap">
                        <Stack gap={0}>
                          <Text size="sm" fw={600}>
                            {x.sujet}
                          </Text>
                          <Text size="xs" c="dimmed">
                            {t(`aide.categories.${x.categorie}`)} ·{' '}
                            {formatDateHeure(x.updatedAt ?? x.createdAt)}
                          </Text>
                        </Stack>
                        <BadgeTicket statut={x.statut} />
                      </Group>
                    </UnstyledButton>
                  </li>
                ))}
              </Stack>
            </Card>
          </Stack>
        </Grid.Col>
        <Grid.Col span={{ base: 12, md: 7 }}>
          {choisi ? (
            <ConversationTicket key={choisi.id} ticket={choisi} />
          ) : (
            <Card withBorder radius="lg" padding="lg">
              <Text c="dimmed">{t('aide.choisirTicket')}</Text>
            </Card>
          )}
        </Grid.Col>
      </Grid>
    </Stack>
  );
}
