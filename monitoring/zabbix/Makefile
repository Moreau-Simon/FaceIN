# Supervision Zabbix de FaceIN — commandes de développement et de test.
# À lancer depuis monitoring/zabbix :   make test
PYTHON ?= python3
COMPOSE = docker compose -f ../../docker-compose.yml -f ../../docker-compose.monitoring.yml
FACEIN_CHECK ?= $(CURDIR)/facein_check.py
FICHIER_ENV ?= /etc/zabbix/facein.env

.PHONY: help installer test lint template verifier-template config setup collecte integration

help:
	@echo "installer          dépendances de développement (pytest, cryptography, psycopg2, PyYAML, flake8)"
	@echo "test               tests unitaires du collecteur et des proxies (sans Docker)"
	@echo "lint               erreurs Python (flake8 E9,F)"
	@echo "template           régénère templates/facein_template.yaml"
	@echo "verifier-template  échoue si le template livré n'est pas à jour"
	@echo "config             valide docker-compose.yml + docker-compose.monitoring.yml"
	@echo "setup              importe le template et lie l'hôte (.env puis ZABBIX_URL, ZABBIX_PASSWORD)"
	@echo "collecte           exécute chaque collecte avec le collecteur natif"
	@echo "integration        tests DESTRUCTIFS (FACEIN_TESTS_DESTRUCTIFS=1, test/préprod uniquement)"

installer:
	$(PYTHON) -m pip install -r requirements-dev.txt

test:
	$(PYTHON) -m pytest tests -q --ignore=tests/integration

lint:
	$(PYTHON) -m flake8 --select=E9,F facein_check.py docker-proxy/proxy.py readonly-proxy/proxy.py scripts templates/generate_template.py tests

template:
	cd templates && $(PYTHON) generate_template.py

verifier-template:
	cp templates/facein_template.yaml /tmp/facein_template.livre.yaml
	cd templates && $(PYTHON) generate_template.py > /dev/null
	diff -q /tmp/facein_template.livre.yaml templates/facein_template.yaml

config:
	$(COMPOSE) config --quiet

setup:
	@if [ -r ../../.env ]; then set -a; . ../../.env; set +a; fi; \
	$(PYTHON) scripts/zabbix_setup.py

collecte:
	@if [ -r "$(FICHIER_ENV)" ]; then \
		set -a; . "$(FICHIER_ENV)"; set +a; \
	fi; \
	for c in api nodes patroni postgres etcd haproxy nginx docker tls; do \
		echo "== $$c"; $(PYTHON) "$(FACEIN_CHECK)" $$c; echo; \
	done

integration:
	@if [ -r ../../.env ]; then set -a; . ../../.env; set +a; fi; \
	$(PYTHON) tests/integration/scenarios.py $(SCENARIOS)
