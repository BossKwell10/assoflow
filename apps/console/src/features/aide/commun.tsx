import { Alert, Button, Card, Checkbox, Group, Loader, Stack, Text, Textarea } from '@mantine/core';
import { useState } from 'react';
import type { MessageTicket, TicketPriorite, TicketStatut } from '../../api/generated/modeles';
import { t } from '../../i18n';
import { messageErreur } from '../../shared/erreurs';
import { formatDateHeure } from '../../shared/format';
import { BadgeStatut, Statut } from '../../shared/Statut';

/** Statut d'un ticket (dictionnaire partagé `STATUTS.ticket`, docs/08 §2). */
export function BadgeTicket({ statut }: { statut?: TicketStatut }) {
  return <BadgeStatut domaine="ticket" valeur={statut} />;
}

/** Priorité d'un ticket (dictionnaire partagé `STATUTS.ticketPriorite`). */
export function BadgePriorite({ priorite }: { priorite?: TicketPriorite }) {
  return <BadgeStatut domaine="ticketPriorite" valeur={priorite} />;
}

/**
 * Fil de messages d'un ticket et zone de réponse. `noteInterne` (support plateforme) ajoute la case
 * « Note interne » : la note n'est pas visible de l'association (RF-SUP-021).
 */
export function FilMessages({
  messages,
  chargement,
  erreur,
  noteInterne = false,
  onEnvoyer,
}: {
  messages?: MessageTicket[];
  chargement: boolean;
  erreur?: unknown;
  noteInterne?: boolean;
  onEnvoyer: (message: { contenu: string; interne?: boolean }) => Promise<unknown>;
}) {
  const [contenu, setContenu] = useState('');
  const [interne, setInterne] = useState(false);
  const [enCours, setEnCours] = useState(false);
  const [erreurEnvoi, setErreurEnvoi] = useState<unknown>();

  const envoyer = async () => {
    setEnCours(true);
    setErreurEnvoi(undefined);
    try {
      await onEnvoyer(noteInterne ? { contenu: contenu.trim(), interne } : { contenu: contenu.trim() });
      setContenu('');
      setInterne(false);
    } catch (e) {
      setErreurEnvoi(e);
    } finally {
      setEnCours(false);
    }
  };

  return (
    <Stack>
      {chargement && <Loader aria-label={t('commun.chargement')} size="sm" />}
      {erreur !== undefined && erreur !== null && (
        <Alert color="red" role="alert">
          {messageErreur(erreur)}
        </Alert>
      )}
      <Stack
        gap="xs"
        component="ol"
        p={0}
        m={0}
        style={{ listStyle: 'none' }}
        aria-label={t('aide.messages')}
      >
        {(messages ?? []).map((m, i) => (
          <li key={m.id ?? i}>
            <Card
              withBorder
              radius="md"
              padding="sm"
              style={{ background: m.interne ? '#FFF8E6' : undefined, borderColor: '#E3E6EA' }}
            >
              <Group justify="space-between" gap="xs">
                <Text size="sm" fw={600}>
                  {m.auteur?.nom ?? t('aide.auteurInconnu')}
                </Text>
                <Group gap={6}>
                  {m.interne && <Statut ton="attente">{t('aide.noteInterne')}</Statut>}
                  <Text size="xs" c="dimmed">
                    {formatDateHeure(m.createdAt)}
                  </Text>
                </Group>
              </Group>
              <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
                {m.contenu}
              </Text>
            </Card>
          </li>
        ))}
      </Stack>
      {!chargement && (messages ?? []).length === 0 && <Text c="dimmed">{t('aide.aucunMessage')}</Text>}
      <Textarea
        label={t('aide.repondre')}
        rows={3}
        value={contenu}
        onChange={(e) => setContenu(e.currentTarget.value)}
      />
      {noteInterne && (
        <Checkbox
          label={t('aide.noteInterneCase')}
          checked={interne}
          onChange={(e) => setInterne(e.currentTarget.checked)}
        />
      )}
      {erreurEnvoi !== undefined && (
        <Alert color="red" role="alert">
          {messageErreur(erreurEnvoi)}
        </Alert>
      )}
      <Group justify="flex-end">
        <Button loading={enCours} disabled={!contenu.trim()} onClick={() => void envoyer()}>
          {t('aide.envoyer')}
        </Button>
      </Group>
    </Stack>
  );
}
