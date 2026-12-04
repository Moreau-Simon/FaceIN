"""
Autorisation par identité du certificat client (mTLS) sur les méthodes qui
modifient le magasin d'engagements d'un nœud.

Le mTLS prouve seulement que le certificat est signé par la CA : un certificat
de nœud ne doit pas pouvoir enregistrer ou révoquer un engagement, réservé à
l'API (« api-gateway »).
"""

import datetime
from concurrent import futures

import grpc
import pytest

import verification_pb2
import verification_pb2_grpc
from network import server as server_module
from network.server import VerificationService, client_autorise, identites_client
from store.engagements import EngagementsStore
from verification.nonces import NonceStore


class ContexteFactice:
    """Contexte gRPC minimal : identité mTLS et abort()."""

    def __init__(self, cn=None, san=None):
        self._auth = {}
        if cn is not None:
            self._auth["x509_common_name"] = [cn.encode()]
        if san is not None:
            self._auth["x509_subject_alternative_name"] = [s.encode() for s in san]
        self.code = None

    def auth_context(self):
        return self._auth

    def abort(self, code, details):
        self.code = code
        raise PermissionError(details)


@pytest.fixture
def store():
    return EngagementsStore()


def _service(store):
    return VerificationService(
        "node-a", NonceStore(), lambda demande: True, store=store
    )


def _demande_enregistrement():
    return verification_pb2.DemandeEnregistrementEngagement(
        utilisateur_id="alice", commitment="123", timestamp=1
    )


def test_identites_lues_dans_cn_et_san():
    ctx = ContexteFactice(cn="api-gateway", san=["api-gateway", "autre"])
    assert identites_client(ctx) == {"api-gateway", "autre"}
    assert identites_client(None) == set()


def test_sans_tls_aucune_identite_verifiable_donc_accepte(monkeypatch):
    monkeypatch.setenv("TLS_ENABLED", "false")
    assert client_autorise(None, "GRPC_CLIENTS_ENGAGEMENTS", "api-gateway")


@pytest.mark.parametrize("methode", ["EnregistrerEngagement", "RevoquerEngagement"])
def test_certificat_de_noeud_refuse_sur_les_engagements(monkeypatch, store, methode):
    monkeypatch.setenv("TLS_ENABLED", "true")
    ctx = ContexteFactice(cn="node-b", san=["node-b"])
    demande = (
        _demande_enregistrement()
        if methode == "EnregistrerEngagement"
        else verification_pb2.DemandeRevocationEngagement(utilisateur_id="alice")
    )
    store.save("alice", "ancien")
    with pytest.raises(PermissionError):
        getattr(_service(store), methode)(demande, ctx)
    assert ctx.code == grpc.StatusCode.PERMISSION_DENIED
    assert store.get("alice") == "ancien"


def test_api_gateway_autorisee(monkeypatch, store):
    monkeypatch.setenv("TLS_ENABLED", "true")
    reponse = _service(store).EnregistrerEngagement(
        _demande_enregistrement(), ContexteFactice(cn="api-gateway")
    )
    assert reponse.succes is True
    assert store.get("alice") == "123"


def test_liste_configurable(monkeypatch, store):
    monkeypatch.setenv("TLS_ENABLED", "true")
    monkeypatch.setenv("GRPC_CLIENTS_ENGAGEMENTS", "api-gateway, api-secours")
    reponse = _service(store).EnregistrerEngagement(
        _demande_enregistrement(), ContexteFactice(cn="api-secours")
    )
    assert reponse.succes is True


def test_synchronisation_autorisee_aux_noeuds_pas_aux_inconnus(monkeypatch, store):
    monkeypatch.setenv("TLS_ENABLED", "true")
    lot = verification_pb2.DemandeSyncEngagements(
        engagements=[
            verification_pb2.EntreeEngagementSync(
                utilisateur_id="alice", commitment="123", statut="actif", timestamp=1, version=1
            )
        ]
    )
    reponse = _service(store).SynchroniserEngagements(lot, ContexteFactice(cn="node-c"))
    assert reponse.succes is True

    ctx = ContexteFactice(cn="intrus")
    with pytest.raises(PermissionError):
        _service(store).SynchroniserEngagements(lot, ctx)
    assert ctx.code == grpc.StatusCode.PERMISSION_DENIED


def test_sans_contexte_avec_tls_refus_sans_exception(monkeypatch, store):
    monkeypatch.setenv("TLS_ENABLED", "true")
    reponse = _service(store).EnregistrerEngagement(_demande_enregistrement(), None)
    assert reponse.succes is False
    assert store.get("alice") is None


# ---------------------------------------------------------------------------
# Échange mTLS réel : le CN est bien lu depuis le certificat présenté
# ---------------------------------------------------------------------------

def _certificats(tmp_path):
    x509 = pytest.importorskip("cryptography.x509")
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import ec
    from cryptography.x509.oid import ExtendedKeyUsageOID, NameOID

    maintenant = datetime.datetime.now(datetime.timezone.utc)

    def nom(cn):
        return x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, cn)])

    def pem_cle(cle):
        return cle.private_bytes(
            serialization.Encoding.PEM,
            serialization.PrivateFormat.PKCS8,
            serialization.NoEncryption(),
        )

    cle_ca = ec.generate_private_key(ec.SECP256R1())
    ca = (
        x509.CertificateBuilder()
        .subject_name(nom("CA de test"))
        .issuer_name(nom("CA de test"))
        .public_key(cle_ca.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(maintenant - datetime.timedelta(minutes=1))
        .not_valid_after(maintenant + datetime.timedelta(hours=1))
        .add_extension(x509.BasicConstraints(ca=True, path_length=None), critical=True)
        .sign(cle_ca, hashes.SHA256())
    )

    def emettre(cn):
        cle = ec.generate_private_key(ec.SECP256R1())
        cert = (
            x509.CertificateBuilder()
            .subject_name(nom(cn))
            .issuer_name(ca.subject)
            .public_key(cle.public_key())
            .serial_number(x509.random_serial_number())
            .not_valid_before(maintenant - datetime.timedelta(minutes=1))
            .not_valid_after(maintenant + datetime.timedelta(hours=1))
            .add_extension(x509.SubjectAlternativeName([x509.DNSName(cn)]), critical=False)
            .add_extension(
                x509.ExtendedKeyUsage(
                    [ExtendedKeyUsageOID.SERVER_AUTH, ExtendedKeyUsageOID.CLIENT_AUTH]
                ),
                critical=False,
            )
            .sign(cle_ca, hashes.SHA256())
        )
        return pem_cle(cle), cert.public_bytes(serialization.Encoding.PEM)

    return ca.public_bytes(serialization.Encoding.PEM), emettre


def test_mtls_reel_noeud_refuse_api_acceptee(monkeypatch, store, tmp_path):
    ca_pem, emettre = _certificats(tmp_path)
    monkeypatch.setenv("TLS_ENABLED", "true")

    cle_srv, cert_srv = emettre("node-a")
    serveur = grpc.server(futures.ThreadPoolExecutor(max_workers=2))
    verification_pb2_grpc.add_VerificationServiceServicer_to_server(_service(store), serveur)
    port = serveur.add_secure_port(
        "127.0.0.1:0",
        grpc.ssl_server_credentials(
            [(cle_srv, cert_srv)], root_certificates=ca_pem, require_client_auth=True
        ),
    )
    serveur.start()
    try:
        def appeler(cn):
            cle, cert = emettre(cn)
            canal = grpc.secure_channel(
                f"127.0.0.1:{port}",
                grpc.ssl_channel_credentials(ca_pem, cle, cert),
                options=(("grpc.ssl_target_name_override", "node-a"),),
            )
            with canal:
                stub = verification_pb2_grpc.VerificationServiceStub(canal)
                return stub.EnregistrerEngagement(_demande_enregistrement(), timeout=5)

        with pytest.raises(grpc.RpcError) as erreur:
            appeler("node-b")
        assert erreur.value.code() == grpc.StatusCode.PERMISSION_DENIED
        assert store.get("alice") is None

        assert appeler("api-gateway").succes is True
        assert store.get("alice") == "123"
    finally:
        serveur.stop(None)
    assert server_module.CLIENTS_ENGAGEMENTS_DEFAUT == "api-gateway"
