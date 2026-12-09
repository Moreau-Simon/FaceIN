#!/usr/bin/env bash
# ==============================================================================
# FaceIn - Powers of Tau public (phase 1 de la cérémonie Groth16, audit C12)
# ==============================================================================
# Place dans circuits/pot15_final.ptau le fichier public de la cérémonie
# Hermez/Polygon (powersOfTau28_hez_final_15.ptau, 2^15 contraintes, 54
# contributions et une balise aléatoire finale). La phase 1 n'est sûre que si au
# moins UN de ses contributeurs a détruit son aléa : avec un fichier public à
# nombreux contributeurs, personne de l'équipe FaceIN ne connaît ce secret.
#
# Le fichier n'est pas versionné : il est téléchargé s'il manque, puis son
# empreinte BLAKE2b-512 est comparée à celle publiée dans le README de snarkjs
# (https://github.com/iden3/snarkjs#7-prepare-phase-2). Un fichier dont
# l'empreinte diffère est refusé.
#
#   bash circuits/ptau.sh             télécharge et vérifie si nécessaire
#   bash circuits/ptau.sh --complet   vérifie aussi toutes les contributions
#                                     (snarkjs powersoftau verify, plusieurs minutes)
# ==============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"
export PATH="./node_modules/.bin:$PATH"

PTAU_FILE="pot15_final.ptau"
PTAU_URL="${FACEIN_PTAU_URL:-https://circom.info/powersOfTau28_hez_final_15.ptau}"
PTAU_BLAKE2B="982372c867d229c236091f767e703253249a9b432c1710b4f326306bfa2428a17b06240359606cfe4d580b10a5a1f63fbed499527069c18ae17060472969ae6e"

empreinte() {
    node -e '
        const h = require("crypto").createHash("blake2b512");
        const s = require("fs").createReadStream(process.argv[1]);
        s.on("data", (d) => h.update(d));
        s.on("end", () => process.stdout.write(h.digest("hex")));
    ' "$1"
}

if [ -f "$PTAU_FILE" ] && [ "$(empreinte "$PTAU_FILE")" = "$PTAU_BLAKE2B" ]; then
    echo "✓ ${PTAU_FILE} : Powers of Tau public Hermez (empreinte vérifiée)."
else
    if [ -f "$PTAU_FILE" ]; then
        echo "${PTAU_FILE} n'est pas le Powers of Tau public attendu : remplacement."
    fi
    echo "Téléchargement de ${PTAU_URL}…"
    partiel="${PTAU_FILE}.partiel"
    curl -fSL --retry 3 -o "$partiel" "$PTAU_URL"
    obtenue="$(empreinte "$partiel")"
    if [ "$obtenue" != "$PTAU_BLAKE2B" ]; then
        rm -f -- "$partiel"
        echo "[ERREUR] Empreinte BLAKE2b inattendue pour le Powers of Tau téléchargé :" >&2
        echo "  obtenue : $obtenue" >&2
        echo "  attendue: $PTAU_BLAKE2B" >&2
        exit 1
    fi
    mv -f -- "$partiel" "$PTAU_FILE"
    echo "✓ ${PTAU_FILE} téléchargé, empreinte BLAKE2b-512 conforme."
fi

if [ "${1:-}" = "--complet" ]; then
    snarkjs powersoftau verify "$PTAU_FILE"
fi
