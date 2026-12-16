"""
Configuration commune des tests de l'API.

La passkey obligatoire et les défis de vie de l'inscription sont actifs par
défaut (et toujours en production). La plupart des tests portent sur d'autres
contrôles et appellent /register ou /authenticate sans authentificateur : ils
s'exécutent avec ces deux options coupées. tests/test_inscription_securisee.py
les active explicitement et vérifie le parcours complet.
"""

import os

os.environ.setdefault("FACEIN_PASSKEY_OBLIGATOIRE", "false")
os.environ.setdefault("FACEIN_VIVACITE_INSCRIPTION", "false")
