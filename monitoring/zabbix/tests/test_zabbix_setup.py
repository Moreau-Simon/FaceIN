"""Tests de configuration PSK et de partage du tableau de bord Zabbix."""

import os
import sys

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "scripts"))
import zabbix_setup as setup  # noqa: E402


def test_champs_tls_refuse_configuration_partielle(monkeypatch):
    monkeypatch.setattr(setup, "PSK_IDENTITY", "facein-vm1")
    monkeypatch.setattr(setup, "PSK_FILE", "")

    with pytest.raises(ValueError, match="doivent être fournis ensemble"):
        setup.champs_tls()


def test_champs_tls_refuse_fichier_vide(tmp_path, monkeypatch):
    fichier = tmp_path / "facein.psk"
    fichier.write_text(" \n", encoding="utf-8")
    monkeypatch.setattr(setup, "PSK_IDENTITY", "facein-vm1")
    monkeypatch.setattr(setup, "PSK_FILE", str(fichier))

    with pytest.raises(ValueError, match="Fichier PSK vide"):
        setup.champs_tls()


class FauxZabbix:
    def __init__(self, tableaux):
        self.tableaux = tableaux
        self.appels = []

    def appel(self, methode, params):
        self.appels.append((methode, params))
        if methode == "dashboard.get":
            return self.tableaux
        if methode == "dashboard.update":
            return {"dashboardids": [params["dashboardid"]]}
        if methode == "dashboard.create":
            return {"dashboardids": ["42"]}
        raise AssertionError(f"appel inattendu : {methode}")


def test_tableau_prive_existant_est_rendu_public(monkeypatch):
    monkeypatch.setattr(setup, "PROPRIETAIRE_TABLEAU", "")
    zabbix = FauxZabbix([{"dashboardid": "7", "private": "1", "userid": "12"}])

    dashboardid, etat = setup.creer_tableau_alertes(zabbix, "3", "4")

    assert (dashboardid, etat) == ("7", "mis à jour (public)")
    assert ("dashboard.update", {"dashboardid": "7", "private": 0}) in zabbix.appels


def test_nouveau_tableau_est_public(monkeypatch):
    monkeypatch.setattr(setup, "PROPRIETAIRE_TABLEAU", "")
    zabbix = FauxZabbix([])

    dashboardid, etat = setup.creer_tableau_alertes(zabbix, "3", "4")

    assert (dashboardid, etat) == ("42", "créé (public)")
    creation = next(params for methode, params in zabbix.appels if methode == "dashboard.create")
    assert creation["private"] == 0
