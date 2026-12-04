# Passerelle de collecte en lecture seule (contexte de build : monitoring/zabbix)
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

# psycopg2 : collecte SQL (rôle zabbix_monitor, lecture seule)
RUN pip install --no-cache-dir "psycopg2-binary==2.9.10"

COPY facein_check.py /opt/facein/facein_check.py
COPY readonly-proxy/proxy.py /opt/facein/proxy.py
RUN sed -i 's/\r$//' /opt/facein/facein_check.py /opt/facein/proxy.py \
    && chmod 0755 /opt/facein \
    && chmod 0644 /opt/facein/facein_check.py /opt/facein/proxy.py

# Dans la passerelle, le collecteur interroge directement les services Docker
# (valeurs par défaut de facein_check.py) : il ne repasse jamais par une passerelle.
ENV FACEIN_PASSERELLE_URL=""

USER 65532:65532
EXPOSE 8000
CMD ["python", "/opt/facein/proxy.py"]
