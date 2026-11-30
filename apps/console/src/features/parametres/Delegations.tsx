import {
  delegationSchema,
  LIBELLES_PERMISSIONS,
  PERMISSIONS_DELEGABLES,
  type Permission,
} from '@assoflow/contracts';
import {
  Alert,
  Button,
  Group,
  Modal,
  NativeSelect,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  TextInput,
  Title,
} from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  getGetDelegationsQueryKey,
  postDelegations,
  postDelegationsIdAnnuler,
  useGetAcces,
  useGetDelegations,
} from '../../api/generated/acces-et-roles/acces-et-roles';
import type { Delegation } from '../../api/generated/modeles';
import { useSession } from '../../auth/SessionProvider';
import { Si } from '../../auth/Si';
import { t } from '../../i18n';
import { ConfirmationAction } from '../../shared/ConfirmationAction';
import { erreursDeChamps, messageErreur } from '../../shared/erreurs';
import { formatDateHeure } from '../../shared/format';
import { BadgeStatut } from '../../shared/Statut';
import { TableauDonnees, type Colonne } from '../../shared/TableauDonnees';

const libellePermission = (p: string) => LIBELLES_PERMISSIONS[p as Permission] ?? p;
const dansJours = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

/** Création d'une délégation temporaire (RF-ADM-032) : le délégant est l'utilisateur connecté. */
function NouvelleDelegation({ onFermer }: { onFermer: () => void }) {
  const client = useQueryClient();
  const moi = useSession().utilisateur?.id;
  const acces = useGetAcces({ limite: 200 });
  const candidats = (acces.data?.donnees ?? []).filter((a) => a.statut === 'actif' && a.user.id !== moi);
  const [champs, setChamps] = useState({
    delegataireId: '',
    permission: 'depense.valider',
    debut: new Date().toISOString().slice(0, 10),
    fin: dansJours(14),
    motif: '',
  });
  const [erreurs, setErreurs] = useState<Record<string, string>>({});
  const [erreur, setErreur] = useState<unknown>();
  const [enCours, setEnCours] = useState(false);
  const maj = (c: Partial<typeof champs>) => setChamps((p) => ({ ...p, ...c }));

  const creer = async () => {
    const corps = {
      delegataireId: champs.delegataireId || candidats[0]?.user.id || '',
      permission: champs.permission,
      debut: `${champs.debut}T00:00:00Z`,
      fin: `${champs.fin}T23:59:59Z`,
      motif: champs.motif,
    };
    const v = delegationSchema.safeParse(corps);
    if (!v.success) {
      const e: Record<string, string> = {};
      for (const i of v.error.issues) e[String(i.path[0])] ??= i.message;
      setErreurs(e);
      return;
    }
    setEnCours(true);
    setErreur(undefined);
    try {
      await postDelegations(v.data);
      await client.invalidateQueries({ queryKey: getGetDelegationsQueryKey() });
      onFermer();
    } catch (e) {
      setErreur(e);
      setErreurs(erreursDeChamps(e));
    } finally {
      setEnCours(false);
    }
  };

  return (
    <Modal opened onClose={onFermer} title={t('delegations.nouvelle')} centered size="lg">
      <Stack>
        <NativeSelect
          label={t('delegations.delegataire')}
          required
          value={champs.delegataireId || candidats[0]?.user.id || ''}
          error={erreurs.delegataireId}
          onChange={(e) => maj({ delegataireId: e.currentTarget.value })}
          data={candidats.map((a) => ({
            value: a.user.id,
            label: `${a.user.prenoms} ${a.user.nom} — ${a.role.libelle}`,
          }))}
        />
        <NativeSelect
          label={t('delegations.permission')}
          value={champs.permission}
          error={erreurs.permission}
          onChange={(e) => maj({ permission: e.currentTarget.value })}
          data={PERMISSIONS_DELEGABLES.map((p) => ({ value: p, label: libellePermission(p) }))}
        />
        <SimpleGrid cols={2}>
          <TextInput
            type="date"
            label={t('delegations.debut')}
            value={champs.debut}
            error={erreurs.debut}
            onChange={(e) => maj({ debut: e.currentTarget.value })}
          />
          <TextInput
            type="date"
            label={t('delegations.fin')}
            value={champs.fin}
            error={erreurs.fin}
            onChange={(e) => maj({ fin: e.currentTarget.value })}
          />
        </SimpleGrid>
        <Text size="xs" c="dimmed">
          {t('delegations.dureeMax')}
        </Text>
        <Textarea
          label={t('delegations.motif')}
          value={champs.motif}
          onChange={(e) => maj({ motif: e.currentTarget.value })}
        />
        {erreur !== undefined && (
          <Alert color="red" role="alert">
            {messageErreur(erreur)}
          </Alert>
        )}
        <Group justify="flex-end">
          <Button variant="default" onClick={onFermer}>
            {t('commun.annuler')}
          </Button>
          <Button onClick={() => void creer()} loading={enCours}>
            {t('delegations.creer')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

/** A31 — Délégations (RF-ADM-032) : actives et passées, création et annulation. */
export function Delegations() {
  const client = useQueryClient();
  const liste = useGetDelegations();
  const [creation, setCreation] = useState(false);
  const [aAnnuler, setAAnnuler] = useState<Delegation>();

  const colonnes: Colonne<Delegation>[] = [
    { cle: 'delegant', titre: t('delegations.colDelegant'), rendu: (d) => d.delegantNom ?? '' },
    { cle: 'delegataire', titre: t('delegations.colDelegataire'), rendu: (d) => d.delegataireNom ?? '' },
    {
      cle: 'permission',
      titre: t('delegations.colPermission'),
      rendu: (d) => libellePermission(d.permission),
    },
    {
      cle: 'periode',
      titre: t('delegations.colPeriode'),
      rendu: (d) => `${formatDateHeure(d.debut)} → ${formatDateHeure(d.fin)}`,
    },
    {
      cle: 'statut',
      titre: t('delegations.colStatut'),
      rendu: (d) => <BadgeStatut domaine="delegation" valeur={d.statut ?? 'active'} />,
    },
    { cle: 'motif', titre: t('delegations.colMotif'), rendu: (d) => d.motif ?? '—' },
    {
      cle: 'actions',
      titre: t('delegations.colActions'),
      rendu: (d) =>
        d.statut === 'active' || d.statut === 'a_venir' ? (
          <Si permission="delegation.gerer">
            <Button
              size="xs"
              variant="light"
              color="red"
              onClick={() => setAAnnuler(d)}
              aria-label={t('delegations.annulerDelegation', { nom: d.delegataireNom ?? '' })}
            >
              {t('delegations.annuler')}
            </Button>
          </Si>
        ) : null,
    },
  ];

  return (
    <Stack gap="lg" maw={1240}>
      <Group justify="space-between">
        <Title order={1} size={28}>
          {t('delegations.titre')}
        </Title>
        <Si permission="delegation.gerer">
          <Button onClick={() => setCreation(true)}>{t('delegations.nouvelle')}</Button>
        </Si>
      </Group>
      <Text c="dimmed">{t('delegations.description')}</Text>
      <TableauDonnees
        libelle={t('delegations.titre')}
        colonnes={colonnes}
        lignes={liste.data}
        cleLigne={(d) => d.id ?? `${d.delegataireId}-${d.debut}`}
        chargement={liste.isPending}
        erreur={liste.error}
        messageVide={t('delegations.aucune')}
      />
      {creation && <NouvelleDelegation onFermer={() => setCreation(false)} />}
      <ConfirmationAction
        ouvert={aAnnuler !== undefined}
        onFermer={() => setAAnnuler(undefined)}
        titre={t('delegations.annulerTitre')}
        danger
        libelleConfirmer={t('delegations.confirmerAnnulation')}
        resume={
          aAnnuler
            ? t('delegations.annulerResume', {
                nom: aAnnuler.delegataireNom ?? '',
                permission: libellePermission(aAnnuler.permission),
              })
            : ''
        }
        onConfirmer={async () => {
          await postDelegationsIdAnnuler(aAnnuler!.id!);
          await client.invalidateQueries({ queryKey: getGetDelegationsQueryKey() });
        }}
      />
    </Stack>
  );
}
