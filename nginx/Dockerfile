# ==============================================================================
# Image NGINX de FaceIN : point d'entrée HTTPS et site React (frontend/).
# Contexte de build : ./frontend (voir docker-compose.yml, service nginx).
#   docker build -f nginx/Dockerfile frontend
#
# 1. Étape « build » : installation reproductible (package-lock.json) puis
#    vérification TypeScript et build Vite (npm run build) -> /app/dist.
# 2. Étape finale : NGINX ne contient que les fichiers statiques compilés.
#    Ni Node.js ni les sources ne sont présents dans l'image servie.
#
# nginx.conf, les certificats et la démo partenaire restent montés par Compose
# en lecture seule : les modifier ne demande pas de reconstruire l'image.
# Un échec du build React fait échouer « docker compose up --build ».
# ==============================================================================

FROM node:22-alpine AS build

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY . .
RUN npm run build

FROM nginx:stable-alpine

COPY --from=build /app/dist /usr/share/nginx/html
