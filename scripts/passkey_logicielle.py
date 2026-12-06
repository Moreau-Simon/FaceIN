"""
Authentificateur FIDO2 logiciel (attestation « none », ES256) pour les tests de
bout en bout : il produit de vraies attestations et assertions, vérifiées par
la bibliothèque `webauthn` de l'API, comme celles d'une passkey matérielle avec
vérification de l'utilisateur.

Réservé aux tests : la clé privée vit en mémoire, sans aucune protection.
Dépendances : cryptography, cbor2 (pip install cryptography cbor2).
"""

import base64
import hashlib
import json
import secrets

import cbor2
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec


def b64(octets: bytes) -> str:
    return base64.urlsafe_b64encode(octets).rstrip(b"=").decode()


def unb64(texte: str) -> bytes:
    return base64.urlsafe_b64decode(texte + "=" * (-len(texte) % 4))


class PasskeyLogicielle:
    def __init__(self, rp_id: str, origine: str):
        self.cle = ec.generate_private_key(ec.SECP256R1())
        self.credential_id = secrets.token_bytes(32)
        self.rp_id = rp_id
        self.origine = origine
        self.compteur = 0
        self.user_handle = b""

    def _cle_cose(self) -> bytes:
        nums = self.cle.public_key().public_numbers()
        return cbor2.dumps({1: 2, 3: -7, -1: 1, -2: nums.x.to_bytes(32, "big"), -3: nums.y.to_bytes(32, "big")})

    def _auth_data(self, flags: int, attested: bytes = b"") -> bytes:
        rp_hash = hashlib.sha256(self.rp_id.encode()).digest()
        return rp_hash + bytes([flags]) + self.compteur.to_bytes(4, "big") + attested

    def _client_data(self, type_: str, challenge: str) -> bytes:
        return json.dumps({
            "type": type_, "challenge": challenge, "origin": self.origine, "crossOrigin": False,
        }).encode()

    def creer(self, options: dict) -> dict:
        """Réponse à navigator.credentials.create() (présence + vérification de l'utilisateur)."""
        self.user_handle = unb64(options["user"]["id"])
        attested = bytes(16) + len(self.credential_id).to_bytes(2, "big") + self.credential_id + self._cle_cose()
        attestation = cbor2.dumps({"fmt": "none", "attStmt": {}, "authData": self._auth_data(0x45, attested)})
        return {
            "id": b64(self.credential_id),
            "rawId": b64(self.credential_id),
            "type": "public-key",
            "response": {
                "clientDataJSON": b64(self._client_data("webauthn.create", options["challenge"])),
                "attestationObject": b64(attestation),
                "transports": ["internal"],
            },
            "clientExtensionResults": {},
        }

    def signer(self, challenge_b64: str) -> dict:
        """Réponse à navigator.credentials.get() pour le challenge donné."""
        self.compteur += 1
        client_data = self._client_data("webauthn.get", challenge_b64)
        auth_data = self._auth_data(0x05)
        signature = self.cle.sign(auth_data + hashlib.sha256(client_data).digest(), ec.ECDSA(hashes.SHA256()))
        return {
            "id": b64(self.credential_id),
            "rawId": b64(self.credential_id),
            "type": "public-key",
            "response": {
                "clientDataJSON": b64(client_data),
                "authenticatorData": b64(auth_data),
                "signature": b64(signature),
                "userHandle": b64(self.user_handle),
            },
            "clientExtensionResults": {},
        }
