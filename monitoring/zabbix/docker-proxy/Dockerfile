# Proxy Docker en lecture seule pour la supervision (voir proxy.py)
FROM python:3.12-slim

COPY proxy.py /usr/local/bin/facein-docker-ro.py
RUN sed -i 's/\r$//' /usr/local/bin/facein-docker-ro.py && chmod 0755 /usr/local/bin/facein-docker-ro.py

# Le socket Docker n'est lisible que par root : seul ce conteneur, isolé sur le
# réseau de supervision dédié, s'exécute ainsi. Son API est publiée uniquement
# sur le loopback de VM1 (127.0.0.1:${FACEIN_DOCKER_PROXY_PORT:-2375}).
EXPOSE 2375
CMD ["python", "/usr/local/bin/facein-docker-ro.py"]
