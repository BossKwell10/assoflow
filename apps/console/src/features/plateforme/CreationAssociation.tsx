import { uuidv7 } from '@assoflow/contracts';
import {
  Alert,
  Anchor,
  Button,
  Card,
  Group,
  NativeSelect,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { AssociationType, type AssociationPlateforme } from '../../api/generated/modeles';
import { postPlateformeAssociations } from '../../api/generated/plateforme/plateforme';
import { t } from '../../i18n';
import { ChampTelephone, lireTelephone } from '../../shared/ChampTelephone';
import { erreursDeChamps, messageErreur } from '../../shared/erreurs';
import { formatTelephone } from '../../shared/format';
import { PagePlateforme } from './commun';

const VIDE = {
  nom: '',
  sigle: '',
  type: 'association' as AssociationType,
  village: '',
  sousPrefecture: '',
  region: '',
  telephone: '',
  email: '',
  presidentTelephone: '',
  presidentNom: '',
  presidentPrenoms: '',
};

/** P4 — Création d'une association et de son président (RF-SUP-001, RF-SUP-010, critère 6 : < 5 min). */
export function CreationAssociation() {
  const [champs, setChamps] = useState(VIDE);
  const [cle, setCle] = useState(uuidv7);
  const [erreurs, setErreurs] = useState<Record<string, string>>({});
  const [erreur, setErreur] = useState<unknown>();
  const [enCours, setEnCours] = useState(false);
  const [creee, setCreee] = useState<{ association: AssociationPlateforme; telephone: string }>();
  const maj = (c: Partial<typeof champs>) => setChamps((p) => ({ ...p, ...c }));

  const creer = async () => {
    const e: Record<string, string> = {};
    const telPresident = lireTelephone(champs.presidentTelephone);
    const telAssociation = lireTelephone(champs.telephone);
    for (const c of ['nom', 'village', 'region', 'presidentNom', 'presidentPrenoms'] as const)
      if (!champs[c].trim()) e[c] = t('plateforme.creation.obligatoire');
    if (!telPresident) e.presidentTelephone = t('plateforme.creation.telephoneInvalide');
    if (telAssociation === undefined) e.telephone = t('plateforme.creation.telephoneInvalide');
    setErreurs(e);
    if (Object.keys(e).length) return;
    setEnCours(true);
    setErreur(undefined);
    try {
      const association = await postPlateformeAssociations(
        {
          association: {
            nom: champs.nom.trim(),
            sigle: champs.sigle.trim() || null,
            type: champs.type,
            village: champs.village.trim(),
            sousPrefecture: champs.sousPrefecture.trim() || null,
            region: champs.region.trim(),
            telephone: telAssociation ?? null,
            email: champs.email.trim() || null,
          },
          president: {
            telephone: telPresident!,
            nom: champs.presidentNom.trim(),
            prenoms: champs.presidentPrenoms.trim(),
          },
        },
        { headers: { 'Idempotency-Key': cle } },
      );
      setCreee({ association, telephone: telPresident! });
    } catch (x) {
      setErreur(x);
      const champsApi = erreursDeChamps(x);
      setErreurs(
        Object.fromEntries(
          Object.entries(champsApi).map(([k, v]) => [
            k
              .replace(/^association\./, '')
              .replace(/^president\.(\w)/, (_, c: string) => `president${c.toUpperCase()}`),
            v,
          ]),
        ),
      );
    } finally {
      setEnCours(false);
    }
  };

  if (creee)
    return (
      <PagePlateforme titre={t('plateforme.creation.titre')}>
        <Alert color="green" role="status" title={t('plateforme.creation.succesTitre')}>
          <Stack gap="xs">
            <Text>
              {t('plateforme.creation.succes', {
                nom: creee.association.association?.nom ?? '',
                telephone: formatTelephone(creee.telephone),
              })}
            </Text>
            <Group>
              <Anchor
                component={Link}
                to={`/plateforme/associations/${creee.association.association?.id ?? ''}`}
              >
                {t('plateforme.creation.voirFiche')}
              </Anchor>
              <Button
                variant="subtle"
                onClick={() => {
                  setChamps(VIDE);
                  setCle(uuidv7());
                  setCreee(undefined);
                }}
              >
                {t('plateforme.creation.autre')}
              </Button>
            </Group>
          </Stack>
        </Alert>
      </PagePlateforme>
    );

  return (
    <PagePlateforme titre={t('plateforme.creation.titre')} description={t('plateforme.creation.description')}>
      <Card withBorder radius="lg" padding="lg" component="section" aria-labelledby="titre-asso">
        <Title order={2} size={18} id="titre-asso" mb="sm">
          {t('plateforme.creation.association')}
        </Title>
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <TextInput
            label={t('plateforme.creation.nom')}
            required
            value={champs.nom}
            error={erreurs.nom}
            onChange={(e) => maj({ nom: e.currentTarget.value })}
          />
          <TextInput
            label={t('plateforme.creation.sigle')}
            value={champs.sigle}
            onChange={(e) => maj({ sigle: e.currentTarget.value })}
          />
          <NativeSelect
            label={t('plateforme.creation.type')}
            value={champs.type}
            onChange={(e) => maj({ type: e.currentTarget.value as AssociationType })}
            data={Object.values(AssociationType).map((v) => ({
              value: v,
              label: t(`plateforme.typesAssociation.${v}`),
            }))}
          />
          <TextInput
            label={t('plateforme.creation.village')}
            required
            value={champs.village}
            error={erreurs.village}
            onChange={(e) => maj({ village: e.currentTarget.value })}
          />
          <TextInput
            label={t('plateforme.creation.sousPrefecture')}
            value={champs.sousPrefecture}
            onChange={(e) => maj({ sousPrefecture: e.currentTarget.value })}
          />
          <TextInput
            label={t('plateforme.creation.region')}
            required
            value={champs.region}
            error={erreurs.region}
            onChange={(e) => maj({ region: e.currentTarget.value })}
          />
          <ChampTelephone
            label={t('plateforme.creation.telephone')}
            value={champs.telephone}
            error={erreurs.telephone}
            onChange={(v) => maj({ telephone: v })}
          />
          <TextInput
            label={t('plateforme.creation.email')}
            type="email"
            value={champs.email}
            error={erreurs.email}
            onChange={(e) => maj({ email: e.currentTarget.value })}
          />
        </SimpleGrid>
      </Card>
      <Card withBorder radius="lg" padding="lg" component="section" aria-labelledby="titre-president">
        <Title order={2} size={18} id="titre-president" mb="sm">
          {t('plateforme.creation.president')}
        </Title>
        <SimpleGrid cols={{ base: 1, sm: 3 }}>
          <ChampTelephone
            label={t('plateforme.creation.presidentTelephone')}
            required
            value={champs.presidentTelephone}
            error={erreurs.presidentTelephone}
            onChange={(v) => maj({ presidentTelephone: v })}
          />
          <TextInput
            label={t('plateforme.creation.presidentNom')}
            required
            value={champs.presidentNom}
            error={erreurs.presidentNom}
            onChange={(e) => maj({ presidentNom: e.currentTarget.value })}
          />
          <TextInput
            label={t('plateforme.creation.presidentPrenoms')}
            required
            value={champs.presidentPrenoms}
            error={erreurs.presidentPrenoms}
            onChange={(e) => maj({ presidentPrenoms: e.currentTarget.value })}
          />
        </SimpleGrid>
        <Text size="xs" c="dimmed" mt="xs">
          {t('plateforme.creation.invitationAide')}
        </Text>
      </Card>
      {erreur !== undefined && (
        <Alert color="red" role="alert">
          {messageErreur(erreur)}
        </Alert>
      )}
      <Group justify="flex-end">
        <Button component={Link} to="/plateforme/associations" variant="default">
          {t('commun.annuler')}
        </Button>
        <Button loading={enCours} onClick={() => void creer()}>
          {t('plateforme.creation.creer')}
        </Button>
      </Group>
    </PagePlateforme>
  );
}
