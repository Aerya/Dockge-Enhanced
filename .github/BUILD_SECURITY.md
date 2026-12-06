# Sécurité des dépendances de compilation

Les installateurs natifs de SQLite utilisent `@mapbox/node-pre-gyp` 2.0.3 et `node-gyp` 12.4.0, sans `glob` 7. Node-gyp 12 conserve la compatibilité avec le minimum Node 22.14.0 du projet.

`tar` 8.1.3 remplace entièrement `tar` 7. Les installateurs attendent encore son ancienne interface de flux : la dépendance locale `extra/tar-stream-compat` adapte uniquement leurs appels `extract` et `create`. Le moteur amont est installé sous l’alias npm explicite `tar-v8` ; le verrou conserve son vrai nom `tar`, sa version et son intégrité. Le code de lecture des archives et les protections restent ceux du paquet amont, sans copie ni modification.

L’adaptateur conserve les extractions synchrones de SQLite, les promesses des extractions depuis un fichier, les flux Node avec contre-pression et les callbacks de création utilisés par node-pre-gyp. La fin du flux attend les écritures sur disque. Les octets suivant la fin logique d’une archive sont consommés sans accumulation pour éviter de bloquer le producteur. Cette couche ne prétend pas implémenter toute l’API de `tar` 7.

L’ancienne politique `build-security-exception.json` est supprimée. Les avis npm HIGH/CRITICAL et les avis Trivy HIGH/CRITICAL corrigibles restent bloquants sur main, sans exception pour les compilations. Les rapports invalides, secrets et mauvaises configurations restent contrôlés. Les scans des images ne sont pas affaiblis.

Le Dockerfile copie l’adaptateur avant `npm ci`, puis retire `node_modules/tar`, `node_modules/tar-v8` et `node_modules/node-gyp` après compilation. Il vérifie l’absence des paquets d’archives concernés et le chargement de SQLite. Les sources de l’adaptateur dans `extra/` ne constituent pas une dépendance utilisée par le serveur.

Validation reproductible :

```bash
npm ci
node --test extra/tar-stream-compat/index.test.cjs
python3 -m unittest discover -s .github/scripts -p build_security_gate_test.py
python3 .github/scripts/build_security_gate.py npm /tmp/npm-audit.json
```

Les tests couvrent les flux, l’extraction synchrone, les filtres, les callbacks, les erreurs de source, les archives corrompues, les traversées de chemin, la limite de décompression et les données après la fin d’archive. Lors d’une évolution de cette couche, vérifier aussi le téléchargement des en-têtes Node dans un cache vierge, la compilation SQLite depuis les sources et les smoke tests SQLite/PTY du build Alpine après suppression des outils de compilation.

Crédit : le moteur d’archives est [node-tar](https://github.com/isaacs/node-tar), conservé comme dépendance amont avec sa licence. L’adaptateur local ne remplace que l’interface de flux attendue par les installateurs.
