import os
from pathlib import Path

import yaml


def required_env(name: str) -> str:
    value = os.environ.get(name)
    if not value:
        raise RuntimeError(f"{name} must be set")
    return value


config = yaml.safe_load(Path("/etc/patroni.yml").read_text(encoding="utf-8"))
config["name"] = required_env("PATRONI_NAME")
config["restapi"]["connect_address"] = required_env("PATRONI_RESTAPI_CONNECT_ADDRESS")
config["postgresql"]["connect_address"] = required_env("PATRONI_POSTGRESQL_CONNECT_ADDRESS")
authentication = config["postgresql"].setdefault("authentication", {})
authentication["superuser"] = {
    "username": required_env("POSTGRES_USER"),
    "password": required_env("PATRONI_POSTGRESQL_AUTHENTICATION_SUPERUSER_PASSWORD"),
}
authentication["replication"] = {
    "username": required_env("PATRONI_POSTGRESQL_AUTHENTICATION_REPLICATION_USERNAME"),
    "password": required_env("PATRONI_POSTGRESQL_AUTHENTICATION_REPLICATION_PASSWORD"),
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
