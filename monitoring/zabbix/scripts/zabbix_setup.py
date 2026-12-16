#!/usr/bin/env python3
"""
Configure un serveur Zabbix 7.0 pour FaceIN via son API (JSON-RPC).

    ZABBIX_URL=https://zabbix.example.org FACEIN_ZABBIX_HOST=vm1 \\
        FACEIN_ZABBIX_AGENT_IP=10.0.0.10 \\
        ZABBIX_TLS_PSK_IDENTITY=facein-vm1 ZABBIX_TLS_PSK_FILE=/etc/zabbix/facein.psk \\
        ZABBIX_USER=Admin ZABBIX_PASSWORD=... \\
        python zabbix_setup.py

Étapes (idempotentes) :
1. importe templates/facein_template.yaml (crée ou met à jour) ;
2. lie le template à l'hôte technique indiqué, corrige son interface agent si
   FACEIN_ZABBIX_AGENT_IP / FACEIN_ZABBIX_AGENT_DNS est fourni, applique le PSK
   si ZABBIX_TLS_PSK_IDENTITY et ZABBIX_TLS_PSK_FILE sont fournis ;
3. crée ou met à jour le tableau de bord « FaceIN - alertes » (privé par défaut ; problèmes
   actifs par gravité et liste des problèmes de l'hôte), que les tableaux de bord
   de template ne permettent pas. Le propriétaire peut être fixé avec
   FACEIN_ZABBIX_DASHBOARD_OWNER (nom d'utilisateur Zabbix réel).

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
UTILISATEUR_API = os.getenv("ZABBIX_USER", "Admin")
AGENT_DNS = os.getenv("FACEIN_ZABBIX_AGENT_DNS")
AGENT_IP = os.getenv("FACEIN_ZABBIX_AGENT_IP")
PSK_IDENTITY = os.getenv("ZABBIX_TLS_PSK_IDENTITY", "").strip()
PSK_FILE = os.getenv("ZABBIX_TLS_PSK_FILE", "").strip()
PROPRIETAIRE_TABLEAU = os.getenv("FACEIN_ZABBIX_DASHBOARD_OWNER", "").strip()


def interface_agent(interfaceid=None):
    """Interface de l'agent natif VM1 : IP prioritaire, sinon DNS."""
    iface = {"type": 1, "main": 1, "useip": 1, "ip": AGENT_IP, "dns": "", "port": "10050"} \
        if AGENT_IP else \
        {"type": 1, "main": 1, "useip": 0, "ip": "", "dns": AGENT_DNS, "port": "10050"}
    if interfaceid:
        iface["interfaceid"] = interfaceid
    return iface


def champs_tls():
    """Champs PSK Zabbix (2 = PSK pour tls_connect et tls_accept), sans clé dans le dépôt."""
    if not PSK_IDENTITY and not PSK_FILE:
        return {}
    if not PSK_IDENTITY or not PSK_FILE:
        raise ValueError("ZABBIX_TLS_PSK_IDENTITY et ZABBIX_TLS_PSK_FILE doivent être fournis ensemble.")
    with open(PSK_FILE, encoding="utf-8") as flux:
        psk = flux.read().strip()
    if not psk:
        raise ValueError(f"Fichier PSK vide : {PSK_FILE}")
    return {"tls_connect": 2, "tls_accept": 2,
            "tls_psk_identity": PSK_IDENTITY, "tls_psk": psk}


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
    # deleteMissing ne s'applique qu'aux éléments DU TEMPLATE importé : un item,
    # déclencheur, règle LLD ou tableau de template retiré du YAML est supprimé du
    # template (sinon il resterait actif sur les hôtes liés). Les éléments propres à
    # l'hôte, ses autres templates et les tableaux de bord globaux ne sont pas touchés.
    regle_synchronisee = {"createMissing": True, "updateExisting": True, "deleteMissing": True}
    z.appel("configuration.import", {
        "format": "yaml",
        "source": source,
        "rules": {
            "template_groups": regle,
            "templates": regle,
            "items": regle_synchronisee,
            "triggers": regle_synchronisee,
            "discoveryRules": regle_synchronisee,
            "templateDashboards": regle_synchronisee,
            "templateLinkage": {"createMissing": True},
        },
    })
    return z.appel("template.get", {"filter": {"host": [NOM_TEMPLATE]}, "output": ["templateid"]})[0]["templateid"]


def creer_hote(z, templateid):
    existants = z.appel("host.get", {
        "filter": {"host": [HOTE]},
        "output": ["hostid"],
        "selectParentTemplates": ["templateid"],
        "selectGroups": ["groupid"],
        "selectInterfaces": "extend",
    })
    if not existants and not (AGENT_IP or AGENT_DNS):
        raise RuntimeError(
            "L'hôte Zabbix n'existe pas ; définir FACEIN_ZABBIX_AGENT_IP "
            "(ou FACEIN_ZABBIX_AGENT_DNS) avec l'adresse de VM1."
        )
    groupes = z.appel("hostgroup.get", {"filter": {"name": ["FaceIN"]}, "output": ["groupid"]})
    groupid = groupes[0]["groupid"] if groupes else z.appel("hostgroup.create", {"name": "FaceIN"})["groupids"][0]

    if existants:
        hostid = existants[0]["hostid"]
        templates = [{"templateid": t["templateid"]} for t in existants[0].get("parentTemplates", [])]
        groupes_hote = [{"groupid": g["groupid"]} for g in existants[0].get("groups", [])]
        champs = {}
        if not any(t["templateid"] == templateid for t in templates):
            templates.append({"templateid": templateid})
            champs["templates"] = templates
        if not any(g["groupid"] == groupid for g in groupes_hote):
            groupes_hote.append({"groupid": groupid})
            champs["groups"] = groupes_hote
        if AGENT_IP or AGENT_DNS:
            # Conserver les autres interfaces (SNMP, IPMI...) et ne remplacer que
            # l'interface agent principale de l'hôte technique existant.
            interfaces = []
            agent_vu = False
            for iface in existants[0].get("interfaces", []):
                if str(iface.get("type")) == "1" and int(iface.get("main", 0)) == 1:
                    interfaces.append(interface_agent(iface["interfaceid"]))
                    agent_vu = True
                else:
                    # Recopier tous les champs modifiables (SNMP/IPMI/JMX) sans
                    # les champs calculés par le serveur.
                    interfaces.append({
                        cle: valeur for cle, valeur in iface.items()
                        if cle not in {"hostid", "available", "error", "errors_from", "disable_until"}
                    })
            if not agent_vu:
                interfaces.append(interface_agent())
            champs["interfaces"] = interfaces
        champs.update(champs_tls())
        if champs:
            z.appel("host.update", {"hostid": hostid, **champs})
        return hostid, groupid

    champs_creation = {
        "host": HOTE,
        "name": "FaceIN",
        "groups": [{"groupid": groupid}],
        "templates": [{"templateid": templateid}],
        "interfaces": [interface_agent()],
        "tags": [{"tag": "service", "value": "facein"}],
    }
    champs_creation.update(champs_tls())
    hostid = z.appel("host.create", champs_creation)["hostids"][0]
    return hostid, groupid


def id_utilisateur(z, nom):
    """Résout le nom du propriétaire du tableau de bord ; None si non configuré."""
    if not nom:
        return None
    utilisateurs = z.appel("user.get", {"filter": {"username": [nom]}, "output": ["userid"]})
    if not utilisateurs:
        raise RuntimeError(f"Utilisateur Zabbix introuvable : {nom}")
    return utilisateurs[0]["userid"]


def visibilite_tableau():
    valeur = os.getenv("FACEIN_ZABBIX_DASHBOARD_PUBLIC", "preserve").strip().lower()
    if valeur == "preserve":
        return None
    if valeur == "1":
        return 0
    if valeur == "0":
        return 1
    raise ValueError("FACEIN_ZABBIX_DASHBOARD_PUBLIC doit valoir preserve, 0 ou 1.")


def creer_tableau_alertes(z, hostid, groupid):
    nom = "FaceIN - alertes"
    nom_proprietaire = PROPRIETAIRE_TABLEAU or UTILISATEUR_API
    proprietaire = id_utilisateur(z, nom_proprietaire)
    private = visibilite_tableau()
    tableaux = z.appel("dashboard.get", {
        "filter": {"name": [nom]},
        "output": ["dashboardid", "private", "userid"],
    })
    tableau = next(
        (t for t in tableaux if str(t.get("userid")) == str(proprietaire)),
        None,
    )
    champs = {}
    if private is not None:
        champs["private"] = private
    if proprietaire:
        if PROPRIETAIRE_TABLEAU:
            champs["userid"] = proprietaire
    if tableau:
        if not champs:
            etat = "public" if int(tableau.get("private", 1)) == 0 else "privé"
            return tableau["dashboardid"], f"conservé ({etat})"
        etat = "public" if private == 0 else "privé" if private == 1 else "visibilité conservée"
        z.appel("dashboard.update", {"dashboardid": tableau["dashboardid"], **champs})
        return tableau["dashboardid"], f"mis à jour ({etat})"
    # Types de champs de l'API : 2 = groupe d'hôtes, 3 = hôte, 0 = entier
    champs.update({
        "name": nom,
        "private": 1 if private is None else private,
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
    etat = "public" if champs["private"] == 0 else "privé"
    return z.appel("dashboard.create", champs)["dashboardids"][0], f"créé ({etat})"


def main():
    url = os.getenv("ZABBIX_URL")
    utilisateur = UTILISATEUR_API
    mot_de_passe = os.getenv("ZABBIX_PASSWORD")
    if not url:
        print("ZABBIX_URL est requis (URL de base du serveur Zabbix).", file=sys.stderr)
        return 2
    if not mot_de_passe:
        print("ZABBIX_PASSWORD est requis (mot de passe du compte Zabbix).", file=sys.stderr)
        return 2
    z = Zabbix(url)
    z.jeton = z.appel("user.login", {"username": utilisateur, "password": mot_de_passe})
    print(f"Connecté à l'API Zabbix {url}")
    templateid = importer_template(z)
    print(f"Template importé : {NOM_TEMPLATE} (id {templateid})")
    hostid, groupid = creer_hote(z, templateid)
    print(f"Hôte « {HOTE} » lié au template (id {hostid})")
    dashboardid, etat = creer_tableau_alertes(z, hostid, groupid)
    print(f"Tableau de bord « FaceIN - alertes » {etat} (id {dashboardid})")
    z.appel("user.logout", [])
    return 0


if __name__ == "__main__":
    sys.exit(main())
