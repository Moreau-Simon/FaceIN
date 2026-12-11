#!/usr/bin/env bash
# ==============================================================================
# Certificats TLS internes de la base de données (audit M2) :
#   - etcd-1/2/3 : clients (Patroni, etcd-auth) et pairs (réplication Raft) en TLS ;
#   - pg-1/2/3   : PostgreSQL (ssl=on, réplication et clients en hostssl) et API
#                  REST Patroni (HTTPS sur 8008, vérifiée par HAProxy et la supervision).
#
# Autorité dédiée, distincte de celle des nœuds gRPC : certs/db/ca.crt et ca.key.
# Une autorité existante est réutilisée (renouveler les certificats sans changer
# la confiance) ; la supprimer pour en créer une nouvelle.
#
#   bash scripts/creation_cert_db.sh            # 825 jours (VM)
#   FACEIN_DB_CERT_DAYS=1 bash scripts/creation_cert_db.sh   # tests / CI
#
# Sous Windows (Git Bash) : MSYS_NO_PATHCONV=1 bash scripts/creation_cert_db.sh
#
# Les clés sont lisibles par les conteneurs (etcd : root ; Patroni : uid 999) :
# sur une VM, restreindre ensuite avec
#   sudo chown 999:999 certs/db/pg-*.key && sudo chmod 600 certs/db/*.key
# (etcd, exécuté en root, lit ses clés quel que soit leur propriétaire).
# ==============================================================================
set -euo pipefail

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
# Chemins relatifs à la racine du dépôt : l'OpenSSL Windows ne lit pas les
# chemins /c/... de Git Bash.
cd -- "${script_dir}/.."
out_dir="${FACEIN_DB_CERTS_DIR:-certs/db}"
days="${FACEIN_DB_CERT_DAYS:-825}"
ca_key="${out_dir}/ca.key"
ca_cert="${out_dir}/ca.crt"

mkdir -p "$out_dir"
travail="$(mktemp -d "${out_dir}/.tmp.XXXXXX")"
trap 'rm -rf -- "${travail}"' EXIT

if [[ ! -f "$ca_key" || ! -f "$ca_cert" ]]; then
    cat > "${travail}/ca.cnf" <<'EOF'
[req]
distinguished_name=dn
prompt=no
x509_extensions=ca_ext
[dn]
CN=FaceIN base de donnees CA
[ca_ext]
basicConstraints=critical,CA:TRUE,pathlen:0
keyUsage=critical,keyCertSign,cRLSign
subjectKeyIdentifier=hash
authorityKeyIdentifier=keyid:always
EOF
    openssl req -x509 -newkey rsa:3072 -sha256 -days "$((days + 30))" -nodes \
        -keyout "$ca_key" -out "$ca_cert" -config "${travail}/ca.cnf"
    chmod 600 "$ca_key"
    printf 'Autorité créée : %s\n' "$ca_cert"
else
    printf 'Autorité existante réutilisée : %s\n' "$ca_cert"
fi
chmod 644 "$ca_cert"

for service in etcd-1 etcd-2 etcd-3 pg-1 pg-2 pg-3; do
    key="${out_dir}/${service}.key"
    cert="${out_dir}/${service}.crt"
    openssl req -new -newkey rsa:2048 -sha256 -nodes \
        -keyout "$key" -out "${travail}/${service}.csr" -subj "/CN=${service}"
    chmod 644 "$key"
    cat > "${travail}/${service}.ext" <<EOF
basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth,clientAuth
subjectAltName=DNS:${service},DNS:localhost,IP:127.0.0.1
# Explicites : OpenSSL 1.1.1 (WSL) ne les ajoute pas, et Python >= 3.13
# (etcd-auth) refuse un certificat sans Authority Key Identifier.
subjectKeyIdentifier=hash
authorityKeyIdentifier=keyid,issuer
EOF
    openssl x509 -req -in "${travail}/${service}.csr" \
        -CA "$ca_cert" -CAkey "$ca_key" -CAcreateserial -CAserial "${travail}/ca.srl" \
        -days "$days" -sha256 -extfile "${travail}/${service}.ext" -out "$cert"
    openssl verify -purpose sslserver -verify_hostname "$service" -CAfile "$ca_cert" "$cert"
done
printf 'Certificats de la base créés dans %s (validité %s jours).\n' "$out_dir" "$days"
