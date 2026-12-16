#!/usr/bin/env bash
# Génère une CA racine dédiée à NGINX et le certificat serveur associé.
# Les fichiers sont écrits dans certs/nginx/ (ignoré par Git).
set -euo pipefail

force=0
if [[ "${1:-}" == "--force" && "$#" -eq 1 ]]; then
    force=1
elif [[ "$#" -ne 0 ]]; then
    printf 'Usage: %s [--force]\n' "$0" >&2
    exit 2
fi

umask 077
script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
project_root="$(cd -- "${script_dir}/.." && pwd)"
out_dir="${project_root}/certs/nginx"

server_name="nginx"
ca_key="${out_dir}/ca.key"
ca_crt="${out_dir}/ca.crt"
ca_cnf="${out_dir}/ca.cnf"
key="${out_dir}/privkey.pem"
csr="${out_dir}/nginx.csr"
crt="${out_dir}/nginx.crt"
cnf="${out_dir}/nginx.cnf"
ext="${out_dir}/nginx.ext"
fullchain="${out_dir}/fullchain.pem"

existing=()
for file in "$ca_key" "$ca_crt" "$key" "$crt" "$fullchain"; do
    [[ -e "$file" ]] && existing+=("$file")
done
if (( ${#existing[@]} > 0 && force == 0 )); then
    printf 'Refus de remplacer des certificats existants : %s\n' "${existing[*]}" >&2
    printf 'La régénération remplace la CA et invalide ses certificats ; utilisez --force explicitement.\n' >&2
    exit 1
fi

mkdir -p "$out_dir"
# Public certificates are readable by Zabbix; permit path traversal without
# exposing directory listings or changing existing group permissions.
chmod o+x "${project_root}/certs" "$out_dir"

# CA racine auto-signée, réservée à NGINX.
cat > "$ca_cnf" <<EOF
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
EOF

if ! openssl req -x509 -newkey rsa:2048 -sha256 -days 3650 -nodes \
    -keyout "$ca_key" -out "$ca_crt" -config "$ca_cnf"; then
    printf 'Échec de génération de la CA NGINX\n' >&2
    exit 1
fi
chmod 600 "$ca_key"

# Certificat serveur NGINX, signé par la CA dédiée.
cat > "$cnf" <<EOF
[req]
distinguished_name = dn
prompt = no
req_extensions = ext
[dn]
CN = ${server_name}
[ext]
subjectAltName=DNS:${server_name},DNS:localhost
EOF

if ! openssl genrsa -out "$key" 2048; then
    printf 'Échec de génération de %s\n' "$key" >&2
    exit 1
fi
chmod 600 "$key"

if ! openssl req -new -key "$key" -out "$csr" -config "$cnf"; then
    printf 'Échec de création du CSR NGINX\n' >&2
    exit 1
fi

cat > "$ext" <<EOF
subjectAltName=DNS:${server_name},DNS:localhost
extendedKeyUsage=serverAuth
EOF

rm -f "${out_dir}/ca.srl"
if ! openssl x509 -req -in "$csr" \
    -CA "$ca_crt" -CAkey "$ca_key" -CAcreateserial \
    -days 365 -sha256 -extfile "$ext" -out "$crt"; then
    printf 'Échec de signature du certificat NGINX\n' >&2
    exit 1
fi

cat "$crt" "$ca_crt" > "$fullchain"

if ! openssl verify -CAfile "$ca_crt" "$crt"; then
    printf 'Échec de vérification de la chaîne NGINX\n' >&2
    exit 1
fi

chmod 644 "$ca_crt" "$crt" "$fullchain"

printf 'CA NGINX   : %s\n' "$ca_crt"
printf 'Certificat : %s\n' "$crt"
printf 'Chaîne     : %s\n' "$fullchain"
printf 'Clé privée : %s\n' "$key"
printf 'CN/SAN     : %s, localhost\n' "$server_name"
