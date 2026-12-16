"""
Active l'authentification du cluster etcd utilisé par Patroni (audit R3).

Sans authentification, tout conteneur qui atteint le port 2379 (réseau
reseau-patroni) peut réécrire les clés Patroni et provoquer une bascule ou un
split-brain. Ce script, lancé une fois par le service etcd-auth avant Patroni :

  - crée l'utilisateur « root » (rôle root), nécessaire à l'activation ;
  - crée le rôle « patroni », limité en lecture/écriture au préfixe /service/
    (namespace de patroni.yml), et l'utilisateur « patroni » qui le porte ;
  - active l'authentification.

Il est idempotent : si l'authentification est déjà active, il se connecte en
root, réapplique les droits et met à jour le mot de passe de « patroni »
(rotation). Il passe par l'API HTTP v3 d'etcd (l'image etcd n'a pas de shell).

Variables : ETCD_ENDPOINTS, ETCD_ROOT_PASSWORD, ETCD_PATRONI_PASSWORD.
"""

import base64
import json
import os
import ssl
import sys
import time
import urllib.error
import urllib.request

PREFIXE = "/service/"
FIN_PREFIXE = "/service0"  # « / » + 1 : fin exclusive de la plage du préfixe
DELAI_S = 90
# etcd en TLS (scripts/creation_cert_db.sh) : autorité de la base vérifiée.
CONTEXTE_TLS = ssl.create_default_context(cafile=os.environ.get("ETCD_CACERT", "/certs/ca.crt"))


def requis(nom: str) -> str:
    valeur = os.environ.get(nom, "")
    if len(valeur) < 12:
        sys.exit(f"[etcd-auth] {nom} doit contenir au moins 12 caractères.")
    return valeur


def b64(texte: str) -> str:
    return base64.b64encode(texte.encode()).decode()


class Etcd:
    def __init__(self, url: str):
        self.url = url.rstrip("/")
        self.jeton = None

    def appel(self, chemin: str, corps: dict):
        """(succès, message d'erreur etcd) pour POST /v3/<chemin>."""
        entetes = {"Content-Type": "application/json"}
        if self.jeton:
            entetes["Authorization"] = self.jeton
        requete = urllib.request.Request(
            f"{self.url}/v3/{chemin}", data=json.dumps(corps).encode(), headers=entetes, method="POST"
        )
        try:
            with urllib.request.urlopen(requete, timeout=5, context=CONTEXTE_TLS) as reponse:
                return True, json.loads(reponse.read() or b"{}")
        except urllib.error.HTTPError as erreur:
            try:
                message = json.loads(erreur.read() or b"{}").get("error", "")
            except ValueError:
                message = ""
            return False, message or f"HTTP {erreur.code}"

    def exiger(self, chemin: str, corps: dict, tolere: str = "already exists"):
        ok, rep = self.appel(chemin, corps)
        if not ok and tolere not in rep:
            sys.exit(f"[etcd-auth] {chemin} refusé : {rep}")
        return rep


def joindre(endpoints):
    fin = time.time() + DELAI_S
    while time.time() < fin:
        for url in endpoints:
            try:
                with urllib.request.urlopen(f"{url.rstrip('/')}/version", timeout=3,
                                            context=CONTEXTE_TLS):
                    return Etcd(url)
            except (urllib.error.URLError, OSError):
                continue
        time.sleep(2)
    sys.exit(f"[etcd-auth] aucun membre etcd joignable : {', '.join(endpoints)}")


def main() -> None:
    endpoints = [e for e in os.environ.get(
        "ETCD_ENDPOINTS", "https://etcd-1:2379,https://etcd-2:2379,https://etcd-3:2379"
    ).split(",") if e]
    mdp_root = requis("ETCD_ROOT_PASSWORD")
    mdp_patroni = requis("ETCD_PATRONI_PASSWORD")
    etcd = joindre(endpoints)

    ok, rep = etcd.appel("auth/authenticate", {"name": "root", "password": mdp_root})
    deja_active = ok
    if ok:
        etcd.jeton = rep["token"]
    elif "not enabled" not in rep:
        sys.exit(f"[etcd-auth] authentification root impossible : {rep}")

    if not deja_active:
        etcd.exiger("auth/user/add", {"name": "root", "password": mdp_root})
        etcd.exiger("auth/role/add", {"name": "root"})
        etcd.exiger("auth/user/grant", {"user": "root", "role": "root"})

    etcd.exiger("auth/role/add", {"name": "patroni"})
    etcd.exiger("auth/role/grant", {
        "name": "patroni",
        "perm": {"permType": "READWRITE", "key": b64(PREFIXE), "range_end": b64(FIN_PREFIXE)},
    })
    rep = etcd.exiger("auth/user/add", {"name": "patroni", "password": mdp_patroni})
    if "already exists" in str(rep):
        etcd.exiger("auth/user/changepw", {"name": "patroni", "password": mdp_patroni})
    etcd.exiger("auth/user/grant", {"user": "patroni", "role": "patroni"})

    if not deja_active:
        etcd.exiger("auth/enable", {}, tolere="never")
        print("[etcd-auth] authentification etcd activée (utilisateur patroni limité à /service/).")
    else:
        print("[etcd-auth] authentification déjà active : droits et mot de passe de patroni à jour.")


if __name__ == "__main__":
    main()
