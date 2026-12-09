# ==============================================================================
# Dockerfile pour l'API Gateway FaceIn
# Contexte de build recommandé : racine du dépôt (FaceIN/)
# Exemple de build : docker build -t facein-api -f api/Dockerfile .
# ==============================================================================

# Node.js 22 LTS et snarkjs (version épinglée) pour la vérification Groth16 :
# installés dans l'image Node officielle, puis seuls le binaire node et le module
# snarkjs sont copiés (ni npm, ni script d'installation « curl | bash »).
FROM node:22-trixie-slim AS node
RUN npm install -g --no-audit --no-fund snarkjs@0.7.5

FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1

WORKDIR /app

# 1. curl (healthcheck), Node.js et snarkjs
RUN apt-get update && apt-get install -y --no-install-recommends \
    curl \
    ca-certificates \
    && apt-get clean \
    && rm -rf /var/lib/apt/lists/*
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules/snarkjs /usr/local/lib/node_modules/snarkjs
RUN ln -s /usr/local/lib/node_modules/snarkjs/build/cli.cjs /usr/local/bin/snarkjs \
    && chmod 0755 /usr/local/lib/node_modules/snarkjs/build/cli.cjs \
    && node --version && snarkjs --version | head -1

# 2. Copie et installation des dépendances Python
COPY api/requirements.txt /app/requirements.txt
RUN pip install --no-cache-dir -r /app/requirements.txt

# 3. Copie du code source de l'API Gateway
COPY api/ /app
COPY backoffice/ /app/backoffice/

# 4. Copie des fichiers proto et génération du code gRPC
COPY nodes/shared/proto/ /app/proto/
RUN python -m grpc_tools.protoc \
    -I /app/proto \
    --python_out=/app \
    --grpc_python_out=/app \
    /app/proto/verification.proto

# 5. Copie de la clé de vérification du circuit ZKP
RUN mkdir -p /app/circuits/build
COPY nodes/shared/verification_key.json /app/circuits/build/verification_key.json

# 5 bis. Vérificateur Groth16 persistant, partagé avec les nœuds (audit C11).
# La démo partenaire n'est plus copiée ici : NGINX la sert (audit K3).
COPY nodes/shared/zkp/ /app/zkp/

# 6. Utilisateur système non privilégié
RUN groupadd --gid 10001 facein \
    && useradd --uid 10001 --gid 10001 --no-create-home --shell /usr/sbin/nologin facein \
    && chown -R facein:facein /app

USER facein

EXPOSE 8000

HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=5 \
    CMD curl --fail --silent http://127.0.0.1:8000/api/health/live || exit 1

CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]
