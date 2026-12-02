#!/usr/bin/env python3
"""
Configure un serveur Zabbix 7.0 pour FaceIN via son API (JSON-RPC).

    ZABBIX_URL=http://127.0.0.1:8081 ZABBIX_USER=Admin ZABBIX_PASSWORD=... \\
        python zabbix_setup.py

Étapes (idempotentes) :
1. importe templates/facein_template.yaml (crée ou met à jour) ;
2. crée le groupe d'hôtes « FaceIN » et l'hôte « facein » (agent zabbix-agent:10050),
   lié au template « Template FaceIN Advanced Monitoring » ;
3. crée le tableau de bord global « FaceIN — alertes » (problèmes actifs par gravité
   et liste des problèmes de l'hôte), que les tableaux de bord de template ne
   permettent pas.

Le mot de passe n'est jamais affiché. Bibliothèque standard uniquement.
"""

import json
import os
import sys
import urllib.request

ICI = os.path.dirname(os.path.abspath(__file__))
TEMPLATE = os.path.join(ICI, "..", "templates", "facein_template.yaml")
NOM_TEMPLATE = "Template FaceIN Advanced Monitoring"
HOTE = os.getenv("FACEIN_ZABBIX_HOST", "facein")
AGENT_DNS = os.getenv("FACEIN_ZABBIX_AGENT_DNS", "zabbix-agent")


class Zabbix:
    def __init__(self, url):
        self.url = url.rstrip("/") + "/api_jsonrpc.php"
        self.jeton = None
        self.n = 0

    def appel(self, methode, params):
        self.n += 1
        corps = json.dumps({"jsonrpc": "2.0", "method": methode, "params": params, "id": self.n}).encode()
        entetes = {"Content-Type": "application/json-rpc"}
        if self.jeton:
            entetes["Authorization"] = f"Bearer {self.jeton}"
        requete = urllib.request.Request(self.url, data=corps, headers=entetes, method="POST")
        with urllib.request.urlopen(requete, timeout=60) as reponse:
            resultat = json.loads(reponse.read())
        if "error" in resultat:
            e = resultat["error"]
            raise RuntimeError(f"{methode} : {e.get('message')} {e.get('data')}")
        return resultat["result"]


def importer_template(z):
    with open(TEMPLATE, encoding="utf-8") as f:
        source = f.read()
    regle = {"createMissing": True, "updateExisting": True}
    regle_non_destructive = {"createMissing": True, "updateExisting": True}
    z.appel("configuration.import", {
        "format": "yaml",
        "source": source,
        "rules": {
            "template_groups": regle,
            "templates": regle,
            "items": regle_non_destructive,
            "triggers": regle_non_destructive,
            "discoveryRules": regle_non_destructive,
            "templateDashboards": regle_non_destructive,
            "templateLinkage": {"createMissing": True},
        },
    })
    return z.appel("template.get", {"filter": {"host": [NOM_TEMPLATE]}, "output": ["templateid"]})[0]["templateid"]


def creer_hote(z, templateid):
    groupes = z.appel("hostgroup.get", {"filter": {"name": ["FaceIN"]}, "output": ["groupid"]})
    groupid = groupes[0]["groupid"] if groupes else z.appel("hostgroup.create", {"name": "FaceIN"})["groupids"][0]
    existants = z.appel("host.get", {"filter": {"host": [HOTE]},
                                     "output": ["hostid"], "selectParentTemplates": ["templateid"]})
    if existants:
        hostid = existants[0]["hostid"]
        templates = [{ "templateid": t["templateid"] } for t in existants[0].get("parentTemplates", [])]
        if not any(t["templateid"] == templateid for t in templates):
            templates.append({"templateid": templateid})
            z.appel("host.update", {"hostid": hostid, "templates": templates})
        return hostid, groupid
    hostid = z.appel("host.create", {
        "host": HOTE,
        "name": "FaceIN",
        "groups": [{"groupid": groupid}],
        "templates": [{"templateid": templateid}],
        "interfaces": [{"type": 1, "main": 1, "useip": 0, "ip": "", "dns": AGENT_DNS, "port": "10050"}],
        "tags": [{"tag": "service", "value": "facein"}],
    })["hostids"][0]
    return hostid, groupid


def creer_tableau_alertes(z, hostid, groupid):
    nom = "FaceIN — alertes"
    tableaux = z.appel("dashboard.get", {"filter": {"name": [nom]}, "output": ["dashboardid"]})
    if tableaux:
        return tableaux[0]["dashboardid"]
    # Types de champs de l'API : 2 = groupe d'hôtes, 3 = hôte, 0 = entier
    return z.appel("dashboard.create", {
        "name": nom,
        "display_period": 30,
        "auto_start": 1,
        "pages": [{"widgets": [
            {"type": "problemsbysv", "name": "Problèmes actifs par gravité", "x": 0, "y": 0,
             "width": 72, "height": 3, "fields": [{"type": 2, "name": "groupids.0", "value": groupid}]},
            {"type": "problems", "name": "Alertes actives FaceIN", "x": 0, "y": 3, "width": 72, "height": 10,
             "fields": [{"type": 3, "name": "hostids.0", "value": hostid},
                        {"type": 0, "name": "show_tags", "value": 3}]},
        ]}],
    })


def main():
    url = os.getenv("ZABBIX_URL", "http://127.0.0.1:8081")
    utilisateur = os.getenv("ZABBIX_USER", "Admin")
    mot_de_passe = os.getenv("ZABBIX_PASSWORD")
    if not mot_de_passe:
        print("ZABBIX_PASSWORD est requis (mot de passe du compte Zabbix).", file=sys.stderr)
        return 2
    z = Zabbix(url)
    z.jeton = z.appel("user.login", {"username": utilisateur, "password": mot_de_passe})
    print(f"Connecté à l'API Zabbix {url}")
    templateid = importer_template(z)
    print(f"Template importé : {NOM_TEMPLATE} (id {templateid})")
    hostid, groupid = creer_hote(z, templateid)
    print(f"Hôte « {HOTE} » lié au template (id {hostid}, agent {AGENT_DNS}:10050)")
    creer_tableau_alertes(z, hostid, groupid)
    print("Tableau de bord global « FaceIN — alertes » créé")
    z.appel("user.logout", [])
    return 0


if __name__ == "__main__":
    sys.exit(main())
