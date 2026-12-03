# Genere une CA racine dediee a NGINX et le certificat serveur associe.
# Les fichiers sont écrits dans certs\nginx\ (ignoré par Git).
param([switch]$Force)

$ErrorActionPreference = "Stop"

$projectRoot = Split-Path -Parent $PSScriptRoot
$outDir = Join-Path $projectRoot "certs\nginx"

$serverName = "nginx"
$caKey = Join-Path $outDir "ca.key"
$caCrt = Join-Path $outDir "ca.crt"
$caCnf = Join-Path $outDir "ca.cnf"
$key = Join-Path $outDir "privkey.pem"
$csr = Join-Path $outDir "nginx.csr"
$crt = Join-Path $outDir "nginx.crt"
$cnf = Join-Path $outDir "nginx.cnf"
$ext = Join-Path $outDir "nginx.ext"
$fullchain = Join-Path $outDir "fullchain.pem"

function Set-PrivateKeyAcl {
    param(
        [Parameter(Mandatory = $true)][string]$Path,
        [Parameter(Mandatory = $true)][System.Security.AccessControl.FileSystemRights]$UserRights
    )

    $identity = [System.Security.Principal.WindowsIdentity]::GetCurrent()
    $systemSid = New-Object System.Security.Principal.SecurityIdentifier("S-1-5-18")
    $acl = New-Object System.Security.AccessControl.FileSecurity
    $acl.SetAccessRuleProtection($true, $false)
    $acl.SetOwner($identity.User)
    $acl.AddAccessRule([System.Security.AccessControl.FileSystemAccessRule]::new(
        $identity.User,
        $UserRights,
        [System.Security.AccessControl.AccessControlType]::Allow
    ))
    $acl.AddAccessRule([System.Security.AccessControl.FileSystemAccessRule]::new(
        $systemSid,
        [System.Security.AccessControl.FileSystemRights]::FullControl,
        [System.Security.AccessControl.AccessControlType]::Allow
    ))
    Set-Acl -LiteralPath $Path -AclObject $acl
}

$existingFiles = @($caKey, $caCrt, $key, $crt, $fullchain) |
    Where-Object { Test-Path -LiteralPath $_ }
if (-not $Force -and $existingFiles.Count -gt 0) {
    throw "Refus de remplacer des certificats existants : $($existingFiles -join ', '). La régénération remplace la CA et invalide ses certificats ; utilisez -Force explicitement."
}
if ($Force) {
    foreach ($privateKey in @($caKey, $key)) {
        if (Test-Path -LiteralPath $privateKey) {
            Set-PrivateKeyAcl -Path $privateKey `
                -UserRights ([System.Security.AccessControl.FileSystemRights]::FullControl)
        }
    }
}

New-Item -ItemType Directory -Force $outDir | Out-Null

# CA racine auto-signee, reservee a NGINX.
@"
[req]
distinguished_name = dn
prompt = no
x509_extensions = ca_ext
[dn]
CN = FaceIN nginx CA
[ca_ext]
basicConstraints = critical,CA:TRUE
keyUsage = critical,keyCertSign,cRLSign
subjectKeyIdentifier = hash
authorityKeyIdentifier = keyid:always
"@ | Set-Content -Encoding ascii $caCnf

openssl req -x509 -newkey rsa:2048 -sha256 -days 3650 -nodes `
    -keyout $caKey -out $caCrt -config $caCnf
if ($LASTEXITCODE -ne 0) { throw "Echec de generation de la CA NGINX" }
Set-PrivateKeyAcl -Path $caKey `
    -UserRights ([System.Security.AccessControl.FileSystemRights]::FullControl)

# Certificat serveur NGINX, signe par la CA dediee.
@"
[req]
distinguished_name = dn
prompt = no
req_extensions = ext
[dn]
CN = $serverName
[ext]
subjectAltName=DNS:$serverName,DNS:localhost
"@ | Set-Content -Encoding ascii $cnf

openssl genrsa -out $key 2048
if ($LASTEXITCODE -ne 0) { throw "Echec de generation de $key" }
Set-PrivateKeyAcl -Path $key `
    -UserRights ([System.Security.AccessControl.FileSystemRights]::Read)

openssl req -new -key $key -out $csr -config $cnf
if ($LASTEXITCODE -ne 0) { throw "Echec de creation du CSR NGINX" }

@"
subjectAltName=DNS:$serverName,DNS:localhost
extendedKeyUsage=serverAuth
"@ | Set-Content -Encoding ascii $ext

Remove-Item -Force -ErrorAction SilentlyContinue (Join-Path $outDir "ca.srl")

openssl x509 -req -in $csr `
    -CA $caCrt -CAkey $caKey -CAcreateserial `
    -days 365 -sha256 -extfile $ext -out $crt
if ($LASTEXITCODE -ne 0) { throw "Echec de signature du certificat NGINX" }

Get-Content $crt, $caCrt | Set-Content -Encoding ascii $fullchain

openssl verify -CAfile $caCrt $crt
if ($LASTEXITCODE -ne 0) { throw "Echec de verification de la chaine NGINX" }

Write-Host "CA NGINX   : $caCrt"
Write-Host "Certificat : $crt"
Write-Host "Chaine     : $fullchain"
Write-Host "Cle privee : $key"
Write-Host "CN/SAN     : $serverName, localhost"
