FROM postgres:16-bookworm

RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 python3-venv curl \
    && rm -rf /var/lib/apt/lists/*

RUN python3 -m venv /opt/patroni \
    && /opt/patroni/bin/pip install --no-cache-dir "patroni[etcd3]==4.0.6" "psycopg2-binary==2.9.10"

ENV PATH="/opt/patroni/bin:${PATH}"
ENV PGDATA="/var/lib/postgresql/pgdata"

COPY patroni/patroni.yml /etc/patroni.yml
COPY patroni/post_bootstrap.sh /usr/local/bin/facein-post-bootstrap
COPY patroni/entrypoint.py /usr/local/bin/facein-patroni-entrypoint.py
# Activation de l'authentification etcd (service etcd-auth de docker-compose.yml)
COPY patroni/etcd_auth.py /usr/local/bin/facein-etcd-auth.py
COPY 01_schema.sql /usr/local/share/facein/01_schema.sql
# Migrations des volumes existants et commande facein-migrer (database/README.md)
COPY migrations/ /usr/local/share/facein/migrations/
COPY patroni/migrer.sh /usr/local/bin/facein-migrer

# Fins de ligne LF garanties même si le dépôt a été extrait sous Windows en
# CRLF : sinon « #!/bin/sh\r » est introuvable et le bootstrap Patroni échoue.
RUN sed -i 's/\r$//' \
        /etc/patroni.yml \
        /usr/local/bin/facein-post-bootstrap \
        /usr/local/bin/facein-patroni-entrypoint.py \
        /usr/local/bin/facein-etcd-auth.py \
        /usr/local/bin/facein-migrer \
        /usr/local/share/facein/01_schema.sql \
        /usr/local/share/facein/migrations/*.sql \
    && chmod 0755 /usr/local/bin/facein-post-bootstrap /usr/local/bin/facein-migrer

USER postgres

ENTRYPOINT ["python", "/usr/local/bin/facein-patroni-entrypoint.py"]
