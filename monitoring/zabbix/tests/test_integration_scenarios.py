"""Tests locaux des protections utilisées par les scénarios destructifs."""

import os
import sys

import pytest

sys.path.insert(
    0,
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "integration"),
)
import scenarios  # noqa: E402


class FauxAPI:
    def __init__(self, macros):
        self.macros = list(macros)

    def appel(self, methode, params):
        if methode == "usermacro.get":
            return [dict(m) for m in self.macros if m["macro"] == params["filter"]["macro"]]
        if methode == "usermacro.update":
            for macro in self.macros:
                if macro["hostmacroid"] == params["hostmacroid"]:
                    macro["value"] = params["value"]
            return {"hostmacroids": [params["hostmacroid"]]}
        if methode == "usermacro.create":
            macro = dict(params, hostmacroid="created")
            self.macros.append(macro)
            return {"hostmacroids": ["created"]}
        if methode == "usermacro.delete":
            self.macros = [m for m in self.macros if m["hostmacroid"] not in params]
            return {"hostmacroids": params}
        raise AssertionError(f"appel inattendu : {methode}")


def test_macro_hote_restaure_la_valeur_existante():
    api = FauxAPI([{"hostmacroid": "1", "macro": "{$FACEIN.DISK.CRIT}", "value": "90"}])
    zabbix = object.__new__(scenarios.Zabbix)
    zabbix.hostid = "host-1"
    zabbix.appel = api.appel

    originales = zabbix.macro_hote("{$FACEIN.DISK.CRIT}", "1")
    assert api.macros[0]["value"] == "1"
    zabbix.restaurer_macro("{$FACEIN.DISK.CRIT}", originales)

    assert api.macros[0]["value"] == "90"


def test_macro_hote_supprime_macro_creee_apres_test():
    api = FauxAPI([])
    zabbix = object.__new__(scenarios.Zabbix)
    zabbix.hostid = "host-1"
    zabbix.appel = api.appel

    originales = zabbix.macro_hote("{$FACEIN.DISK.CRIT}", "1")
    zabbix.restaurer_macro("{$FACEIN.DISK.CRIT}", originales)

    assert api.macros == []


def test_scenario_execute_la_remise_en_service_si_action_echoue():
    appels = []

    def action():
        raise RuntimeError("panne simulée")

    with pytest.raises(RuntimeError, match="panne simulée"):
        scenarios.scenario(None, "test", action, "alerte", lambda: appels.append("restauration"))

    assert appels == ["restauration"]


def test_assurer_conteneur_en_marche_le_demarre_si_arrete(monkeypatch):
    class Resultat:
        stdout = "false\n"

    def run(arguments, **kwargs):
        assert arguments == ["docker", "inspect", "--format", "{{.State.Running}}", "node-b-id"]
        return Resultat()

    demarrages = []
    monkeypatch.setattr(scenarios.subprocess, "run", run)
    monkeypatch.setattr(scenarios, "docker", lambda *args: demarrages.append(args))

    scenarios.assurer_conteneur_en_marche("node-b-id")

    assert demarrages == [("start", "node-b-id")]


def test_assurer_conteneur_en_marche_ne_redemarre_pas_un_conteneur_actif(monkeypatch):
    class Resultat:
        stdout = "true\n"

    monkeypatch.setattr(scenarios.subprocess, "run", lambda *args, **kwargs: Resultat())
    monkeypatch.setattr(scenarios, "docker", lambda *args: pytest.fail("ne doit pas redémarrer"))

    scenarios.assurer_conteneur_en_marche("node-b-id")
