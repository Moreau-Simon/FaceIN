"""
Exigences de l'inscription : défis de vie imposés par le serveur et passkey.

Ce que la preuve Groth16 établit (voir docs/SECURITE_PREUVE.md) : le client
connaît un vecteur et un sel dont l'engagement est celui du compte, et un
second vecteur proche du premier. Elle n'établit pas que ce second vecteur
vient d'une capture réelle. La présence de l'utilisateur repose donc sur la
passkey : l'appareil vérifie l'utilisateur (biométrie ou code de l'appareil)
et signe un challenge dérivé du nonce de session.

- FACEIN_PASSKEY_OBLIGATOIRE (défaut : actif, toujours actif en production) :
  une passkey est créée pendant l'inscription et exigée à chaque connexion.
- FACEIN_VIVACITE_INSCRIPTION (défaut : actif, toujours actif en production) :
  les défis de vie de l'inscription sont tirés par le serveur
  (POST /api/inscription/preparer) et leur rapport est vérifié par /register,
  comme à la connexion. Le rapport reste produit par le navigateur : il lie
  l'inscription à une session serveur sans prouver l'exécution des défis.

Aucun état n'est conservé entre /inscription/preparer et /register : le nonce
d'inscription, les défis et la demande de passkey sont authentifiés par HMAC
(services/challenge_secret.py).
"""

import os
import secrets
import time
from typing import Any, Dict

try:
    from services.liveness import preparer_defis
    from services.webauthn_service import DUREE_ENREGISTREMENT_S, options_enregistrement
except ImportError:
    from api.services.liveness import preparer_defis
    from api.services.webauthn_service import DUREE_ENREGISTREMENT_S, options_enregistrement

# Service des défis d'inscription : distinct de la connexion, un rapport de
# l'un ne vaut jamais pour l'autre.
SERVICE_INSCRIPTION = "FaceIn-Inscription"

_VRAI = {"1", "true", "yes", "oui", "on"}
_FAUX = {"0", "false", "no", "non", "off"}


def _en_production() -> bool:
    return os.getenv("FACEIN_ENV", "").strip().lower() in {"production", "prod"}


def _option(nom: str) -> bool:
    """Option de sécurité active par défaut ; on ne peut la couper qu'hors production."""
    if _en_production():
        return True
    return os.getenv(nom, "true").strip().lower() not in _FAUX


def passkey_obligatoire() -> bool:
    return _option("FACEIN_PASSKEY_OBLIGATOIRE")


def vivacite_inscription() -> bool:
    return _option("FACEIN_VIVACITE_INSCRIPTION")


def preparer_inscription(user_id: str) -> Dict[str, Any]:
    """Nonce d'inscription, défis de vie signés et options de création de passkey."""
    nonce = secrets.token_hex(32)
    expires_at = int(time.time()) + DUREE_ENREGISTREMENT_S
    defis, jeton = preparer_defis(user_id, nonce, expires_at, SERVICE_INSCRIPTION)
    return {
        "nonce": nonce,
        "expires_at": expires_at,
        "defis": defis,
        "defis_jeton": jeton,
        "passkey": options_enregistrement(user_id, []),
    }
