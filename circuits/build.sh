#!/usr/bin/env bash
# ==============================================================================
# FaceIn - Script de compilation et configuration ZKP (Groth16)
# ==============================================================================
# Ce script prépare le circuit ZKP pour la vérification biométrique :
# 1. Crée le répertoire build/
# 2. Compile le circuit distance.circom (R1CS, WASM, symboles)
# 3. Récupère le Powers of Tau PUBLIC de la cérémonie Hermez (ptau.sh : 54
#    contributeurs, empreinte BLAKE2b vérifiée) : plus aucune phase 1 locale
# 4. Effectue le setup Groth16 (phase 2 propre au circuit)
# 5. Apporte la première contribution de phase 2 ; les membres de l'équipe
#    ajoutent ensuite les leurs avec ./ceremonie.sh (docs/SECURITE_PREUVE.md)
# 6. Vérifie la chaîne, exporte la clé de vérification et publie les artefacts
#
# ATTENTION : relancer build.sh REMPLACE la clé livrée et efface les
# contributions déjà faites. Pour une contribution, utiliser ./ceremonie.sh.
# ==============================================================================

set -euo pipefail

# Se positionner dans le dossier du script (circuits/)
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

# Ajouter node_modules/.bin au PATH pour utiliser snarkjs local si besoin
export PATH="./node_modules/.bin:$PATH"

# Couleurs pour l'affichage console
GREEN='\033[0;32m'
BLUE='\033[0;34m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
NC='\033[0m' # No Color

echo -e "${BLUE}================================================================${NC}"
echo -e "${BLUE}           FaceIn - Compilation du Circuit ZKP Groth16           ${NC}"
echo -e "${BLUE}================================================================${NC}"

# ------------------------------------------------------------------------------
# 1. Vérification des prérequis
# ------------------------------------------------------------------------------
if ! command -v circom &> /dev/null; then
    echo -e "${RED}[ERREUR] 'circom' n'est pas installé ou introuvable dans le PATH.${NC}"
    echo -e "Installer circom 2.2.3 (même version que la CI et que les clés livrées) :"
    echo -e "  https://github.com/iden3/circom/releases/tag/v2.2.3"
    exit 1
fi

if ! command -v snarkjs &> /dev/null; then
    echo -e "${RED}[ERREUR] 'snarkjs' n'est pas installé.${NC}"
    echo -e "Installez les dépendances avec : npm install"
    exit 1
fi

# ------------------------------------------------------------------------------
# 2. Création du répertoire de sortie build/
# ------------------------------------------------------------------------------
BUILD_DIR="build"
echo -e "${YELLOW}[1/6] Création du répertoire ${BUILD_DIR}/...${NC}"
mkdir -p "$BUILD_DIR"

# ------------------------------------------------------------------------------
# 3. Compilation du circuit circom
# ------------------------------------------------------------------------------
echo -e "${YELLOW}[2/6] Compilation de distance.circom...${NC}"
circom distance.circom --r1cs --wasm --sym -o "$BUILD_DIR" -l node_modules

echo -e "${GREEN}✓ Circuit compilé avec succès dans ${BUILD_DIR}/${NC}"

# ------------------------------------------------------------------------------
# 4. Powers of Tau public (phase 1)
# ------------------------------------------------------------------------------
PTAU_FILE="pot15_final.ptau"
echo -e "${YELLOW}[3/6] Powers of Tau public (${PTAU_FILE})...${NC}"
bash ./ptau.sh

# ------------------------------------------------------------------------------
# 5. Groth16 Setup initial (phase 2 spécifique au circuit)
# ------------------------------------------------------------------------------
ZKEY_INIT="${BUILD_DIR}/distance_0000.zkey"
echo -e "${YELLOW}[4/6] Génération du setup Groth16 initial (${ZKEY_INIT})...${NC}"
snarkjs groth16 setup "${BUILD_DIR}/distance.r1cs" "$PTAU_FILE" "$ZKEY_INIT"
echo -e "${GREEN}✓ Setup initial terminé.${NC}"

# ------------------------------------------------------------------------------
# 6. Première contribution de phase 2 (aléa tiré en mémoire, jamais écrit)
# ------------------------------------------------------------------------------
ZKEY_FINAL="${BUILD_DIR}/distance.zkey"
CONTRIBUTEUR="${FACEIN_CONTRIBUTOR:-Contribution initiale}"
echo -e "${YELLOW}[5/6] Contribution « ${CONTRIBUTEUR} » (${ZKEY_FINAL})...${NC}"
if [ -n "${CONTRIBUTOR_ENTROPY:-}" ]; then
    ENTROPY_ZKEY="$CONTRIBUTOR_ENTROPY"
else
    ENTROPY_ZKEY="$(node -e 'process.stdout.write(require("crypto").randomBytes(64).toString("hex"))')"
fi
snarkjs zkey contribute "$ZKEY_INIT" "$ZKEY_FINAL" --name="$CONTRIBUTEUR" -e="$ENTROPY_ZKEY" > /dev/null
unset ENTROPY_ZKEY
rm -f "$ZKEY_INIT"
snarkjs zkey verify "${BUILD_DIR}/distance.r1cs" "$PTAU_FILE" "$ZKEY_FINAL"
echo -e "${GREEN}✓ Clé de prouveur générée et vérifiée.${NC}"

# ------------------------------------------------------------------------------
# 7. Clé de vérification, livraison des artefacts et empreintes (C6)
# ------------------------------------------------------------------------------
echo -e "${YELLOW}[6/6] Publication (clé de vérification, prouveur, SHA256SUMS)...${NC}"
bash ./ceremonie.sh publier "$ZKEY_FINAL"

# ------------------------------------------------------------------------------
# Résumé et fichiers générés
# ------------------------------------------------------------------------------
echo -e "\n${BLUE}================================================================${NC}"
echo -e "${GREEN}✓ Compilation et configuration Groth16 terminées avec succès !${NC}"
echo -e "${BLUE}================================================================${NC}"
echo -e "Fichiers produits dans ${BUILD_DIR}/ :"
echo -e "  - ${BUILD_DIR}/distance.r1cs             (Système de contraintes R1CS)"
echo -e "  - ${BUILD_DIR}/distance_js/distance.wasm (Générateur de témoin WebAssembly)"
echo -e "  - ${BUILD_DIR}/distance.sym              (Table des symboles de signaux)"
echo -e "  - ${BUILD_DIR}/distance.zkey             (Clé de prouveur pour générer des preuves)"
echo -e "  - ${BUILD_DIR}/verification_key.json     (Clé publique pour vérifier les preuves)"
echo -e "Contributions suivantes : ./ceremonie.sh contribuer \"Prénom Nom\""
echo -e "${BLUE}================================================================${NC}"
