#!/bin/bash
# ==============================================================================
# Sauvegarde planifiée de la base FaceIN (service pg-backup de docker-compose.yml)
#
# Toutes les FACEIN_BACKUP_INTERVAL_SECONDS secondes, pg_dump (format custom,
# compressé) de POSTGRES_DB sur le leader Patroni, joint via HAProxy (port 5000).
# Chaque fichier est vérifié (pg_restore --list) puis accompagné de son empreinte
# SHA-256 avant d'apparaître sous son nom définitif : un fichier .dump présent
# est donc toujours complet.
#
# Rétention : les sauvegardes de plus de FACEIN_BACKUP_RETENTION_DAYS jours sont
# supprimées, mais les FACEIN_BACKUP_KEEP_MIN plus récentes sont toujours gardées.
#
#   facein-sauvegarde              boucle (service)
#   facein-sauvegarde --une-fois   une sauvegarde puis sortie (test, avant mise à jour)
#
# Les rôles PostgreSQL (mots de passe compris) ne sont PAS sauvegardés : ils sont
# recréés par le bootstrap Patroni à partir du .env (database/README.md).
# ==============================================================================
set -euo pipefail

DOSSIER="${FACEIN_BACKUP_DIR:-/backups}"

# Démarré en root (service pg-backup, « user: 0:0 ») : un dossier monté que
# Docker crée lui-même appartient à root et n'est pas inscriptible par postgres.
# On l'attribue à postgres, puis on abandonne les droits root pour tout le reste.
if [ "$(id -u)" = "0" ]; then
    chown postgres:postgres "${DOSSIER}"
    chmod 700 "${DOSSIER}"
    HOME=/var/lib/postgresql exec setpriv --reuid=postgres --regid=postgres --init-groups "$0" "$@"
fi

INTERVALLE="${FACEIN_BACKUP_INTERVAL_SECONDS:-21600}"
RETENTION_JOURS="${FACEIN_BACKUP_RETENTION_DAYS:-7}"
GARDER_MIN="${FACEIN_BACKUP_KEEP_MIN:-3}"
export PGHOST="${PGHOST:-haproxy}"
export PGPORT="${PGPORT:-5000}"
export PGUSER="${POSTGRES_USER:?POSTGRES_USER requis}"
export PGPASSWORD="${POSTGRES_PASSWORD:?POSTGRES_PASSWORD requis}"
export PGDATABASE="${POSTGRES_DB:-facein}"
export PGCONNECT_TIMEOUT=10

journal() { echo "[$(date -u +%Y-%m-%dT%H:%M:%SZ)] [sauvegarde] $*"; }

sauvegarder() {
    local horodatage nom partiel
    horodatage="$(date -u +%Y%m%dT%H%M%SZ)"
    nom="${PGDATABASE}_${horodatage}.dump"
    partiel="${DOSSIER}/.${nom}.partiel"

    journal "pg_dump de ${PGDATABASE} via ${PGHOST}:${PGPORT}…"
    if ! pg_dump --format=custom --compress=6 --no-password --file="${partiel}"; then
        rm -f -- "${partiel}"
        journal "ÉCHEC de pg_dump"
        return 1
    fi
    # Archive lisible (table des matières complète)
    if ! pg_restore --list "${partiel}" > /dev/null; then
        rm -f -- "${partiel}"
        journal "ÉCHEC : archive illisible"
        return 1
    fi
    local empreinte
    empreinte="$(sha256sum "${partiel}" | cut -d' ' -f1)"
    echo "${empreinte}  ${nom}" > "${DOSSIER}/${nom}.sha256"
    mv -- "${partiel}" "${DOSSIER}/${nom}"
    journal "OK : ${nom} ($(du -h "${DOSSIER}/${nom}" | cut -f1))"
}

purger() {
    # Les GARDER_MIN plus récentes sont conservées quel que soit leur âge.
    local recentes fichier
    recentes="$(find "${DOSSIER}" -maxdepth 1 -name '*.dump' -printf '%T@ %p\n' \
        | sort -rn | head -n "${GARDER_MIN}" | cut -d' ' -f2-)"
    while IFS= read -r fichier; do
        [ -n "${fichier}" ] || continue
        if ! grep -qxF -- "${fichier}" <<< "${recentes}"; then
            rm -f -- "${fichier}" "${fichier}.sha256"
            journal "Supprimée (rétention ${RETENTION_JOURS} j) : $(basename "${fichier}")"
        fi
    done < <(find "${DOSSIER}" -maxdepth 1 -name '*.dump' -mmin "+$((RETENTION_JOURS * 1440))")
    # Fichiers partiels d'une sauvegarde interrompue
    find "${DOSSIER}" -maxdepth 1 -name '.*.partiel' -mmin +60 -delete || true
}

if [ ! -w "${DOSSIER}" ]; then
    journal "ERREUR : ${DOSSIER} n'est pas accessible en écriture (uid $(id -u)). Voir database/README.md."
    exit 1
fi
umask 077

if [ "${1:-}" = "--une-fois" ]; then
    sauvegarder
    purger
    exit 0
fi

journal "Démarrage : toutes les ${INTERVALLE} s, rétention ${RETENTION_JOURS} j (au moins ${GARDER_MIN} gardées)."
while true; do
    if sauvegarder; then
        purger
        sleep "${INTERVALLE}"
    else
        journal "Nouvelle tentative dans 300 s"
        sleep 300
    fi
done
