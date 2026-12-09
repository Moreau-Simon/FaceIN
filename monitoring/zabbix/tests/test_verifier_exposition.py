"""Tests du contrôle d'exposition réseau Compose (scripts/verifier_exposition.py)."""

import copy
import json
import os
import shutil
import subprocess
import sys

import pytest

ICI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(ICI), "scripts"))
import verifier_exposition as ve  # noqa: E402

RACINE = os.path.dirname(os.path.dirname(os.path.dirname(ICI)))


def _port(cible, publie, ip=""):
    return {"target": cible, "published": str(publie), "host_ip": ip, "protocol": "tcp"}


def _configuration(mode="dev"):
    """Configuration minimale conforme, dans la forme de `docker compose config --format json`."""
    ip_nginx = "" if mode == "prod" else "127.0.0.1"
    services = {nom: {"networks": {r: None for r in reseaux}}
                for nom, reseaux in ve.RESEAUX_ATTENDUS.items()}
    services["nginx"]["ports"] = [_port(80, 80, ip_nginx), _port(443, 443, ip_nginx),
                                  _port(9443, 9443, "127.0.0.1")]
    services["docker-proxy"] = {"networks": {"reseau-supervision": None},
                                "ports": [_port(2375, 2375, "127.0.0.1")],
                                "volumes": [{"source": "/var/run/docker.sock"}]}
    services[ve.PASSERELLE] = {"networks": {r: None for r in ve.RESEAUX_PASSERELLE},
                               "ports": [_port(8000, 18111, "127.0.0.1")],
                               "environment": {"MONITORING_DB_PASSWORD": "x"}}
    for nom in ("pg-1", "pg-2", "pg-3"):
        services[nom]["environment"] = {"MONITORING_DB_PASSWORD": "x"}
    reseaux = {r: {"internal": True} for s in services.values() for r in s["networks"]}
    reseaux["reseau-public"] = {}
    reseaux["reseau-supervision"] = {}
    return {"services": services, "networks": reseaux}


@pytest.mark.parametrize("mode", ["dev", "prod"])
def test_configuration_conforme(mode):
    assert ve.verifier(_configuration(mode), mode) == []


def test_port_sur_reseaux_internes_seulement_detecte():
    """Cas de fb20975 : reseau-entree interne, NGINX n'est plus publié."""
    conf = _configuration()
    del conf["services"]["nginx"]["networks"]["reseau-public"]
    erreurs = ve.verifier(conf, "dev")
    assert any("nginx publie un port" in e for e in erreurs)


def test_publication_hors_nginx_et_proxies_refusee():
    conf = _configuration()
    conf["services"]["haproxy"]["ports"] = [_port(5000, 5000, "127.0.0.1")]
    conf["services"]["haproxy"]["networks"]["reseau-public"] = None
    erreurs = ve.verifier(conf, "dev")
    assert any("haproxy : publication de port interdite" in e for e in erreurs)
    assert any("haproxy ne doit pas rejoindre" in e for e in erreurs)


def test_reseau_non_interne_inconnu_refuse():
    conf = _configuration()
    conf["networks"]["reseau-pub-noeuds"] = {}
    assert any("reseau-pub-noeuds non interne" in e for e in ve.verifier(conf, "dev"))


def test_passerelle_reseaux_et_port_exacts():
    conf = _configuration()
    del conf["services"][ve.PASSERELLE]["networks"]["reseau-patroni"]
    conf["services"][ve.PASSERELLE]["ports"] = [_port(8000, 18111)]
    erreurs = ve.verifier(conf, "dev")
    assert any("doit joindre exactement" in e for e in erreurs)
    assert any("uniquement sur 127.0.0.1:18111" in e for e in erreurs)


def test_docker_proxy_isole_et_sans_cle():
    conf = _configuration()
    conf["services"]["docker-proxy"]["networks"]["reseau-api"] = None
    conf["services"]["docker-proxy"]["volumes"].append({"source": "/opt/certs/nginx/privkey.pem"})
    erreurs = ve.verifier(conf, "dev")
    assert any("seul réseau de supervision" in e for e in erreurs)
    assert any("clé privée" in e for e in erreurs)


def test_production_exigences():
    conf = _configuration("prod")
    del conf["services"]["docker-proxy"]
    conf["services"]["nginx"]["ports"].append(_port(8080, 8080))
    conf["services"]["pg-2"]["environment"] = {"MONITORING_DB_PASSWORD": ""}
    erreurs = ve.verifier(conf, "prod")
    assert any("docker-proxy absent" in e for e in erreurs)
    assert any("uniquement 80 et 443" in e for e in erreurs)
    assert any("pg-2 sans MONITORING_DB_PASSWORD" in e for e in erreurs)


@pytest.mark.parametrize("mode", ["dev", "prod"])
def test_port_admin_hors_loopback_refuse(mode):
    conf = _configuration(mode)
    conf["services"]["nginx"]["ports"][-1] = _port(9443, 9443)
    assert any("administration (9443)" in e for e in ve.verifier(conf, mode))


@pytest.mark.parametrize("mode", ["dev", "prod"])
def test_port_admin_absent_refuse(mode):
    conf = _configuration(mode)
    conf["services"]["nginx"]["ports"].pop()
    assert any("administration (9443)" in e for e in ve.verifier(conf, mode))


def test_dev_nginx_hors_loopback_refuse():
    conf = _configuration("prod")
    assert any("127.0.0.1 hors production" in e for e in ve.verifier(conf, "dev"))


def test_service_qui_perd_un_reseau_detecte():
    conf = _configuration()
    del conf["services"]["api"]["networks"]["reseau-base-client"]
    assert any("api ne joint pas" in e for e in ve.verifier(copy.deepcopy(conf), "dev"))


def test_main_usage_et_code_retour(monkeypatch, capsys):
    assert ve.main(["x"]) == 2
    monkeypatch.setattr(sys, "stdin", __import__("io").StringIO(json.dumps(_configuration())))
    assert ve.main(["x", "dev"]) == 0
    assert "conforme" in capsys.readouterr().out


@pytest.mark.skipif(shutil.which("docker") is None, reason="docker compose indisponible")
@pytest.mark.parametrize("mode, fichiers", [
    ("dev", ["docker-compose.yml", "docker-compose.monitoring.yml"]),
    ("prod", ["docker-compose.yml", "docker-compose.prod.yml"]),
])
def test_fichiers_compose_du_depot(mode, fichiers):
    env = dict(os.environ, POSTGRES_PASSWORD="x", REPLICATION_PASSWORD="x", APP_DB_PASSWORD="x",
               FACEIN_CHALLENGE_SECRET="x" * 32, MONITORING_DB_PASSWORD="x",
               JWT_SECRET_KEY="x", WEBAUTHN_RP_ID="x", WEBAUTHN_ORIGINS="https://x",
               POSTGRES_USER="x", POSTGRES_DB="x")
    commande = ["docker", "compose"] + [a for f in fichiers for a in ("-f", f)] + \
        ["config", "--format", "json"]
    sortie = subprocess.run(commande, cwd=RACINE, env=env, capture_output=True, text=True)
    if sortie.returncode != 0:
        pytest.skip(f"docker compose config impossible : {sortie.stderr[:200]}")
    assert ve.verifier(json.loads(sortie.stdout), mode) == []
