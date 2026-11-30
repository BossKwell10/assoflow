import {
  Alert,
  Anchor,
  Button,
  Card,
  Group,
  NativeSelect,
  NumberInput,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { useState, type ReactNode } from 'react';
import type { Acces, EntreeAudit, MajPlateformeAssociationPlan } from '../../api/generated/modeles';
import {
  getGetPlateformeAssociationsIdAdministrateursQueryKey,
  getGetPlateformeAssociationsIdHistoriqueQueryKey,
  getGetPlateformeAssociationsIdQueryKey,
  getGetPlateformeAssociationsQueryKey,
  patchPlateformeAssociationsId,
  postPlateformeAssociationsIdAdministrateurs,
  postPlateformeAssociationsIdArchiver,
  postPlateformeAssociationsIdReactiver,
  postPlateformeAssociationsIdSuspendre,
  postPlateformeUtilisateursIdReinitialiserMotDePasse,
  useGetPlateformeAssociationsId,
  useGetPlateformeAssociationsIdAdministrateurs,
  useGetPlateformeAssociationsIdHistorique,
} from '../../api/generated/plateforme/plateforme';
import { SiPlateforme } from '../../auth/plateforme';
import { t } from '../../i18n';
import { ChampTelephone, lireTelephone } from '../../shared/ChampTelephone';
import { ConfirmationAction } from '../../shared/ConfirmationAction';
import { erreursDeChamps, messageErreur } from '../../shared/erreurs';
import { formatDate, formatDateHeure, formatTelephone } from '../../shared/format';
import { BadgeStatut } from '../../shared/Statut';
import { TableauDonnees, type Colonne } from '../../shared/TableauDonnees';
import { colonnesAudit, DetailAudit, libelleEntree } from '../audit/commun';
import { BadgeAssociation, PagePlateforme } from './commun';

type ActionStatut = 'suspendre' | 'reactiver' | 'archiver';

function Section({ titre, children }: { titre: string; children: ReactNode }) {
  const id = `fiche-${titre.replace(/\W+/g, '-')}`;
  return (
    <Card withBorder radius="lg" padding="lg" component="section" aria-labelledby={id}>
      <Title order={2} size={18} id={id} mb="sm">
        {titre}
      </Title>
      {children}
    </Card>
  );
}

function Info({ libelle, valeur }: { libelle: string; valeur?: ReactNode }) {
  return (
    <Stack gap={0}>
      <Text size="xs" c="dimmed">
        {libelle}
      </Text>
      <Text size="sm">{valeur || '—'}</Text>
    </Stack>
  );
}

/** Plan et quota SMS mensuel (RF-SUP-004). */
function PlanQuota({ id, plan, quota }: { id: string; plan?: string; quota?: number }) {
  const client = useQueryClient();
  const [choixPlan, setChoixPlan] = useState<MajPlateformeAssociationPlan>(
    (plan as MajPlateformeAssociationPlan) ?? 'gratuit',
  );
  const [choixQuota, setChoixQuota] = useState<number | string>(quota ?? 0);
  const [enCours, setEnCours] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; texte: string }>();

  const enregistrer = async () => {
    setEnCours(true);
    setMessage(undefined);
    try {
      await patchPlateformeAssociationsId(id, { plan: choixPlan, quotaSmsMensuel: Number(choixQuota) });
      await client.invalidateQueries({ queryKey: getGetPlateformeAssociationsIdQueryKey(id) });
      setMessage({ ok: true, texte: t('plateforme.fiche.planEnregistre') });
    } catch (e) {
      setMessage({ ok: false, texte: messageErreur(e) });
    } finally {
      setEnCours(false);
    }
  };

  return (
    <Stack>
      <Group align="flex-end">
        <NativeSelect
          label={t('plateforme.fiche.plan')}
          value={choixPlan}
          onChange={(e) => setChoixPlan(e.currentTarget.value as MajPlateformeAssociationPlan)}
          data={(['gratuit', 'premium'] as const).map((p) => ({
            value: p,
            label: t(`plateforme.plans.${p}`),
          }))}
        />
        <NumberInput
          label={t('plateforme.fiche.quota')}
          min={0}
          allowDecimal={false}
          value={choixQuota}
          onChange={setChoixQuota}
          w={180}
        />
        <Button loading={enCours} onClick={() => void enregistrer()}>
          {t('commun.enregistrer')}
        </Button>
      </Group>
      {message && (
        <Alert color={message.ok ? 'green' : 'red'} role={message.ok ? 'status' : 'alert'}>
          {message.texte}
        </Alert>
      )}
    </Stack>
  );
}

/**
 * Administrateurs (RF-SUP-010) : liste, nomination, réinitialisation du mot de passe. Le contrat ne fournit
 * pas les rôles d'une association à la plateforme : les rôles proposés sont ceux des accès existants.
 */
function Administrateurs({ id }: { id: string }) {
  const client = useQueryClient();
  const admins = useGetPlateformeAssociationsIdAdministrateurs(id);
  const [reinit, setReinit] = useState<Acces>();
  const [form, setForm] = useState({ telephone: '', nom: '', prenoms: '', roleId: '' });
  const [erreurs, setErreurs] = useState<Record<string, string>>({});
  const [erreur, setErreur] = useState<unknown>();
  const [enCours, setEnCours] = useState(false);
  const roles = [...new Map((admins.data ?? []).map((a) => [a.role.id, a.role])).values()];
  const roleId = form.roleId || roles.find((r) => r.code === 'president')?.id || roles[0]?.id || '';

  const nommer = async () => {
    const telephone = lireTelephone(form.telephone);
    const e: Record<string, string> = {};
    if (!telephone) e.telephone = t('plateforme.creation.telephoneInvalide');
    if (!form.nom.trim()) e.nom = t('plateforme.creation.obligatoire');
    if (!form.prenoms.trim()) e.prenoms = t('plateforme.creation.obligatoire');
    if (!roleId) e.roleId = t('plateforme.fiche.roleIndisponible');
    setErreurs(e);
    if (Object.keys(e).length) return;
    setEnCours(true);
    setErreur(undefined);
    try {
      await postPlateformeAssociationsIdAdministrateurs(id, {
        telephone: telephone!,
        nom: form.nom.trim(),
        prenoms: form.prenoms.trim(),
        roleId,
      });
      await client.invalidateQueries({ queryKey: getGetPlateformeAssociationsIdAdministrateursQueryKey(id) });
      setForm({ telephone: '', nom: '', prenoms: '', roleId: '' });
    } catch (x) {
      setErreur(x);
      setErreurs(erreursDeChamps(x));
    } finally {
      setEnCours(false);
    }
  };

  const colonnes: Colonne<Acces>[] = [
    { cle: 'nom', titre: t('plateforme.fiche.colNom'), rendu: (a) => `${a.user.prenoms} ${a.user.nom}` },
    {
      cle: 'tel',
      titre: t('plateforme.fiche.colTelephone'),
      rendu: (a) => formatTelephone(a.user.telephone),
    },
    { cle: 'role', titre: t('plateforme.fiche.colRole'), rendu: (a) => a.role.libelle },
    {
      cle: 'mandat',
      titre: t('plateforme.fiche.colMandat'),
      rendu: (a) => `${formatDate(a.mandatDebut)}${a.mandatFin ? ` → ${formatDate(a.mandatFin)}` : ''}`,
    },
    {
      cle: 'statut',
      titre: t('plateforme.fiche.colStatut'),
      rendu: (a) => <BadgeStatut domaine="acces" valeur={a.statut} />,
    },
    {
      cle: 'actions',
      titre: t('plateforme.fiche.colActions'),
      rendu: (a) => (
        <Button
          size="xs"
          variant="light"
          onClick={() => setReinit(a)}
          aria-label={t('plateforme.fiche.reinitialiserDe', { nom: `${a.user.prenoms} ${a.user.nom}` })}
        >
          {t('plateforme.utilisateurs.reinitialiser')}
        </Button>
      ),
    },
  ];

  return (
    <Stack>
      <TableauDonnees
        libelle={t('plateforme.fiche.administrateurs')}
        colonnes={colonnes}
        lignes={admins.data}
        cleLigne={(a) => a.id}
        chargement={admins.isPending}
        erreur={admins.error}
        largeurMin={700}
      />
      <Title order={3} size={16}>
        {t('plateforme.fiche.nommer')}
      </Title>
      <SimpleGrid cols={{ base: 1, sm: 4 }}>
        <ChampTelephone
          label={t('plateforme.fiche.telephone')}
          value={form.telephone}
          error={erreurs.telephone}
          onChange={(v) => setForm((f) => ({ ...f, telephone: v }))}
        />
        <TextInput
          label={t('plateforme.fiche.nom')}
          value={form.nom}
          error={erreurs.nom}
          onChange={(e) => {
            const valeur = e.currentTarget.value;
            setForm((f) => ({ ...f, nom: valeur }));
          }}
        />
        <TextInput
          label={t('plateforme.fiche.prenoms')}
          value={form.prenoms}
          error={erreurs.prenoms}
          onChange={(e) => {
            const valeur = e.currentTarget.value;
            setForm((f) => ({ ...f, prenoms: valeur }));
          }}
        />
        <NativeSelect
          label={t('plateforme.fiche.role')}
          value={roleId}
          error={erreurs.roleId}
          onChange={(e) => {
            const valeur = e.currentTarget.value;
            setForm((f) => ({ ...f, roleId: valeur }));
          }}
          data={roles.map((r) => ({ value: r.id ?? '', label: r.libelle }))}
        />
      </SimpleGrid>
      {erreur !== undefined && (
        <Alert color="red" role="alert">
          {messageErreur(erreur)}
        </Alert>
      )}
      <Group justify="flex-end">
        <Button loading={enCours} onClick={() => void nommer()}>
          {t('plateforme.fiche.nommerBouton')}
        </Button>
      </Group>
      <ConfirmationAction
        ouvert={reinit !== undefined}
        onFermer={() => setReinit(undefined)}
        titre={t('plateforme.utilisateurs.reinitialiserTitre')}
        resume={t('plateforme.utilisateurs.reinitialiserResume', {
          nom: reinit ? `${reinit.user.prenoms} ${reinit.user.nom}` : '',
        })}
        motifRequis
        libelleConfirmer={t('plateforme.utilisateurs.reinitialiser')}
        onConfirmer={async (motif) => {
          await postPlateformeUtilisateursIdReinitialiserMotDePasse(reinit!.user.id, { motif: motif! });
        }}
      />
    </Stack>
  );
}

function Historique({ id }: { id: string }) {
  const [curseurs, setCurseurs] = useState<string[]>([]);
  const historique = useGetPlateformeAssociationsIdHistorique(id, { limite: 20, curseur: curseurs.at(-1) });
  const [detail, setDetail] = useState<EntreeAudit>();
  return (
    <>
      <TableauDonnees
        libelle={t('plateforme.fiche.historique')}
        colonnes={colonnesAudit(setDetail)}
        lignes={historique.data?.donnees}
        cleLigne={(e) => String(e.id ?? libelleEntree(e))}
        chargement={historique.isPending}
        erreur={historique.error}
        pagination={{
          aPrecedente: curseurs.length > 0,
          precedente: () => setCurseurs((c) => c.slice(0, -1)),
          curseurSuivant: historique.data?.page.curseurSuivant,
          suivante: (c) => setCurseurs((p) => [...p, c]),
        }}
        messageVide={t('plateforme.fiche.aucunHistorique')}
      />
      <DetailAudit entree={detail} onFermer={() => setDetail(undefined)} />
    </>
  );
}

/** P3 — Fiche association (RF-SUP-002, 004, 005, 010, 011). */
export function FicheAssociation() {
  const { id } = useParams({ strict: false }) as { id: string };
  const client = useQueryClient();
  const fiche = useGetPlateformeAssociationsId(id);
  const [action, setAction] = useState<ActionStatut>();
  const a = fiche.data?.association;

  if (fiche.isError)
    return (
      <PagePlateforme titre={t('plateforme.fiche.titre')}>
        <Alert color="red" role="alert">
          {messageErreur(fiche.error)}
        </Alert>
      </PagePlateforme>
    );
  if (!a) return null;

  const executer = async (motif: string) => {
    const corps = { motif };
    if (action === 'suspendre') await postPlateformeAssociationsIdSuspendre(id, corps);
    else if (action === 'reactiver') await postPlateformeAssociationsIdReactiver(id, corps);
    else await postPlateformeAssociationsIdArchiver(id, corps);
    await Promise.all([
      client.invalidateQueries({ queryKey: getGetPlateformeAssociationsIdQueryKey(id) }),
      client.invalidateQueries({ queryKey: getGetPlateformeAssociationsQueryKey() }),
      client.invalidateQueries({ queryKey: getGetPlateformeAssociationsIdHistoriqueQueryKey(id) }),
    ]);
  };

  return (
    <PagePlateforme
      titre={a.nom}
      actions={
        <Group gap="xs">
          <BadgeAssociation statut={a.statut} />
          {a.statut === 'active' && (
            <Button variant="light" color="red" onClick={() => setAction('suspendre')}>
              {t('plateforme.fiche.suspendre')}
            </Button>
          )}
          {a.statut === 'suspendue' && (
            <Button variant="light" onClick={() => setAction('reactiver')}>
              {t('plateforme.fiche.reactiver')}
            </Button>
          )}
          {a.statut !== 'archivee' && (
            <Button variant="default" color="red" onClick={() => setAction('archiver')}>
              {t('plateforme.fiche.archiver')}
            </Button>
          )}
        </Group>
      }
    >
      <Anchor component={Link} to="/plateforme/associations" size="sm">
        {t('plateforme.fiche.retour')}
      </Anchor>
      <Section titre={t('plateforme.fiche.informations')}>
        <SimpleGrid cols={{ base: 2, md: 4 }}>
          <Info libelle={t('plateforme.creation.sigle')} valeur={a.sigle} />
          <Info
            libelle={t('plateforme.creation.type')}
            valeur={a.type ? t(`plateforme.typesAssociation.${a.type}`) : ''}
          />
          <Info libelle={t('plateforme.creation.village')} valeur={a.village} />
          <Info libelle={t('plateforme.creation.region')} valeur={a.region} />
          <Info libelle={t('plateforme.creation.telephone')} valeur={formatTelephone(a.telephone)} />
          <Info libelle={t('plateforme.creation.email')} valeur={a.email} />
          <Info libelle={t('plateforme.fiche.recepisse')} valeur={a.recepisseNumero} />
          <Info libelle={t('plateforme.fiche.creeeLe')} valeur={formatDate(fiche.data?.createdAt)} />
          <Info
            libelle={t('plateforme.associations.colMembres')}
            valeur={String(fiche.data?.membresActifs ?? 0)}
          />
          <Info libelle={t('plateforme.fiche.utilisateurs')} valeur={String(fiche.data?.utilisateurs ?? 0)} />
          <Info
            libelle={t('plateforme.associations.colActivite')}
            valeur={fiche.data?.derniereActivite ? formatDateHeure(fiche.data.derniereActivite) : ''}
          />
          <Info
            libelle={t('plateforme.associations.colSms')}
            valeur={`${fiche.data?.smsMoisCourant ?? 0} / ${a.quotaSmsMensuel ?? '—'}`}
          />
        </SimpleGrid>
      </Section>
      <Section titre={t('plateforme.fiche.planQuota')}>
        <PlanQuota key={`${a.plan}-${a.quotaSmsMensuel}`} id={id} plan={a.plan} quota={a.quotaSmsMensuel} />
      </Section>
      <SiPlateforme permission="pf.utilisateurs.gerer">
        <Section titre={t('plateforme.fiche.administrateurs')}>
          <Administrateurs id={id} />
        </Section>
      </SiPlateforme>
      <SiPlateforme permission="pf.audit.lire">
        <Section titre={t('plateforme.fiche.historique')}>
          <Historique id={id} />
        </Section>
      </SiPlateforme>
      <ConfirmationAction
        ouvert={action !== undefined}
        onFermer={() => setAction(undefined)}
        titre={action ? t(`plateforme.fiche.${action}Titre`) : ''}
        resume={action ? t(`plateforme.fiche.${action}Resume`, { nom: a.nom }) : ''}
        motifRequis
        danger={action !== 'reactiver'}
        libelleConfirmer={action ? t(`plateforme.fiche.${action}`) : ''}
        onConfirmer={(motif) => executer(motif!)}
      />
    </PagePlateforme>
  );
}
