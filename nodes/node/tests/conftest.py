import pytest


@pytest.fixture(autouse=True)
def tls_desactive_par_defaut(monkeypatch):
    monkeypatch.setenv("TLS_ENABLED", "false")


@pytest.fixture(autouse=True)
def supervision_desactivee_par_defaut(monkeypatch):
    """Pas de serveur /status pendant les tests de main() (port 9101 libre)."""
    monkeypatch.setenv("NODE_MONITORING_PORT", "0")
