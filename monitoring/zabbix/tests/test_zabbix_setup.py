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
    def __init__(self, tableaux, utilisateurs=None):
        self.tableaux = tableaux
        self.utilisateurs = utilisateurs or [{"userid": "12"}]
        self.appels = []

    def appel(self, methode, params):
        self.appels.append((methode, params))
        if methode == "user.get":
            return self.utilisateurs
        if methode == "dashboard.get":
            return self.tableaux
        if methode == "dashboard.update":
            return {"dashboardids": [params["dashboardid"]]}
        if methode == "dashboard.create":
            return {"dashboardids": ["42"]}
        raise AssertionError(f"appel inattendu : {methode}")


def test_tableau_existant_preserve_visibilite(monkeypatch):
    monkeypatch.setattr(setup, "PROPRIETAIRE_TABLEAU", "")
    monkeypatch.setattr(setup, "UTILISATEUR_API", "Admin")
    monkeypatch.delenv("FACEIN_ZABBIX_DASHBOARD_PUBLIC", raising=False)
    zabbix = FauxZabbix([{"dashboardid": "7", "private": "1", "userid": "12"}])

    dashboardid, etat = setup.creer_tableau_alertes(zabbix, "3", "4")

    assert (dashboardid, etat) == ("7", "conservé (privé)")
    assert not any(methode == "dashboard.update" for methode, _ in zabbix.appels)


def test_nouveau_tableau_est_prive_par_defaut(monkeypatch):
    monkeypatch.setattr(setup, "PROPRIETAIRE_TABLEAU", "")
    monkeypatch.setattr(setup, "UTILISATEUR_API", "Admin")
    monkeypatch.delenv("FACEIN_ZABBIX_DASHBOARD_PUBLIC", raising=False)
    zabbix = FauxZabbix([])

    dashboardid, etat = setup.creer_tableau_alertes(zabbix, "3", "4")

    assert (dashboardid, etat) == ("42", "créé (privé)")
    creation = next(params for methode, params in zabbix.appels if methode == "dashboard.create")
    assert creation["private"] == 1


@pytest.mark.parametrize("valeur,private", [("0", 1), ("1", 0)])
def test_visibilite_existante_ne_change_que_sur_demande(monkeypatch, valeur, private):
    monkeypatch.setattr(setup, "PROPRIETAIRE_TABLEAU", "")
    monkeypatch.setattr(setup, "UTILISATEUR_API", "Admin")
    monkeypatch.setenv("FACEIN_ZABBIX_DASHBOARD_PUBLIC", valeur)
    zabbix = FauxZabbix([{"dashboardid": "7", "private": "1", "userid": "12"}])

    dashboardid, etat = setup.creer_tableau_alertes(zabbix, "3", "4")

    assert dashboardid == "7"
    assert ("dashboard.update", {"dashboardid": "7", "private": private}) in zabbix.appels
    assert ("public" if private == 0 else "privé") in etat


def test_tableau_d_un_autre_proprietaire_n_est_pas_modifie(monkeypatch):
    monkeypatch.setattr(setup, "PROPRIETAIRE_TABLEAU", "")
    monkeypatch.setattr(setup, "UTILISATEUR_API", "Admin")
    monkeypatch.setenv("FACEIN_ZABBIX_DASHBOARD_PUBLIC", "1")
    zabbix = FauxZabbix([{"dashboardid": "8", "private": "1", "userid": "99"}])

    dashboardid, etat = setup.creer_tableau_alertes(zabbix, "3", "4")

    assert (dashboardid, etat) == ("42", "créé (public)")
    assert not any(methode == "dashboard.update" for methode, _ in zabbix.appels)


def test_visibilite_invalide_est_refuse(monkeypatch):
    monkeypatch.setenv("FACEIN_ZABBIX_DASHBOARD_PUBLIC", "yes")

    with pytest.raises(ValueError, match="preserve, 0 ou 1"):
        setup.visibilite_tableau()
