# Important : ce Dockerfile attend un contexte de build = ./nodes
# (et non ./nodes/node), pour pouvoir copier aussi shared/.
# Voir docker-compose.yml : context: ./nodes, dockerfile: node/Dockerfile

# Node.js 22 LTS et snarkjs (version épinglée) pour la vérification Groth16 :
# installés dans l'image Node officielle, puis seuls le binaire node et le module
# snarkjs sont copiés (les paquets Debian nodejs/npm, en fin de vie, ne le sont plus).
FROM node:22-trixie-slim AS node
RUN npm install -g --no-audit --no-fund snarkjs@0.7.5

FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1

WORKDIR /app

COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules/snarkjs /usr/local/lib/node_modules/snarkjs
RUN ln -s /usr/local/lib/node_modules/snarkjs/build/cli.cjs /usr/local/bin/snarkjs \
    && chmod 0755 /usr/local/lib/node_modules/snarkjs/build/cli.cjs \
    && node --version && snarkjs --version | head -1

COPY node/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY node/ .
COPY shared/ /app/shared
COPY shared/verification_key.json /app/shared/verification_key.json

# Compilation gRPC Protobuf
RUN python -m grpc_tools.protoc \
    -I /app/shared/proto \
    --python_out=/app \
    --grpc_python_out=/app \
    /app/shared/proto/verification.proto \
    /app/shared/proto/sync.proto \
    /app/shared/proto/revocation.proto \
    /app/shared/proto/consensus.proto

# Répertoire persistant et utilisateur système non privilégié
RUN mkdir -p /app/data \
    && groupadd --gid 10001 facein \
    && useradd --uid 10001 --gid 10001 --no-create-home --shell /usr/sbin/nologin facein \
    && chown -R facein:facein /app

USER facein

HEALTHCHECK --interval=10s --timeout=5s --start-period=10s --retries=6 \
    CMD ["python", "-m", "healthcheck"]

CMD ["python", "main.py"]
