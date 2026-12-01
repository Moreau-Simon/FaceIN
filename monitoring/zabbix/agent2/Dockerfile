# Zabbix Agent 2 + collecteur FaceIN (contexte de build : monitoring/zabbix)
FROM zabbix/zabbix-agent2:alpine-7.0-latest

USER root

# python3 + deux bibliothèques empaquetées par Alpine : lecture des certificats
# X.509 (cryptography) et requêtes SQL de supervision (psycopg2).
RUN apk add --no-cache python3 py3-cryptography py3-psycopg2

COPY facein_check.py /usr/local/lib/facein/facein_check.py
# Dossier inclus par la configuration de l'image officielle (Include=/etc/zabbix/zabbix_agentd.d/*.conf)
COPY agent2/facein.conf /etc/zabbix/zabbix_agentd.d/facein.conf

# Fins de ligne LF garanties (dépôt éventuellement extrait sous Windows),
# fichiers en lecture seule pour l'utilisateur de l'agent.
RUN sed -i 's/\r$//' /usr/local/lib/facein/facein_check.py /etc/zabbix/zabbix_agentd.d/facein.conf \
    && chmod 0755 /usr/local/lib/facein \
    && chmod 0644 /usr/local/lib/facein/facein_check.py /etc/zabbix/zabbix_agentd.d/facein.conf

# Utilisateur non privilégié de l'image officielle (uid 1997)
USER 1997
