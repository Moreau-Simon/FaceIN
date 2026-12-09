#!/usr/bin/env bash
# ==============================================================================
# FaceIn - Cérémonie Groth16 de phase 2 à plusieurs contributeurs (audit C12)
# ==============================================================================
# La clé de prouveur livrée (client_api/circuit/distance.zkey) porte la liste
# de ses contributions. Elle est sûre tant qu'AU MOINS UN contributeur a fait
# sa contribution honnêtement (aléa jamais conservé). Chaque membre de l'équipe
# ajoute donc la sienne, sur sa propre machine, l'un après l'autre :
#
#   ./ceremonie.sh contribuer "Prénom Nom"
#       ajoute une contribution (aléa tiré localement, jamais écrit sur disque),
#       vérifie la nouvelle clé et republie les artefacts (pop-up, site React,
#       nœuds, SHA256SUMS). Committer ensuite les fichiers modifiés pour que le
#       contributeur suivant parte de cette clé.
#
#   ./ceremonie.sh finaliser <balise_hex>
#       dernière étape : balise aléatoire publique (par exemple la valeur d'un
#       tour drand annoncé à l'avance, https://drand.love), que personne ne
#       pouvait prévoir. Aucune contribution n'est possible ensuite.
#
#   ./ceremonie.sh verifier
#       vérifie toute la chaîne (Powers of Tau public -> circuit -> chaque
#       contribution -> clé livrée) et liste les contributions. Exige circom
#       (version CIRCOM_VERSION) pour recompiler distance.r1cs.
#
#   ./ceremonie.sh publier <fichier.zkey>   (utilisé par build.sh)
#
# Après toute modification de la clé : relancer les tests (circuit-empreintes,
# api/tests/test_zkp_crypto.py) puis reconstruire les images (docker compose
# build) pour que les nœuds et l'API chargent la nouvelle clé de vérification.
# ==============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"
export PATH="./node_modules/.bin:$PATH"

CIRCOM_VERSION="2.2.3"   # identique à CIRCOM_VERSION de .github/workflows/ci.yml
BUILD_DIR="build"
PTAU_FILE="pot15_final.ptau"
ZKEY_LIVREE="../client_api/circuit/distance.zkey"
VK_LIVREE="../nodes/shared/verification_key.json"

alea() {
    if [ -n "${CONTRIBUTOR_ENTROPY:-}" ]; then
        printf '%s' "$CONTRIBUTOR_ENTROPY"
    else
        node -e 'process.stdout.write(require("crypto").randomBytes(64).toString("hex"))'
    fi
}

compiler() {
    if ! command -v circom > /dev/null 2>&1; then
        echo "[ERREUR] circom ${CIRCOM_VERSION} introuvable (https://github.com/iden3/circom/releases/tag/v${CIRCOM_VERSION})." >&2
        exit 1
    fi
    local version
    version="$(circom --version | grep -oE '[0-9]+\.[0-9]+\.[0-9]+' | head -1)"
    if [ "$version" != "$CIRCOM_VERSION" ]; then
        echo "[ERREUR] circom ${version} : la version ${CIRCOM_VERSION} est exigée (sinon" >&2
        echo "  distance.r1cs et distance.wasm diffèrent de ceux de la clé livrée)." >&2
        exit 1
    fi
    mkdir -p "$BUILD_DIR"
    circom distance.circom --r1cs --wasm --sym -o "$BUILD_DIR" -l node_modules > /dev/null
}

publier() {
    # Clé de vérification, prouveur (wasm + zkey) et empreintes SHA-256 (C6) :
    # client_api/tests/circuit-empreintes échoue si un fichier livré est
    # remplacé sans régénérer SHA256SUMS.
    local zkey="$1"
    snarkjs zkey export verificationkey "$zkey" "${BUILD_DIR}/verification_key.json" > /dev/null
    cp -f "${BUILD_DIR}/verification_key.json" "$VK_LIVREE"
    local wasm="${BUILD_DIR}/distance_js/distance.wasm"
    [ -f "$wasm" ] || wasm="../client_api/circuit/distance.wasm"
    for cible in "../client_api/circuit" "../frontend/public/facein/circuit"; do
        if [ -d "$cible" ]; then
            [ "$(cd "$(dirname "$wasm")" && pwd)" = "$(cd "$cible" && pwd)" ] || cp -f "$wasm" "$cible/distance.wasm"
            cp -f "$zkey" "$cible/distance.zkey"
        fi
    done
    node -e '
        const fs = require("fs"), crypto = require("crypto"), path = require("path");
        const [sortie, ...fichiers] = process.argv.slice(1);
        const lignes = fichiers.map((f) =>
            crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex") + "  " + path.basename(f));
        fs.writeFileSync(sortie, lignes.join("\n") + "\n");
    ' ../client_api/circuit/SHA256SUMS ../client_api/circuit/distance.wasm \
        ../client_api/circuit/distance.zkey "$VK_LIVREE"
    echo "✓ Artefacts publiés ; empreintes (client_api/circuit/SHA256SUMS) :"
    cat ../client_api/circuit/SHA256SUMS
}

commande="${1:-}"
case "$commande" in
    contribuer)
        nom="${2:?usage : ./ceremonie.sh contribuer \"Prénom Nom\"}"
        mkdir -p "$BUILD_DIR"
        snarkjs zkey contribute "$ZKEY_LIVREE" "${BUILD_DIR}/contribution.zkey" \
            --name="$nom" -e="$(alea)" > /dev/null
        echo "✓ Contribution de « $nom » ajoutée."
        if command -v circom > /dev/null 2>&1; then
            compiler
            snarkjs zkey verify "${BUILD_DIR}/distance.r1cs" "$PTAU_FILE" "${BUILD_DIR}/contribution.zkey"
        else
            echo "circom absent : vérification complète à faire avec ./ceremonie.sh verifier."
        fi
        publier "${BUILD_DIR}/contribution.zkey"
        ;;
    finaliser)
        balise="${2:?usage : ./ceremonie.sh finaliser <balise_hex>}"
        if ! [[ "$balise" =~ ^[0-9a-fA-F]{64,}$ ]]; then
            echo "[ERREUR] balise attendue : au moins 64 caractères hexadécimaux." >&2
            exit 1
        fi
        mkdir -p "$BUILD_DIR"
        snarkjs zkey beacon "$ZKEY_LIVREE" "${BUILD_DIR}/finale.zkey" "$balise" 10 \
            --name="Balise aléatoire finale" > /dev/null
        compiler
        snarkjs zkey verify "${BUILD_DIR}/distance.r1cs" "$PTAU_FILE" "${BUILD_DIR}/finale.zkey"
        publier "${BUILD_DIR}/finale.zkey"
        ;;
    verifier)
        bash ./ptau.sh
        compiler
        cmp -s "${BUILD_DIR}/distance_js/distance.wasm" ../client_api/circuit/distance.wasm \
            || { echo "[ERREUR] distance.wasm livré ≠ wasm recompilé (version de circom ?)." >&2; exit 1; }
        snarkjs zkey verify "${BUILD_DIR}/distance.r1cs" "$PTAU_FILE" "$ZKEY_LIVREE"
        snarkjs zkey export verificationkey "$ZKEY_LIVREE" "${BUILD_DIR}/vk_verifiee.json" > /dev/null
        node -e '
            const fs = require("fs");
            const a = JSON.stringify(JSON.parse(fs.readFileSync(process.argv[1])));
            const b = JSON.stringify(JSON.parse(fs.readFileSync(process.argv[2])));
            if (a !== b) { console.error("[ERREUR] clé de vérification des nœuds ≠ clé livrée"); process.exit(1); }
        ' "${BUILD_DIR}/vk_verifiee.json" "$VK_LIVREE"
        echo "✓ Chaîne complète vérifiée : Powers of Tau public -> circuit -> contributions -> clés livrées."
        ;;
    publier)
        publier "${2:?usage : ./ceremonie.sh publier <fichier.zkey>}"
        ;;
    *)
        sed -n '2,31p' "$0"
        exit 2
        ;;
esac
