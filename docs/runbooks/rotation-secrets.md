# Runbook — Rotation des clés et secrets

Secrets montés en **Docker secrets** (`/run/secrets/*`, variables `*_FILE`, docs/01 §6). Un secret Swarm est
immuable : une rotation = créer un nouveau secret versionné (`jwt_private_key_v2`), mettre à jour le service pour
qu'il le monte sous le même chemin cible, puis supprimer l'ancien.

## 1. Déclencheurs

- Rotation planifiée : **annuelle** pour JWT, `OTP_PEPPER`, `QR_SIGNING_KEY`, jetons SMS, secrets de webhook ;
  `FIELD_ENCRYPTION_KEY` seulement sur compromission tant que l'outil de rechiffrement n'existe pas (§4.2).
  Périodicités **à confirmer par l'équipe**.
- Départ d'une personne ayant eu accès aux secrets ou au coffre.
- Compromission avérée ou suspectée (fuite de dépôt, poste volé, log contenant un secret) : rotation immédiate,
  dans le cadre d'un incident ([incident-production.md](incident-production.md)).

## 2. Prérequis

- Accès manager Swarm et au coffre des secrets ; fenêtre annoncée si l'impact utilisateur n'est pas nul (tableau §3).
- Vérifier la version courante : `docker service inspect assoflow-app_api --format '{{json .Spec.TaskTemplate.ContainerSpec.Secrets}}'`.
- Générer les nouvelles valeurs **sur un poste de confiance**, jamais dans un ticket ni un chat ; les déposer dans
  le coffre avant de les créer dans Swarm.

## 3. Impact par secret

| Secret | Usage | Impact de la rotation | Multi-clé supporté |
| --- | --- | --- | --- |
| `JWT_PRIVATE_KEY` / `JWT_PUBLIC_KEY` (Ed25519) | Signature des jetons d'accès (10–15 min) | Jetons d'accès en cours refusés (`401`) ; console et app se renouvellent par refresh (refresh opaque en base, non affecté). Quelques secondes de 401 par client | Non : une seule paire |
| `FIELD_ENCRYPTION_KEY` (AES-256) | Chiffrement de `users.totp_secret_chiffre` | Tous les secrets TOTP deviennent illisibles : **réenrôlement TOTP de tous les membres du bureau et des comptes plateforme** | Non |
| `OTP_PEPPER` | HMAC des codes OTP et des codes de secours TOTP | OTP en cours (≤ 5 min) invalides ; **codes de secours existants invalides** (à régénérer) | Non |
| `QR_SIGNING_KEY` | HMAC des QR des cartes de membre (RG-MBR-008) | **Cartes imprimées invalides** : réimpression nécessaire | Non |
| Jetons d'API SMS (`SMS_AGREGATEUR_*_TOKEN`) | Envoi chez les agrégateurs | Aucun si le fournisseur accepte deux jetons pendant la bascule | Selon fournisseur |
| Secrets de webhook SMS (`SMS_AGREGATEUR_*_WEBHOOK_SECRET`) | Authentification des accusés de remise | Accusés refusés entre la rotation chez le fournisseur et le redéploiement | Non |
| `database_url`, `redis_url`, clés S3, DSN GlitchTip | Accès aux services | Redémarrage des tâches | — |
| Phrase de passe pgBackRest (`repo1-cipher-pass`) | Chiffrement des sauvegardes | **Ne se change pas sur un dépôt existant** : nouveau dépôt + nouvelle sauvegarde complète, ancien dépôt gardé 90 jours avec son ancienne phrase | — |

## 4. Étapes

### 4.1 Procédure générique (exemple : JWT)

```bash
# 1. Générer (poste de confiance)
openssl genpkey -algorithm ed25519 -out jwt_v2.key
openssl pkey -in jwt_v2.key -pubout -out jwt_v2.pub
# 2. Créer les secrets versionnés
docker secret create jwt_private_key_v2 jwt_v2.key
docker secret create jwt_public_key_v2 jwt_v2.pub
shred -u jwt_v2.key                 # la copie de référence est dans le coffre
# 3. Basculer api puis worker (mise à jour progressive, rollback automatique en cas d'échec)
for s in assoflow-app_api assoflow-app_worker; do
  docker service update \
    --secret-rm jwt_private_key_v1 --secret-add source=jwt_private_key_v2,target=jwt_private_key \
    --secret-rm jwt_public_key_v1  --secret-add source=jwt_public_key_v2,target=jwt_public_key \
    "$s"
done
# 4. Après vérification (§5) : supprimer l'ancienne version
docker secret rm jwt_private_key_v1 jwt_public_key_v1
```

Autres valeurs : `openssl rand -base64 32` (`FIELD_ENCRYPTION_KEY`, 32 octets), `openssl rand -base64 48`
(`OTP_PEPPER`, `QR_SIGNING_KEY`, secrets de webhook ; ≥ 32 caractères).

**Limite actuelle** : l'API ne charge qu'une clé publique JWT ; pendant `start-first`, l'ancienne et la nouvelle
tâche coexistent quelques secondes et peuvent refuser les jetons l'une de l'autre (401 puis refresh réussi).
Acceptable ; une rotation sans aucun 401 demanderait un `kid` et deux clés publiques (évolution à planifier).

### 4.2 `FIELD_ENCRYPTION_KEY`

Pas d'outil de rechiffrement au sprint 8 (**à développer** : lecture avec l'ancienne clé, réécriture avec la
nouvelle, dans une transaction par utilisateur). En cas de compromission seulement :

1. Basculer la clé (§4.1).
2. Forcer le réenrôlement TOTP (tracé dans le ticket ; exécuté par le propriétaire de la base) :
   ```sql
   UPDATE users SET totp_secret_chiffre = NULL, totp_actif = false, codes_secours_hash = '{}'
    WHERE totp_secret_chiffre IS NOT NULL;
   ```
   À la connexion suivante, la console demande l'activation (`etape: "totp_activation"`).
3. Prévenir les présidents et trésoriers par SMS (« nouvelle configuration de l'application d'authentification
   demandée à la prochaine connexion »).

### 4.3 `OTP_PEPPER`

Basculer (§4.1) hors des heures de pointe ; prévenir les utilisateurs du bureau que leurs **codes de secours**
doivent être régénérés (console, profil). Les OTP en cours sont simplement redemandés.

### 4.4 `QR_SIGNING_KEY`

Décision métier préalable (réimpression des cartes). Basculer (§4.1), puis informer les associations que les cartes
doivent être régénérées depuis la console (`GET /v1/membres/{id}/carte`).

### 4.5 Jetons et secrets des fournisseurs SMS

1. Demander un nouveau jeton au fournisseur (si possible sans révoquer l'ancien).
2. Créer le secret Swarm, mettre à jour api et worker (§4.1), envoyer un SMS de test (OTP sur un numéro de l'équipe).
3. Révoquer l'ancien jeton chez le fournisseur. Pour un secret de webhook : changer côté fournisseur et côté
   AssoFlow dans la même fenêtre, puis contrôler l'arrivée des accusés (`statut = remise`).

## 5. Vérification

- `docker service ps assoflow-app_api` : toutes les tâches `Running` sur la nouvelle version ; `/health/ready` = 200.
- Connexion console (TOTP) et refresh mobile réussis ; envoi d'un OTP de test reçu.
- Aucune hausse durable de `401` ou de `5xx` (Grafana, 15 min).
- L'ancien secret n'est plus monté (`docker service inspect …`), puis supprimé ; coffre à jour (date, auteur).

## 6. Retour arrière

Tant que l'ancien secret Swarm n'est pas supprimé : `docker service update --secret-rm <v2> --secret-add
source=<v1>,target=<cible> <service>` (ou `docker service rollback <service>`). Après un réenrôlement TOTP forcé
(§4.2), pas de retour arrière : les anciens secrets ont été effacés.

## 7. Journal d'exercice

| Date | Secret | Motif | Impact constaté | Opérateur |
| --- | --- | --- | --- | --- |
| _à compléter_ | | | | |
