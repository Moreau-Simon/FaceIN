"""
Point d'entrée principal de l'API Gateway FaceIn.

Expose les endpoints REST pour le frontend et orchestre les vérifications
avec le moteur ZKP local et le réseau de pairs gRPC.
"""

import asyncio
from contextlib import asynccontextmanager
import logging
import os
import sys

# Ajout du répertoire courant au PYTHONPATH pour garantir des imports directs fiables
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
if BASE_DIR not in sys.path:
    sys.path.insert(0, BASE_DIR)

from fastapi import FastAPI, HTTPException, Request, status  # noqa: E402
from fastapi.exceptions import RequestValidationError  # noqa: E402
from fastapi.middleware.cors import CORSMiddleware  # noqa: E402
from fastapi.responses import JSONResponse  # noqa: E402
from fastapi.staticfiles import StaticFiles  # noqa: E402

try:
    from models import HealthResponse  # noqa: E402
    from routes.admin import router as admin_router  # noqa: E402
    from routes.account import router as account_router  # noqa: E402
    from routes.authenticate import router as authenticate_router  # noqa: E402
    from routes.contact import router as contact_router  # noqa: E402
    from routes.merkle import router as merkle_router  # noqa: E402
    from routes.nonce import router as nonce_router  # noqa: E402
    from routes.partenaires import router as partenaires_router  # noqa: E402
    from routes.register import router as register_router  # noqa: E402
    from routes.inscription import router as inscription_router  # noqa: E402
    from routes.revoke import router as revoke_router  # noqa: E402
    from routes.webauthn import router as webauthn_router  # noqa: E402
    from services.challenge_secret import verifier_configuration_secret  # noqa: E402
    from services.webauthn_service import verifier_configuration_webauthn  # noqa: E402
    from services.grpc_bridge import DEFAULT_NODES, fermer_canaux, verifier_sante_noeuds  # noqa: E402
    from services.retention import boucle_purge  # noqa: E402
    from services.store import close_store, get_store  # noqa: E402
    from services.zkp_verifier import (  # noqa: E402
        est_environnement_production,
        mock_zkp_demande,
        prechauffer_verificateur,
        resolve_verification_key_path,
        verifier_absence_mock_en_production,
    )
except ImportError:
    from api.models import HealthResponse  # noqa: E402
    from api.routes.admin import router as admin_router  # noqa: E402
    from api.routes.account import router as account_router  # noqa: E402
    from api.routes.authenticate import router as authenticate_router  # noqa: E402
    from api.routes.contact import router as contact_router  # noqa: E402
    from api.routes.merkle import router as merkle_router  # noqa: E402
    from api.routes.nonce import router as nonce_router  # noqa: E402
    from api.routes.partenaires import router as partenaires_router  # noqa: E402
    from api.routes.register import router as register_router  # noqa: E402
    from api.routes.inscription import router as inscription_router  # noqa: E402
    from api.routes.revoke import router as revoke_router  # noqa: E402
    from api.routes.webauthn import router as webauthn_router  # noqa: E402
    from api.services.challenge_secret import verifier_configuration_secret  # noqa: E402
    from api.services.webauthn_service import verifier_configuration_webauthn  # noqa: E402
    from api.services.grpc_bridge import DEFAULT_NODES, fermer_canaux, verifier_sante_noeuds  # noqa: E402
    from api.services.retention import boucle_purge  # noqa: E402
    from api.services.store import close_store, get_store  # noqa: E402
    from api.services.zkp_verifier import (  # noqa: E402
        est_environnement_production,
        mock_zkp_demande,
        prechauffer_verificateur,
        resolve_verification_key_path,
        verifier_absence_mock_en_production,
    )

# Configuration du format des logs
logging.basicConfig(
    level=logging.INFO,
    format="[%(asctime)s] [%(levelname)s] %(name)s : %(message)s",
)
logger = logging.getLogger("facein.main")

BANNER = r"""
======================================================================
  ______               _____       
 |  ____|             |_   _|      
 | |__   __ _   ___ ___ | |  _ __  
 |  __| / _` | / __/ _ \| | | '_ \ 
 | |   | (_| || (_|  __/| |_| | | |
 |_|    \__,_| \___\___|_____|_| |_|
                                   
  FaceIn - Passerelle API (API Gateway)
  Authentification biométrique décentralisée ZKP
======================================================================
"""


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Gère le cycle de vie de l'API : contrôle du store au démarrage et fermeture propre."""
    logger.info("%s", BANNER)
    logger.info("Démarrage de la passerelle API FaceIn...")
    # Refus de démarrage si une simulation est active en production (aucune exception silencieuse)
    verifier_absence_mock_en_production()
    # Secret des challenges (défis de vie, passkeys) et configuration WebAuthn
    verifier_configuration_secret()
    verifier_configuration_webauthn()
    try:
        st = get_store()
        if hasattr(st, "ping") and not st.ping():
            logger.warning("Attention : Le backend de stockage n'a pas répondu au ping initial.")
        else:
            logger.info("Backend de stockage initialisé et opérationnel.")
            if hasattr(st, "tables_manquantes"):
                manquantes = st.tables_manquantes()
                if manquantes:
                    # La vérification des jetons échouera tant que la migration
                    # n'est pas appliquée : l'API ne crée plus de table.
                    logger.error(
                        "Schéma PostgreSQL incomplet (tables manquantes : %s). "
                        "Lancer « docker compose exec <primaire> facein-migrer » "
                        "(voir database/README.md).",
                        ", ".join(manquantes),
                    )
    except Exception as exc:
        logger.warning("Avertissement lors de l'initialisation du store : %s", exc)

    # Vérificateur Groth16 chargé dès maintenant, pas à la première connexion
    prechauffer_verificateur()

    # Durées de conservation (RGPD) : purge périodique, voir services/retention.py
    arret_purge = asyncio.Event()
    tache_purge = asyncio.create_task(boucle_purge(arret_purge))

    logger.info("Passerelle API FaceIn prête.")
    try:
        yield
    finally:
        arret_purge.set()
        try:
            await asyncio.wait_for(tache_purge, timeout=5)
        except (asyncio.TimeoutError, asyncio.CancelledError):
            tache_purge.cancel()
        close_store()
        fermer_canaux()
        logger.info("Arrêt de la passerelle API FaceIn.")


# Initialisation de l'application FastAPI
app = FastAPI(
    title="FaceIn - API Gateway",
    description="Passerelle d'authentification biométrique décentralisée préservant la vie privée (ZKP)",
    version="1.0.0",
    lifespan=lifespan,
)

# CORS : aucune origine par défaut. Derrière NGINX, la pop-up et l'API partagent
# la même origine ; une autre origine (frontend Vite lancé seul…) doit être
# déclarée explicitement dans CORS_ALLOWED_ORIGINS.
raw_origins = os.getenv("CORS_ALLOWED_ORIGINS", "")
cors_origins = [orig.strip() for orig in raw_origins.split(",") if orig.strip()]
allow_credentials = "*" not in cors_origins

app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_origins,
    allow_credentials=allow_credentials,
    allow_methods=["GET", "POST", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "Authorization", "X-Requested-With"],
)


# Middleware de protection contre les requêtes de taille excessive (max 1 Mo)
MAX_REQUEST_BYTES = 1024 * 1024  # 1 Mo


@app.middleware("http")
async def limit_request_size(request: Request, call_next):
    content_length = request.headers.get("content-length")
    if content_length:
        try:
            if int(content_length) > MAX_REQUEST_BYTES:
                return JSONResponse(
                    status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                    content={
                        "success": False,
                        "code": "PAYLOAD_TOO_LARGE",
                        "message": "La taille de la requête dépasse la limite autorisée (1 Mo).",
                    },
                )
        except ValueError:
            pass
    return await call_next(request)


# --- Gestionnaires centralisés d'exceptions ---
def _auditer_requete_invalide(
    request: Request,
    exc: RequestValidationError,
    message: str,
) -> None:
    """Journalise les rejets Pydantic de /api/authenticate (hors décorateur de route)."""
    try:
        from services.rate_limiter import check_rate_limit_key, get_client_ip
    except ImportError:
        from api.services.rate_limiter import check_rate_limit_key, get_client_ip

    client_ip = get_client_ip(request)
    autorise, _ = check_rate_limit_key(
        f"auth_invalid:{client_ip}",
        max_requests=30,
        window_seconds=60,
    )
    if not autorise:
        logger.warning(
            "Audit des requêtes d'authentification invalides limité pour %s.", client_ip
        )
        return

    user_id = "<inconnu>"
    body = getattr(exc, "body", None)
    if isinstance(body, dict):
        raw = body.get("user_id")
        if isinstance(raw, str) and raw.strip():
            user_id = raw.strip()[:64]

    try:
        get_store().record_authentication_event(
            user_id=user_id,
            result="refuse",
            reason=f"Requête invalide : {message}",
            node="gateway",
            node_votes={},
        )
    except Exception:
        logger.exception(
            "Impossible de journaliser la requête d'authentification invalide."
        )


def _champ_erreur(erreur: dict) -> str:
    """Nom du champ en erreur (« proof.pi_a »), sans le préfixe body/query/path."""
    loc = [str(p) for p in erreur.get("loc", ()) if p not in ("body", "query", "path")]
    return ".".join(loc) or "requête"


def _message_erreur(erreur: dict, production: bool) -> str:
    """
    Message lisible d'une erreur de validation.

    Les messages écrits par l'API (validateurs, type « value_error ») sont gardés,
    sans le préfixe technique « Value error, ». En production, les messages internes
    de Pydantic (« String should have at least 20 characters »…) deviennent un
    message générique qui ne nomme que le champ.
    """
    msg = str(erreur.get("msg", "")).removeprefix("Value error, ")
    if erreur.get("type") == "value_error" or not production:
        return msg or "Paramètres de requête invalides."
    return f"Requête invalide : vérifiez le champ « {_champ_erreur(erreur)} »."


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError):
    errors = exc.errors()
    first_err = errors[0]["msg"] if errors else "Paramètres de requête invalides."
    if request.url.path.rstrip("/") == "/api/authenticate":
        _auditer_requete_invalide(request, exc, first_err)
    production = est_environnement_production()
    # Ni la requête reçue (« input »), ni le contexte interne (« ctx », « url ») ne
    # sont renvoyés : seulement le champ et un message lisible.
    details = [
        {"champ": _champ_erreur(e), "message": _message_erreur(e, production)}
        for e in errors
    ]
    return JSONResponse(
        status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
        content={
            "success": False,
            "code": "VALIDATION_ERROR",
            "message": details[0]["message"] if details else first_err,
            "detail": details,
        },
    )


@app.exception_handler(HTTPException)
async def http_exception_handler(request: Request, exc: HTTPException):
    return JSONResponse(
        status_code=exc.status_code,
        headers=exc.headers,
        content={
            "success": False,
            "code": f"HTTP_{exc.status_code}",
            "message": exc.detail if isinstance(exc.detail, str) else "Erreur HTTP",
            "detail": exc.detail if isinstance(exc.detail, str) else str(exc.detail),
        },
    )


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception):
    logger.error("Exception non interceptée sur '%s %s' : %s", request.method, request.url.path, exc, exc_info=True)
    return JSONResponse(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        content={
            "success": False,
            "code": "INTERNAL_SERVER_ERROR",
            "message": "Une erreur interne est survenue lors du traitement de la requête.",
        },
    )


# Enregistrement des routeurs préfixés par /api
app.include_router(register_router, prefix="/api", tags=["Enregistrement"])
app.include_router(inscription_router, prefix="/api", tags=["Enregistrement"])
app.include_router(nonce_router, prefix="/api", tags=["Nonce"])
app.include_router(authenticate_router, prefix="/api", tags=["Authentification"])
app.include_router(admin_router, prefix="/api/admin", tags=["Administration"])
app.include_router(webauthn_router, prefix="/api", tags=["Passkeys"])
app.include_router(account_router, prefix="/api", tags=["Compte"])
app.include_router(revoke_router, prefix="/api", tags=["Révocation"])
app.include_router(merkle_router, prefix="/api", tags=["Merkle"])
app.include_router(partenaires_router, prefix="/api", tags=["Sites partenaires"])
app.include_router(contact_router, prefix="/api", tags=["Contact"])


@app.get("/api/health/live", tags=["Statut"])
def liveness_probe() -> dict:
    """
    Sonde de vie pour HAProxy et Docker : le processus répond, sans plus.

    Elle ne teste ni la base ni les nœuds. Une instance dégradée reste donc
    joignable et renvoie des erreurs explicites (503 « réseau indisponible »)
    au lieu d'être retirée par HAProxy, ce qui couperait aussi le backoffice.
    L'état complet reste sur /api/health (supervision).
    """
    return {"statut": "vivant"}


@app.get("/api/health", response_model=HealthResponse, tags=["Statut"])
def health_check():
    """Endpoint de contrôle complet : processus, stockage, ZKP, nœuds et quorum."""
    backend_stockage = os.getenv("STORE_BACKEND", "memory").lower()
    store_ok = True
    try:
        st = get_store()
        if hasattr(st, "ping"):
            store_ok = bool(st.ping())
    except Exception:
        store_ok = False

    # La simulation ZKP n'est jamais considérée comme disponible en production
    mock_zkp = mock_zkp_demande() and not est_environnement_production()
    zkp_ok = mock_zkp or os.path.isfile(resolve_verification_key_path())

    try:
        sante_noeuds = verifier_sante_noeuds(timeout_sec=0.5)
    except Exception:
        sante_noeuds = {
            "noeuds_configures": len(DEFAULT_NODES),
            "noeuds_disponibles": 0,
            "quorum_atteint": False,
        }

    noeuds_dispos = int(sante_noeuds.get("noeuds_disponibles", 0))
    quorum_ok = bool(sante_noeuds.get("quorum_atteint", False))

    if not store_ok:
        statut = "degrade"
    elif not zkp_ok or not quorum_ok:
        statut = "degrade"
    else:
        statut = "en_ligne"

    return HealthResponse(
        statut=statut,
        service="FaceIn API Gateway",
        version="1.0.0",
        processus="ok",
        stockage=backend_stockage,
        stockage_ok=store_ok,
        zkp_ok=zkp_ok,
        zkp_simulation=mock_zkp,
        noeuds_configures=len(DEFAULT_NODES),
        noeuds_disponibles=noeuds_dispos,
        quorum_atteint=quorum_ok,
    )


@app.get("/api/health/statut", tags=["Statut"])
def statut_public() -> dict:
    """
    Statut global seul, servi au public par NGINX à la place de /api/health.

    Le détail (stockage, nœuds disponibles, quorum, simulation ZKP) aide un
    attaquant à choisir son moment : il reste réservé à la supervision, qui
    interroge chaque instance directement sur le réseau interne.
    """
    return {"statut": health_check().statut}


# Pages statiques du backoffice (servies via NGINX sur /backoffice/). La démo
# partenaire n'est pas servie ici : NGINX la sert sur https://localhost:8443/demo/
# et partner-demo/server.py en local ; une seule copie, aucune divergence (K3).
PROJECT_ROOT = os.path.dirname(BASE_DIR)
BACKOFFICE_DIR = os.path.join(PROJECT_ROOT, "backoffice")
if not os.path.isdir(BACKOFFICE_DIR):
    BACKOFFICE_DIR = os.path.join(BASE_DIR, "backoffice")

if os.path.isdir(BACKOFFICE_DIR):
    app.mount("/backoffice", StaticFiles(directory=BACKOFFICE_DIR, html=True), name="backoffice")


@app.get("/", tags=["Statut"])
def root_status():
    return health_check()


if __name__ == "__main__":
    import uvicorn

    port = int(os.getenv("PORT", "8000"))
    host = os.getenv("HOST", "0.0.0.0")
    uvicorn.run("main:app", host=host, port=port, reload=True)
