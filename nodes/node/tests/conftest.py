import pytest


@pytest.fixture(autouse=True)
def tls_desactive_par_defaut(monkeypatch):
    monkeypatch.setenv("TLS_ENABLED", "false")


@pytest.fixture(autouse=True)
def supervision_desactivee_par_defaut(monkeypatch):
    """Pas de serveur /status pendant les tests de main() (port 9101 libre)."""
    monkeypatch.setenv("NODE_MONITORING_PORT", "0")


@pytest.fixture(autouse=True)
def magasin_engagements_isole(monkeypatch, tmp_path):
    """
    Un EngagementsStore() créé sans chemin écrit dans ENGAGEMENTS_STORE_FILE,
    sinon dans /app/data/engagements.json. Sans cette fixture, ce fichier est
    partagé entre les tests (fuite d'état quand le chemin est inscriptible,
    par exemple dans l'image du nœud) et pourrait toucher un vrai volume.
    """
    monkeypatch.setenv("ENGAGEMENTS_STORE_FILE", str(tmp_path / "engagements.json"))


@pytest.fixture(autouse=True)
def prechauffage_desactive_par_defaut(monkeypatch):
    """Pas de processus Node lancé en arrière-plan par chaque test de main()."""
    monkeypatch.setattr("main.prechauffer_verificateur", lambda *a, **k: None)
