import { Badge, Button, Code, Modal, Stack, Table, Text } from '@mantine/core';
import type { EntreeAudit } from '../../api/generated/modeles';
import { t } from '../../i18n';
import { formatDateHeure } from '../../shared/format';
import type { Colonne } from '../../shared/TableauDonnees';

const valeurLisible = (v: unknown): string => {
  if (v === undefined) return '—';
  if (v === null) return 'null';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
};

/** Libellé d'une entrée d'audit pour les lecteurs d'écran. */
export const libelleEntree = (e: EntreeAudit) =>
  `${e.action ?? ''} ${e.entiteType ?? ''} ${formatDateHeure(e.date)}`.trim();

/** Colonnes communes aux journaux d'audit (association A26, plateforme P13, historique P3). */
export function colonnesAudit(onDetail: (e: EntreeAudit) => void): Colonne<EntreeAudit>[] {
  return [
    { cle: 'date', titre: t('audit.colDate'), rendu: (e) => formatDateHeure(e.date) },
    {
      cle: 'acteur',
      titre: t('audit.colActeur'),
      rendu: (e) => (
        <Stack gap={0}>
          <Text size="sm">{e.acteur?.nom ?? t('audit.systeme')}</Text>
          {e.acteurType && (
            <Text size="xs" c="dimmed">
              {e.acteurType}
            </Text>
          )}
        </Stack>
      ),
    },
    {
      cle: 'action',
      titre: t('audit.colAction'),
      rendu: (e) => (
        <Badge variant="light" radius="sm" tt="none">
          {e.action}
        </Badge>
      ),
    },
    {
      cle: 'entite',
      titre: t('audit.colEntite'),
      rendu: (e) => (
        <Stack gap={0}>
          <Text size="sm">{e.entiteType}</Text>
          {e.entiteId && (
            <Text size="xs" c="dimmed" ff="monospace">
              {e.entiteId}
            </Text>
          )}
        </Stack>
      ),
    },
    { cle: 'ip', titre: t('audit.colIp'), rendu: (e) => e.ip ?? '—' },
    {
      cle: 'detail',
      titre: t('audit.colDetail'),
      rendu: (e) => (
        <Button
          size="xs"
          variant="default"
          onClick={() => onDetail(e)}
          aria-label={t('audit.voirDetail', { action: e.action ?? '', date: formatDateHeure(e.date) })}
        >
          {t('audit.detail')}
        </Button>
      ),
    },
  ];
}

/** Détail d'une entrée : avant / après champ par champ, les champs modifiés mis en évidence (RF-ADM-041). */
export function DetailAudit({ entree, onFermer }: { entree?: EntreeAudit; onFermer: () => void }) {
  const avant = entree?.avant ?? {};
  const apres = entree?.apres ?? {};
  const champs = [...new Set([...Object.keys(avant), ...Object.keys(apres)])].sort();
  return (
    <Modal opened={entree !== undefined} onClose={onFermer} title={t('audit.detailTitre')} size="xl" centered>
      {entree && (
        <Stack>
          <Text size="sm">
            {t('audit.resume', {
              action: entree.action ?? '',
              acteur: entree.acteur?.nom ?? t('audit.systeme'),
              date: formatDateHeure(entree.date),
            })}
          </Text>
          {champs.length === 0 ? (
            <Text c="dimmed">{t('audit.aucunChangement')}</Text>
          ) : (
            <Table aria-label={t('audit.diff')} verticalSpacing="xs">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('audit.champ')}</Table.Th>
                  <Table.Th>{t('audit.avant')}</Table.Th>
                  <Table.Th>{t('audit.apres')}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {champs.map((c) => {
                  const a = valeurLisible(avant[c]);
                  const b = valeurLisible(apres[c]);
                  const change = a !== b;
                  return (
                    <Table.Tr key={c} bg={change ? '#FFF8E6' : undefined}>
                      <Table.Td>
                        <Text size="sm" fw={change ? 600 : 400}>
                          {c}
                          {change && (
                            <Text span size="xs" c="#8A4B00" ml={6}>
                              {t('audit.modifie')}
                            </Text>
                          )}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Code>{a}</Code>
                      </Table.Td>
                      <Table.Td>
                        <Code>{b}</Code>
                      </Table.Td>
                    </Table.Tr>
                  );
                })}
              </Table.Tbody>
            </Table>
          )}
          {entree.hash && (
            <Text size="xs" c="dimmed" ff="monospace">
              {t('audit.empreinte', { hash: entree.hash })}
            </Text>
          )}
        </Stack>
      )}
    </Modal>
  );
}
