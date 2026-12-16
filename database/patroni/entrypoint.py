import os
import shutil
from pathlib import Path

import yaml


def required_env(name: str) -> str:
    value = os.environ.get(name)
    if not value:
        raise RuntimeError(f"{name} must be set")
    return value


# TLS (audit M2) : copie des certificats montés en lecture seule vers un dossier
# privé ; PostgreSQL refuse une clé privée lisible par d'autres que son propriétaire.
SOURCE_TLS = Path(os.environ.get("FACEIN_TLS_DIR", "/certs"))
DOSSIER_TLS = Path("/tmp/facein-tls")
DOSSIER_TLS.mkdir(mode=0o700, exist_ok=True)
for nom in ("server.crt", "server.key", "ca.crt"):
    source = SOURCE_TLS / nom
    if not source.is_file():
        raise RuntimeError(f"{source} absent : générer les certificats (scripts/creation_cert_db.sh)")
    cible = DOSSIER_TLS / nom
    shutil.copyfile(source, cible)
    cible.chmod(0o600)

config = yaml.safe_load(Path("/etc/patroni.yml").read_text(encoding="utf-8"))
config["name"] = required_env("PATRONI_NAME")
config["restapi"]["connect_address"] = required_env("PATRONI_RESTAPI_CONNECT_ADDRESS")
config["postgresql"]["connect_address"] = required_env("PATRONI_POSTGRESQL_CONNECT_ADDRESS")
authentication = config["postgresql"].setdefault("authentication", {})
# Connexions de Patroni (réplication, pg_rewind, contrôles) : TLS avec
# vérification de l'autorité de la base.
tls_client = {"sslmode": "verify-ca", "sslrootcert": str(DOSSIER_TLS / "ca.crt")}
authentication["superuser"] = {
    "username": required_env("POSTGRES_USER"),
    "password": required_env("PATRONI_POSTGRESQL_AUTHENTICATION_SUPERUSER_PASSWORD"),
    **tls_client,
}
authentication["replication"] = {
    "username": required_env("PATRONI_POSTGRESQL_AUTHENTICATION_REPLICATION_USERNAME"),
    "password": required_env("PATRONI_POSTGRESQL_AUTHENTICATION_REPLICATION_PASSWORD"),
    **tls_client,
}

# etcd avec authentification (service etcd-auth, audit R3) : utilisateur
# « patroni » limité au namespace /service/.
config["etcd3"]["username"] = os.environ.get("ETCD_PATRONI_USERNAME", "patroni")
config["etcd3"]["password"] = required_env("ETCD_PATRONI_PASSWORD")
# API REST : les méthodes qui modifient le cluster (switchover, restart,
# reinitialize, config) exigent ce compte ; les GET (santé, rôle) restent libres
# pour HAProxy et la supervision.
config["restapi"]["authentication"] = {
    "username": os.environ.get("PATRONI_RESTAPI_USERNAME", "patroni-admin"),
    "password": required_env("PATRONI_RESTAPI_PASSWORD"),
}

config_path = Path("/tmp/patroni.yml")
config_path.write_text(yaml.safe_dump(config, sort_keys=False), encoding="utf-8")
config_path.chmod(0o600)
os.execvp("patroni", ["patroni", str(config_path)])
