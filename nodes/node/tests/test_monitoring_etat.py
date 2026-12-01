"""Tests de l'état publié pour la supervision (monitoring/etat.py)."""

import json
import ssl
import urllib.error
import urllib.request
from types import SimpleNamespace

import pytest

from consensus.validation import DetailVote, ResultatConsensus
from monitoring import etat
from network.peers import PeerRegistry

CONFIG = {
    "node_id": "node-a",
    "port": 50051,
    "peers": [{"host": "node-b", "port": 50052}, {"host": "node-c", "port": 50053}],
    "seuil_majorite": 2,
    "intervalle_sec_heartbeat": 5,
}


class Horloge:
    def __init__(self, t=1000.0):
        self.t = t

    def __call__(self):
        return self.t


def _registre():
    registre = PeerRegistry()
    for pair in CONFIG["peers"]:
        registre.register_peer(pair["host"], pair["port"])
    return registre


def _resultat(accepte, votants):
    return ResultatConsensus(
        accepte=accepte,
        coordinateur_id="node-a",
        votes_recus=[DetailVote(noeud_id=n, vote_pour=True) for n in votants],
    )


def test_compteurs_de_decisions_et_participation():
    h = Horloge()
    stats = etat.StatistiquesNoeud(horloge=h)
    stats.enregistrer_decision(_resultat(True, ["node-a", "node-b"]), 0.25)
    h.t += 10
    stats.enregistrer_decision(_resultat(False, ["node-a"]), 0.5)
    stats.enregistrer_erreur_decision(0.1)
    h.t += 5

    c = stats.consensus()
    assert (c["decisions_total"], c["acceptees_total"], c["refusees_total"], c["erreurs_total"]) == (3, 1, 1, 1)
    assert c["derniere_latence_ms"] == 100.0
    assert c["derniere_decision_age_s"] == 5.0
    assert stats.age_participation("NODE-B") == 15.0  # insensible à la casse
    assert stats.age_participation("node-c") is None  # n'a jamais voté
    assert stats.age_participation(None) is None


def test_transitions_comptees_seulement_si_changement():
    stats = etat.StatistiquesNoeud()
    stats.enregistrer_transition("node-b:50052", "unknown", "online")
    stats.enregistrer_transition("node-b:50052", "online", "online")
    stats.enregistrer_transition("node-b:50052", "online", "suspect")
    assert stats.transitions("node-b:50052") == 2
    assert stats.transitions("node-c:50053") == 0


def test_construire_etat_distingue_grpc_heartbeat_participation_et_quorum():
    h = Horloge()
    stats = etat.StatistiquesNoeud(horloge=h)
    registre = _registre()
    registre.record_heartbeat("node-b", 50052, "node-b")
    stats.enregistrer_decision(_resultat(True, ["node-a", "node-b"]), 0.2)
    for _ in range(3):  # node-c passe hors ligne
        registre.record_failure("node-c", 50053, "timeout")
    h.t += 3
    store = SimpleNamespace(count=lambda: 7)

    doc = etat.construire_etat(
        CONFIG, registre, stats, lambda: {"serving": True, "latency_ms": 1.0, "error": None},
        store=store, chemin_certificat=None, horloge=h,
    )

    assert doc["node_id"] == "node-a"
    assert doc["grpc"]["serving"] is True
    assert doc["engagements_actifs"] == 7
    assert doc["certificat"] is None
    pairs = {p["address"]: p for p in doc["peers"]}
    assert pairs["node-b:50052"]["status"] == "online"
    assert pairs["node-b:50052"]["derniere_participation_age_s"] == 3.0
    assert pairs["node-c:50053"]["status"] == "offline"
    assert pairs["node-c:50053"]["consecutive_failures"] == 3
    assert pairs["node-c:50053"]["last_heartbeat_age_s"] is None
    c = doc["consensus"]
    assert (c["seuil"], c["noeuds_configures"], c["noeuds_joignables"]) == (2, 3, 2)
    assert c["quorum_possible"] is True


def test_quorum_impossible_quand_les_deux_pairs_sont_hors_ligne():
    registre = _registre()
    for hote, port in (("node-b", 50052), ("node-c", 50053)):
        for _ in range(3):
            registre.record_failure(hote, port, "timeout")
    doc = etat.construire_etat(CONFIG, registre, etat.StatistiquesNoeud(), lambda: {"serving": True})
    assert doc["consensus"]["noeuds_joignables"] == 1
    assert doc["consensus"]["quorum_possible"] is False


def test_etat_sans_donnee_sensible():
    """Le document ne contient ni dernière erreur brute, ni nonce, ni engagement."""
    registre = _registre()
    registre.record_failure("node-b", 50052, "UNAVAILABLE: connexion refusée 10.0.0.5")
    texte = json.dumps(etat.construire_etat(CONFIG, registre, etat.StatistiquesNoeud(),
                                            lambda: {"serving": True}))
    for interdit in ("last_error", "10.0.0.5", "nonce", "commitment", "preuve", "token"):
        assert interdit not in texte


def test_sante_grpc_en_cache_et_erreur():
    appels = []
    h = Horloge(0.0)

    def controle():
        appels.append(1)
        if len(appels) > 1:
            raise RuntimeError("NOT_SERVING")

    sante = etat.SanteGrpcEnCache(controle, duree_s=5, horloge=h)
    assert sante.lire()["serving"] is True
    h.t = 4
    assert sante.lire()["serving"] is True and len(appels) == 1  # en cache
    h.t = 6
    resultat = sante.lire()
    assert resultat == {"serving": False, "latency_ms": resultat["latency_ms"], "error": "RuntimeError"}


def test_expiration_certificat(tmp_path, monkeypatch):
    certificat = tmp_path / "node.crt"
    certificat.write_text("factice")
    monkeypatch.setattr(ssl._ssl, "_test_decode_cert", lambda chemin: {"notAfter": "Jan  1 00:00:00 2030 GMT"})
    fin = ssl.cert_time_to_seconds("Jan  1 00:00:00 2030 GMT")
    infos = etat.expiration_certificat(str(certificat), horloge=lambda: fin - 86400 * 10)
    assert infos == {"not_after": int(fin), "jours_restants": 10.0}
    assert etat.expiration_certificat(str(tmp_path / "absent.crt")) is None
    assert etat.expiration_certificat(None) is None


def test_certificat_illisible(tmp_path):
    certificat = tmp_path / "node.crt"
    certificat.write_text("pas un certificat")
    assert etat.expiration_certificat(str(certificat)) is None


@pytest.mark.parametrize("valeur, attendu", [("9101", 9101), ("0", 0), ("", 0), ("abc", 0), ("70000", 0)])
def test_port_configure(monkeypatch, valeur, attendu):
    monkeypatch.setenv("NODE_MONITORING_PORT", valeur)
    assert etat.port_configure() == attendu


def test_serveur_http_status_et_404():
    serveur = etat.demarrer_serveur_etat(0, lambda: {"node_id": "node-a"}, hote="127.0.0.1")
    port = serveur.server_address[1]
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/status", timeout=5) as reponse:
            assert reponse.status == 200
            assert reponse.headers["Cache-Control"] == "no-store"
            assert json.loads(reponse.read()) == {"node_id": "node-a"}
        for chemin in ("/", "/status?x=1", "/../etc/passwd", "/metrics"):
            with pytest.raises(urllib.error.HTTPError) as erreur:
                urllib.request.urlopen(f"http://127.0.0.1:{port}{chemin}", timeout=5)
            assert erreur.value.code == 404
    finally:
        serveur.shutdown()
        serveur.server_close()


def test_serveur_http_erreur_interne_sans_details():
    def defaillant():
        raise RuntimeError("secret interne")

    serveur = etat.demarrer_serveur_etat(0, defaillant, hote="127.0.0.1")
    port = serveur.server_address[1]
    try:
        with pytest.raises(urllib.error.HTTPError) as erreur:
            urllib.request.urlopen(f"http://127.0.0.1:{port}/status", timeout=5)
        assert erreur.value.code == 500
        assert b"secret interne" not in erreur.value.read()
    finally:
        serveur.shutdown()
        serveur.server_close()
