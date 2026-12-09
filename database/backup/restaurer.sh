#!/bin/bash
# ==============================================================================
# Restauration d'une sauvegarde produite par facein-sauvegarde (database/README.md)
#
#   docker compose stop api api-2
#   docker compose run --rm --entrypoint facein-restaurer pg-backup /backups/facein_<date>.dump
#   docker compose start api api-2
#
# Vérifie l'empreinte SHA-256, puis restaure dans POSTGRES_DB sur le leader
# Patroni (HAProxy, port 5000) en une seule transaction : en cas d'erreur, la
# base reste dans son état précédent. Les objets existants sont remplacés
# (--clean --if-exists). Les réplicas suivent par la réplication Patroni.
# « --oui » saute la confirmation (scripts, tests).
# ==============================================================================
set -euo pipefail

# Lancé en root (service pg-backup) : la restauration se fait sous postgres,
# propriétaire des sauvegardes.
if [ "$(id -u)" = "0" ]; then
    HOME=/var/lib/postgresql exec setpriv --reuid=postgres --regid=postgres --init-groups "$0" "$@"
fi

FICHIER="${1:?usage : facein-restaurer <fichier.dump> [--oui]}"
export PGHOST="${PGHOST:-haproxy}"
export PGPORT="${PGPORT:-5000}"
export PGUSER="${POSTGRES_USER:?POSTGRES_USER requis}"
export PGPASSWORD="${POSTGRES_PASSWORD:?POSTGRES_PASSWORD requis}"
export PGDATABASE="${POSTGRES_DB:-facein}"
export PGCONNECT_TIMEOUT=10

[ -f "${FICHIER}" ] || { echo "Fichier introuvable : ${FICHIER}" >&2; exit 1; }
if [ -f "${FICHIER}.sha256" ]; then
    (cd "$(dirname "${FICHIER}")" && sha256sum --check --quiet "$(basename "${FICHIER}").sha256") \
        || { echo "Empreinte SHA-256 invalide : fichier altéré." >&2; exit 1; }
    echo "Empreinte SHA-256 vérifiée."
else
    echo "Attention : pas de ${FICHIER}.sha256, intégrité non vérifiée." >&2
fi

if [ "${2:-}" != "--oui" ]; then
    echo "La base ${PGDATABASE} (${PGHOST}:${PGPORT}) va être REMPLACÉE par $(basename "${FICHIER}")."
    read -r -p "Taper « restaurer » pour confirmer : " reponse
    [ "${reponse}" = "restaurer" ] || { echo "Annulé."; exit 1; }
fi

pg_restore --clean --if-exists --single-transaction --exit-on-error \
    --no-password --dbname="${PGDATABASE}" "${FICHIER}"
echo "Restauration terminée : $(basename "${FICHIER}") → ${PGDATABASE}."
