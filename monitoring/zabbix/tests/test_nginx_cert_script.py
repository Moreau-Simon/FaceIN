"""Vérifie les permissions Linux produites par le générateur de certificats."""

import os
import shutil
import stat
import subprocess
from pathlib import Path

import pytest


@pytest.mark.skipif(os.name == "nt", reason="les modes POSIX ne s'appliquent pas aux ACL Windows")
def test_certificats_publics_accessibles_et_cles_privees_protegees(tmp_path):
    bash = shutil.which("bash")
    openssl = shutil.which("openssl")
    if not bash or not openssl:
        pytest.skip("bash et openssl sont requis")

    projet = tmp_path / "projet"
    scripts = projet / "scripts"
    scripts.mkdir(parents=True)
    source = Path(__file__).resolve().parents[3] / "scripts" / "creation_cert_nginx.sh"
    script = scripts / source.name
    shutil.copy2(source, script)

    subprocess.run([bash, str(script)], check=True, capture_output=True, text=True)

    certs = projet / "certs"
    nginx = certs / "nginx"
    for dossier in (certs, nginx):
        mode = stat.S_IMODE(dossier.stat().st_mode)
        assert mode & stat.S_IXOTH
        assert not mode & (stat.S_IRGRP | stat.S_IROTH)
    for nom in ("ca.crt", "nginx.crt", "fullchain.pem"):
        assert stat.S_IMODE((nginx / nom).stat().st_mode) & stat.S_IROTH
    for nom in ("ca.key", "privkey.pem"):
        assert stat.S_IMODE((nginx / nom).stat().st_mode) & 0o077 == 0
