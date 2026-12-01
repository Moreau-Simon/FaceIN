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
COPY 01_schema.sql /usr/local/share/facein/01_schema.sql

RUN chmod 0755 /usr/local/bin/facein-post-bootstrap

USER postgres

ENTRYPOINT ["python", "/usr/local/bin/facein-patroni-entrypoint.py"]
