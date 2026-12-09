#!/usr/bin/env python3
"""
Vérifie l'exposition réseau d'une configuration Docker Compose de FaceIN.

    docker compose -f docker-compose.yml -f docker-compose.monitoring.yml config --format json \\
        | python verifier_exposition.py dev
    docker compose -f docker-compose.yml -f docker-compose.prod.yml config --format json \\
        | python verifier_exposition.py prod

Règles :
- Docker ne publie le port d'un conteneur que s'il est relié à au moins un réseau
  NON interne : un port déclaré sur un service uniquement interne est inopérant ;
- seuls nginx (80/443, plus 8443 hors production pour la démo partenaire, et
  9443 pour l'administration, toujours sur 127.0.0.1) et les deux proxies de
  supervision (127.0.0.1) publient ;
- les seuls réseaux non internes sont reseau-public (nginx) et reseau-supervision
  (proxies) ;
- la passerelle de collecte rejoint exactement les réseaux qu'elle lit ;
- en production : proxies présents, NGINX seul exposé hors loopback, mot de passe de
  supervision fourni à PostgreSQL et à la passerelle.
Code retour 0 si tout est conforme, 1 sinon (erreurs listées).
"""

import json
import sys

PASSERELLE = "monitoring-readonly-proxy"
PORT_ADMIN = 9443
PROXIES = ("docker-proxy", PASSERELLE)
RESEAUX_PUBLICS = {"reseau-public": {"nginx"}, "reseau-supervision": set(PROXIES)}
RESEAUX_PASSERELLE = {"reseau-supervision", "reseau-api", "reseau-noeuds", "reseau-patroni",
                      "reseau-base-client", "reseau-entree"}
RESEAUX_ATTENDUS = {
    "api": {"reseau-api", "reseau-noeuds", "reseau-base-client"},
    "api-2": {"reseau-api", "reseau-noeuds", "reseau-base-client"},
    "node-a": {"reseau-noeuds"}, "node-b": {"reseau-noeuds"}, "node-c": {"reseau-noeuds"},
    "haproxy": {"reseau-base-client", "reseau-postgres"},
    "pg-1": {"reseau-postgres", "reseau-patroni"}, "pg-2": {"reseau-postgres", "reseau-patroni"},
    "pg-3": {"reseau-postgres", "reseau-patroni"},
    "etcd-1": {"reseau-patroni"}, "etcd-2": {"reseau-patroni"}, "etcd-3": {"reseau-patroni"},
    "nginx": {"reseau-entree", "reseau-public"},
    "pg-backup": {"reseau-postgres"},
}


def ports(service):
    return [(p.get("host_ip") or "", str(p.get("published")), int(p.get("target")))
            for p in service.get("ports", [])]


def verifier(configuration, mode):
    services = configuration["services"]
    reseaux = configuration.get("networks", {})
    erreurs = []

    def interne(nom):
        return bool(reseaux.get(nom, {}).get("internal"))

    for nom, service in services.items():
        if ports(service) and all(interne(r) for r in service.get("networks", {})):
            erreurs.append(f"{nom} publie un port mais n'est relié qu'à des réseaux internes : "
                           "Docker ne le publiera pas")
        if ports(service) and nom not in ("nginx",) + PROXIES:
            erreurs.append(f"{nom} : publication de port interdite (seuls nginx et les proxies)")

    for reseau, definition in reseaux.items():
        if definition.get("internal"):
            continue
        autorises = RESEAUX_PUBLICS.get(reseau)
        if autorises is None:
            erreurs.append(f"réseau {reseau} non interne non autorisé")
            continue
        for nom, service in services.items():
            if reseau in service.get("networks", {}) and nom not in autorises:
                erreurs.append(f"{nom} ne doit pas rejoindre le réseau non interne {reseau}")

    for nom, attendus in RESEAUX_ATTENDUS.items():
        if nom in services:
            manquants = attendus - set(services[nom].get("networks", {}))
            if manquants:
                erreurs.append(f"{nom} ne joint pas {sorted(manquants)}")

    for proxy in PROXIES:
        if proxy not in services:
            if mode == "prod":
                erreurs.append(f"{proxy} absent de la production")
            continue
        if any(ip != "127.0.0.1" for ip, _, _ in ports(services[proxy])):
            erreurs.append(f"{proxy} doit être publié uniquement sur 127.0.0.1")
    if "docker-proxy" in services:
        if set(services["docker-proxy"].get("networks", {})) != {"reseau-supervision"}:
            erreurs.append("docker-proxy doit rester sur le seul réseau de supervision")
        sources = [v.get("source", "") for v in services["docker-proxy"].get("volumes", [])]
        if any(s.endswith(".key") or "privkey" in s for s in sources):
            erreurs.append("clé privée montée dans docker-proxy")
    if PASSERELLE in services:
        if set(services[PASSERELLE].get("networks", {})) != RESEAUX_PASSERELLE:
            erreurs.append(f"{PASSERELLE} doit joindre exactement {sorted(RESEAUX_PASSERELLE)}")
        if ports(services[PASSERELLE]) != [("127.0.0.1", "18111", 8000)]:
            erreurs.append(f"{PASSERELLE} doit être publié uniquement sur 127.0.0.1:18111")

    nginx = sorted(ports(services.get("nginx", {})))
    # Port d'administration (backoffice, /api/admin) : jamais hors boucle locale.
    admin = [p for p in nginx if p[2] == PORT_ADMIN]
    if admin != [("127.0.0.1", str(PORT_ADMIN), PORT_ADMIN)]:
        erreurs.append(f"nginx doit publier l'administration ({PORT_ADMIN}) "
                       f"uniquement sur 127.0.0.1:{PORT_ADMIN} : {admin}")
    nginx = [p for p in nginx if p[2] != PORT_ADMIN]
    if mode == "prod":
        if nginx != [("", "443", 443), ("", "80", 80)]:
            erreurs.append(f"nginx doit publier uniquement 80 et 443 en production : {nginx}")
        for nom in ("pg-1", "pg-2", "pg-3", PASSERELLE):
            if not (services.get(nom, {}).get("environment") or {}).get("MONITORING_DB_PASSWORD"):
                erreurs.append(f"{nom} sans MONITORING_DB_PASSWORD")
    elif any(ip != "127.0.0.1" for ip, _, _ in nginx):
        erreurs.append("nginx doit être publié sur 127.0.0.1 hors production")
    return erreurs


def main(argv):
    if len(argv) != 2 or argv[1] not in ("dev", "prod"):
        print("usage : verifier_exposition.py dev|prod < configuration.json", file=sys.stderr)
        return 2
    erreurs = verifier(json.load(sys.stdin), argv[1])
    for erreur in erreurs:
        print(f"::error::{erreur}")
    if not erreurs:
        print(f"Exposition réseau conforme ({argv[1]}).")
    return 1 if erreurs else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
