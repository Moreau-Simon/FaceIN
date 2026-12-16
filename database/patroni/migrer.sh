#!/bin/sh
# facein-migrer : applique les migrations manquantes de database/migrations/.
#
#   docker compose exec pg-1 facein-migrer            # applique
#   docker compose exec pg-1 facein-migrer --liste    # affiche seulement
#
# Chaque fichier NNN_nom.sql correspond à la version NNN_nom de la table
# schema_migrations : un fichier déjà enregistré est ignoré, les autres sont
# appliqués dans l'ordre. Un nouveau volume les a toutes (01_schema.sql les
# enregistre) : la commande n'y fait rien.
#
# Les migrations sont exécutées par le superutilisateur sous le rôle
# propriétaire du schéma public (facein_owner après la migration 009) : les
# objets créés lui appartiennent et le rôle applicatif reçoit ses droits sur
# les données par les privilèges par défaut. Un fichier dont l'en-tête contient
# « facein-migration: superutilisateur » s'exécute sans changement de rôle
# (création de rôles, transfert de propriété).
#
# À lancer sur le primaire Patroni : la commande s'arrête sur un réplica.
set -eu

DOSSIER="${FACEIN_MIGRATIONS_DIR:-/usr/local/share/facein/migrations}"
APP_DB_USER="${APP_DB_USER:-facein_app}"
OWNER_DB_USER="${OWNER_DB_USER:-facein_owner}"
export PGPASSWORD="${POSTGRES_PASSWORD:?POSTGRES_PASSWORD requis}"

psql_admin() {
  psql --host="${PGHOST:-127.0.0.1}" --port="${PGPORT:-5432}" \
    --username="${POSTGRES_USER:?POSTGRES_USER requis}" \
    --dbname="${POSTGRES_DB:?POSTGRES_DB requis}" \
    --no-psqlrc --quiet --set=ON_ERROR_STOP=1 "$@"
}

liste_seule=false
if [ "${1:-}" = "--liste" ]; then
  liste_seule=true
fi

if [ "$(psql_admin -tAc 'SELECT pg_is_in_recovery()')" = "t" ]; then
  echo "Ce nœud est un réplica : lancer facein-migrer sur le primaire" >&2
  echo "(patronictl -c /tmp/patroni.yml list indique le Leader)." >&2
  exit 1
fi

if [ "$(psql_admin -tAc "SELECT to_regclass('public.schema_migrations') IS NOT NULL")" != "t" ]; then
  echo "Table schema_migrations absente : base non initialisée par 01_schema.sql." >&2
  exit 1
fi

appliquees=0
for fichier in "$DOSSIER"/[0-9][0-9][0-9]_*.sql; do
  [ -e "$fichier" ] || continue
  version="$(basename "$fichier" .sql)"
  if [ "$(psql_admin -tAc "SELECT count(*) FROM schema_migrations WHERE version = '$version'")" != "0" ]; then
    continue
  fi

  if $liste_seule; then
    echo "à appliquer : $version"
    appliquees=$((appliquees + 1))
    continue
  fi

  if head -n 3 "$fichier" | grep -q "facein-migration: superutilisateur"; then
    echo "== $version (superutilisateur)"
    psql_admin --set=app_user="$APP_DB_USER" --set=owner_user="$OWNER_DB_USER" \
      --set=app_password="${APP_DB_PASSWORD:?APP_DB_PASSWORD requis}" --file="$fichier"
  else
    # Propriétaire actuel du schéma : superutilisateur (avant 006),
    # facein_app (006 à 008), puis facein_owner (à partir de 009). Sur un
    # volume antérieur à 006, le schéma appartient au rôle pg_database_owner
    # (défaut de PostgreSQL 15+), qu'on ne peut pas endosser : on prend alors
    # le propriétaire de la base.
    proprietaire="$(psql_admin -tAc "SELECT CASE WHEN n.nspowner = 'pg_database_owner'::regrole THEN d.datdba::regrole ELSE n.nspowner::regrole END::text FROM pg_namespace n, pg_database d WHERE n.nspname = 'public' AND d.datname = current_database()")"
    echo "== $version (rôle $proprietaire)"
    PGOPTIONS="-c role=$proprietaire" psql_admin --file="$fichier"
  fi

  if [ "$(psql_admin -tAc "SELECT count(*) FROM schema_migrations WHERE version = '$version'")" = "0" ]; then
    echo "$version ne s'est pas enregistrée dans schema_migrations : arrêt." >&2
    exit 1
  fi
  appliquees=$((appliquees + 1))
done

if $liste_seule; then
  echo "$appliquees migration(s) en attente."
else
  echo "$appliquees migration(s) appliquée(s)."
fi
