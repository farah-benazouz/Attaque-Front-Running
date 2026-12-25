#!/bin/sh
# Exécuté dans le conteneur Echidna. Argument : Vulnerable ou Secure
# Le projet est monté en lecture seule dans /src ; on travaille sur une copie.
mkdir -p /tmp/w/node_modules /tmp/w/audit && cd /tmp/w || exit 1
cp -r /src/contracts /src/hardhat.config.js . && cp -r /src/audit/echidna audit/
cp -r /src/node_modules/@openzeppelin node_modules/

echo "Commande : timeout 200 echidna . --contract Echidna$1 --config audit/echidna/echidna.yaml"
timeout 200 echidna . --contract "Echidna$1" --config audit/echidna/echidna.yaml \
  --corpus-dir /tmp/corpus --crytic-args "--compile-force-framework hardhat --hardhat-ignore-compile --hardhat-artifacts-directory audit/echidna/artifacts --hardhat-cache-directory audit/echidna/cache"
echo "Code de sortie : $?"

echo
echo "=== Lignes couvertes, fichiers EchidnaBase et MiniDEX (* = exécutée, r = revert) ==="
cat /tmp/corpus/covered*.txt | awk '/\.sol$/ { show = ($0 ~ /EchidnaBase|MiniDEX/) } show'
