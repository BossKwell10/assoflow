#!/usr/bin/env bash
# =====================================================================================================================
# Test de restauration chronométré (E10-03, docs/09 §1 « Restauration », docs/01 §5, D-009)
# =====================================================================================================================
# Restaure une sauvegarde pgBackRest dans un conteneur PostgreSQL JETABLE, mesure la durée, compte les lignes des
# tables principales, vérifie la chaîne d'audit de chaque tenant et de la plateforme, puis supprime le conteneur.
# Sort en erreur (code ≠ 0) si une vérification échoue ou si la durée dépasse l'objectif RTO.
#
# Ne touche jamais à la base de production : la restauration se fait dans un conteneur neuf, avec
# `archive_mode=off` (le cluster restauré ne pousse aucun WAL dans le dépôt de sauvegarde) et sans réseau d'écoute.
# À exécuter dans un environnement jetable EN CÔTE D'IVOIRE (docs/01 §5, D-002) : les données restaurées sont réelles.
#
# Dépendance : fonction SQL `app_verifier_chaine_audit(p_association uuid)` (migration
# packages/db/migrations/0012_conservation.sql, sprint 8). Une sauvegarde antérieure à cette migration ne la contient
# pas : le script s'arrête alors en erreur (VERIFIER_AUDIT=0 pour passer outre, résultat à consigner).
#
# Variables :
#   PGBACKREST_CONF   (obligatoire) fichier pgbackrest.conf décrivant le dépôt (type, chemin/bucket, clés,
#                     repo1-cipher-pass) ; monté en lecture seule. Secret : jamais dans le dépôt Git.
#   STANZA            stanza pgBackRest (défaut : assoflow)
#   REPO              numéro du dépôt à utiliser (défaut : celui de la configuration)
#   CIBLE_TEMPS       restauration à un instant (PITR), ex. "2026-12-01 10:00:00+00" ; défaut : dernier état archivé
#   SET_SAUVEGARDE    libellé d'une sauvegarde précise (pgbackrest info) ; défaut : la plus récente
#   BASE              base à vérifier (défaut : assoflow)
#   RTO_SECONDES      durée maximale tolérée restauration + rejeu (défaut : 7200 = RTO nœud, D-009)
#   RPO_SECONDES      âge maximal de la dernière écriture restaurée (défaut : 300 = RPO, D-009) ; contrôlé
#                     seulement si VERIFIER_RPO=1 (restauration du dernier état juste après une activité connue)
#   COMPTAGES_MIN     minimums par table, ex. "associations=2,users=10,audit_log=100" (défaut : associations=1,audit_log=1)
#   IMAGE             image PostgreSQL 17 + pgBackRest (défaut : construite depuis Dockerfile.restauration)
#   PLATEFORME_DOCKER options supplémentaires de `docker run` (ex. "--network repo-net" pour joindre le dépôt S3)
#   RAPPORT           fichier de compte rendu (défaut : ./restauration-<date>.txt)
#   GARDER=1          conserve le conteneur pour inspection (à supprimer ensuite : docker rm -f -v <nom>)
#
# Exemple :
#   PGBACKREST_CONF=/etc/assoflow/pgbackrest-restauration.conf infra/backup/test-restauration.sh
# =====================================================================================================================
set -Eeuo pipefail

ICI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
STANZA="${STANZA:-assoflow}"
BASE="${BASE:-assoflow}"
RTO_SECONDES="${RTO_SECONDES:-7200}"
RPO_SECONDES="${RPO_SECONDES:-300}"
VERIFIER_RPO="${VERIFIER_RPO:-0}"
VERIFIER_AUDIT="${VERIFIER_AUDIT:-1}"
COMPTAGES_MIN="${COMPTAGES_MIN:-associations=1,audit_log=1}"
IMAGE="${IMAGE:-assoflow/restauration-pg17:local}"
PGDATA_CONTENEUR="/var/lib/postgresql/restauration"
HORODATAGE="$(date -u +%Y%m%dT%H%M%SZ)"
NOM="assoflow-restauration-${HORODATAGE,,}"
RAPPORT="${RAPPORT:-./restauration-${HORODATAGE}.txt}"
read -r -a OPTIONS_DOCKER <<<"${PLATEFORME_DOCKER:-}"

# Tables principales comptées (docs/02) ; une table absente de la sauvegarde est signalée, pas comptée.
TABLES=(associations users acces_association appareils sessions membres familles campagnes_cotisation echeances
  paiements imputations_paiement mouvements depenses comptes_tresorerie notifications pieces_jointes audit_log)

ECHECS=0
journal() { printf '%s %s\n' "$(date -u +%H:%M:%S)" "$*" | tee -a "$RAPPORT"; }
echec() {
  journal "ÉCHEC : $*"
  ECHECS=$((ECHECS + 1))
}
sql() { docker exec -u postgres "$NOM" psql -X -At -v ON_ERROR_STOP=1 -d "$BASE" -c "$1"; }

nettoyer() {
  local code=$?
  if [[ "${GARDER:-0}" == "1" ]]; then
    journal "Conteneur conservé : $NOM (supprimer : docker rm -f -v $NOM)"
  else
    docker rm -f -v "$NOM" >/dev/null 2>&1 || true
  fi
  exit "$code"
}

# --- Prérequis -------------------------------------------------------------------------------------------------------
if [[ -z "${PGBACKREST_CONF:-}" || ! -r "$PGBACKREST_CONF" ]]; then
  echo "PGBACKREST_CONF doit désigner un pgbackrest.conf lisible (dépôt de sauvegarde)." >&2
  exit 2
fi
command -v docker >/dev/null || {
  echo "docker introuvable." >&2
  exit 2
}
: >"$RAPPORT"
journal "Test de restauration AssoFlow — stanza=${STANZA} cible=${CIBLE_TEMPS:-dernier état} set=${SET_SAUVEGARDE:-dernier}"

if [[ "$IMAGE" == "assoflow/restauration-pg17:local" ]] && ! docker image inspect "$IMAGE" >/dev/null 2>&1; then
  journal "Construction de l'image $IMAGE"
  docker build -q -t "$IMAGE" -f "$ICI/Dockerfile.restauration" "$ICI" >/dev/null
fi

trap nettoyer EXIT
docker run -d --name "$NOM" "${OPTIONS_DOCKER[@]}" \
  -v "$(realpath "$PGBACKREST_CONF")":/etc/pgbackrest/pgbackrest.conf:ro \
  "$IMAGE" sleep infinity >/dev/null
docker exec -u postgres "$NOM" pgbackrest --stanza="$STANZA" ${REPO:+--repo="$REPO"} info | tee -a "$RAPPORT"

# --- Restauration ----------------------------------------------------------------------------------------------------
options_restauration=(--stanza="$STANZA" --pg1-path="$PGDATA_CONTENEUR" --archive-mode=off --log-level-console=info)
[[ -n "${REPO:-}" ]] && options_restauration+=(--repo="$REPO")
[[ -n "${SET_SAUVEGARDE:-}" ]] && options_restauration+=(--set="$SET_SAUVEGARDE")
if [[ -n "${CIBLE_TEMPS:-}" ]]; then
  options_restauration+=(--type=time --target="$CIBLE_TEMPS" --target-action=promote)
fi

T0=$(date +%s)
docker exec -u postgres "$NOM" install -d -m 0700 "$PGDATA_CONTENEUR"
journal "Restauration des fichiers (pgbackrest restore ${options_restauration[*]})"
docker exec -u postgres "$NOM" pgbackrest "${options_restauration[@]}" restore >>"$RAPPORT" 2>&1
T1=$(date +%s)
journal "Fichiers restaurés en $((T1 - T0)) s ; démarrage et rejeu des WAL"

# Aucune écoute réseau (socket local seulement), aucun archivage vers le dépôt de production.
docker exec -u postgres "$NOM" pg_ctl -D "$PGDATA_CONTENEUR" -l "$PGDATA_CONTENEUR/restauration.log" -w -t 600 \
  -o "-c listen_addresses='' -c archive_mode=off -c port=5432" start >/dev/null
for _ in $(seq 1 "$RTO_SECONDES"); do
  [[ "$(sql 'SELECT pg_is_in_recovery()' 2>/dev/null || echo t)" == "f" ]] && break
  sleep 1
done
T2=$(date +%s)
DUREE=$((T2 - T0))
if [[ "$(sql 'SELECT pg_is_in_recovery()')" != "f" ]]; then
  echec "le cluster est toujours en rejeu après ${DUREE} s (voir restauration.log dans le conteneur)"
  exit 1
fi
journal "Base disponible : durée totale ${DUREE} s (fichiers $((T1 - T0)) s, rejeu $((T2 - T1)) s) ; RTO ${RTO_SECONDES} s"
((DUREE <= RTO_SECONDES)) || echec "durée ${DUREE} s > RTO ${RTO_SECONDES} s"

# --- Comptages -------------------------------------------------------------------------------------------------------
journal "Comptages :"
declare -A COMPTE=()
for t in "${TABLES[@]}"; do
  if [[ "$(sql "SELECT to_regclass('public.$t') IS NOT NULL")" == "t" ]]; then
    COMPTE[$t]="$(sql "SELECT count(*) FROM public.$t")"
    journal "  $(printf '%-22s %12s' "$t" "${COMPTE[$t]}")"
  else
    journal "  $(printf '%-22s %12s' "$t" 'absente')"
  fi
done
IFS=',' read -r -a minimums <<<"$COMPTAGES_MIN"
for m in "${minimums[@]}"; do
  table="${m%%=*}"
  min="${m#*=}"
  [[ -n "${COMPTE[$table]:-}" ]] || {
    echec "table $table absente de la sauvegarde"
    continue
  }
  ((COMPTE[$table] >= min)) || echec "$table : ${COMPTE[$table]} ligne(s) < minimum $min"
done
journal "Dernière migration appliquée : $(sql "SELECT coalesce((SELECT max(nom) FROM schema_migrations), 'inconnue')" 2>/dev/null || echo inconnue)"

# --- RPO (indicatif, ou contrôlé si VERIFIER_RPO=1) ------------------------------------------------------------------
AGE="$(sql "SELECT coalesce(extract(epoch FROM now() - max(created_at))::bigint, -1) FROM audit_log")"
journal "Âge de la dernière écriture d'audit restaurée : ${AGE} s (RPO ${RPO_SECONDES} s)"
if [[ "$VERIFIER_RPO" == "1" && -z "${CIBLE_TEMPS:-}" ]] && ((AGE < 0 || AGE > RPO_SECONDES)); then
  echec "dernière écriture restaurée il y a ${AGE} s > RPO ${RPO_SECONDES} s"
fi

# --- Chaîne d'audit (RNF-012, docs/06) --------------------------------------------------------------------------------
if [[ "$VERIFIER_AUDIT" == "1" ]]; then
  if [[ "$(sql "SELECT to_regprocedure('app_verifier_chaine_audit(uuid)') IS NOT NULL")" != "t" ]]; then
    echec "fonction app_verifier_chaine_audit(uuid) absente (sauvegarde antérieure à la migration 0012)"
  else
    # Chaîne plateforme (association NULL) puis chaque association, y compris suspendues et archivées.
    RESULTAT="$(sql "SELECT count(*) || ' chaîne(s), ' || coalesce(sum(v.lignes), 0) || ' ligne(s)'
                       FROM (SELECT NULL::uuid AS id UNION ALL SELECT id FROM associations) s,
                            LATERAL app_verifier_chaine_audit(s.id) v")"
    journal "Chaînes d'audit vérifiées : $RESULTAT"
    RUPTURES="$(sql "SELECT coalesce(s.id::text, 'plateforme') || ' : ligne ' || v.premiere_rupture || ' (' || v.motif || ')'
                       FROM (SELECT NULL::uuid AS id UNION ALL SELECT id FROM associations) s,
                            LATERAL app_verifier_chaine_audit(s.id) v
                      WHERE v.premiere_rupture IS NOT NULL")"
    if [[ -n "$RUPTURES" ]]; then
      while IFS= read -r r; do echec "chaîne d'audit rompue — $r"; done <<<"$RUPTURES"
    else
      journal "Chaînes d'audit intactes."
    fi
  fi
else
  journal "Vérification de la chaîne d'audit DÉSACTIVÉE (VERIFIER_AUDIT=0) : à consigner dans le compte rendu."
fi

# --- Verdict ---------------------------------------------------------------------------------------------------------
if ((ECHECS > 0)); then
  journal "RÉSULTAT : ÉCHEC (${ECHECS} vérification(s)) — durée ${DUREE} s. Compte rendu : $RAPPORT"
  exit 1
fi
journal "RÉSULTAT : SUCCÈS — durée ${DUREE} s ≤ RTO ${RTO_SECONDES} s. Compte rendu : $RAPPORT"
