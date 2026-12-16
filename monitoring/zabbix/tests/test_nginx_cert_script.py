"""Vérifie les permissions Linux produites par le générateur de certificats."""

import json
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


@pytest.mark.skipif(os.name != "nt", reason="les ACL Windows ne s'appliquent pas sous POSIX")
def test_cles_privees_powershell_ont_des_acl_restrictives(tmp_path):
    powershell = shutil.which("pwsh") or shutil.which("powershell")
    openssl = shutil.which("openssl")
    if not powershell or not openssl:
        pytest.skip("PowerShell et openssl sont requis")

    projet = tmp_path / "projet"
    scripts = projet / "scripts"
    scripts.mkdir(parents=True)
    source = Path(__file__).resolve().parents[3] / "scripts" / "creation_cert_nginx.ps1"
    script = scripts / source.name
    shutil.copy2(source, script)
    subprocess.run([powershell, "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(script)],
                   check=True, capture_output=True, text=True)

    nginx = projet / "certs" / "nginx"
    controle = r"""
$root = $env:FACEIN_ACL_TEST_DIR
$user = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$result = foreach ($name in @('ca.key', 'privkey.pem')) {
    $acl = Get-Acl -LiteralPath (Join-Path $root $name)
    [pscustomobject]@{
        Name = $name
        Protected = $acl.AreAccessRulesProtected
        UserSid = $user
        Rules = @($acl.Access | ForEach-Object {
            [pscustomobject]@{
                Sid = $_.IdentityReference.Translate(
                    [System.Security.Principal.SecurityIdentifier]).Value
                Type = $_.AccessControlType.ToString()
                Rights = $_.FileSystemRights.ToString()
            }
        })
    }
}
ConvertTo-Json -InputObject $result -Depth 4 -Compress
"""
    environnement = os.environ.copy()
    environnement["FACEIN_ACL_TEST_DIR"] = str(nginx)
    resultat = subprocess.run(
        [powershell, "-NoProfile", "-Command", controle],
        check=True, capture_output=True, text=True, env=environnement,
    )
    acl = {entree["Name"]: entree for entree in json.loads(resultat.stdout)}
    for nom in ("ca.key", "privkey.pem"):
        assert acl[nom]["Protected"] is True
        assert {rule["Sid"] for rule in acl[nom]["Rules"]} <= {
            acl[nom]["UserSid"], "S-1-5-18"
        }
        assert all(rule["Type"] == "Allow" for rule in acl[nom]["Rules"])
    assert all("FullControl" in rule["Rights"] for rule in acl["ca.key"]["Rules"])
    cle_serveur = {rule["Sid"]: rule["Rights"] for rule in acl["privkey.pem"]["Rules"]}
    assert "Read" in cle_serveur[acl["privkey.pem"]["UserSid"]]
    assert "FullControl" in cle_serveur["S-1-5-18"]
