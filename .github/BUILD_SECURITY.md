# Exception temporaire de compilation

`build-security-exception.json` autorise jusqu’au **18 décembre 2026 à 00:00 UTC** les seuls avis identifiés de `tar` 7.5.22 à 7.5.24, au chemin racine `node_modules/tar` du verrou npm. Les installateurs natifs `node-gyp` et `@mapbox/node-pre-gyp` utilisent encore son API de flux ; l’API de `tar` 8 est incompatible.

Cette exception accepte un risque pendant la compilation, elle ne corrige pas les vulnérabilités. Ne pas utiliser ces outils pour extraire des archives non fiables. Avant l’échéance, vérifier leur prise en charge de `tar` 8, migrer et retirer la politique ; ne pas prolonger automatiquement.

Les rapports npm et Trivy restent bruts et les avis acceptés sont affichés explicitement dans les journaux. Une nouvelle alerte, une sévérité CRITICAL, un autre paquet/emplacement/version ou un rapport invalide reste bloquant. L’expiration remet les avis connus en échec.

Dependabot ignore temporairement les propositions de migration vers `tar` 8, incompatibles avec les installateurs. Les alertes de sécurité restent ouvertes ; aucun avis n’est classé comme corrigé ou masqué. Retirer également cette règle de `.github/dependabot.yml` lors de la migration, au plus tard à l’échéance contrôlée par la CI.

Les scans des images n’utilisent jamais cette politique. Le Dockerfile supprime `tar` et `node-gyp` après compilation et vérifie l’absence de tout `tar/package.json` dans les dépendances finales. Les contrôles Trivy des images de production restent inchangés.

Validation : `python3 -m unittest discover -s .github/scripts -p build_security_gate_test.py`.
