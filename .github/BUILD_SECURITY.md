# Exception temporaire de compilation

`build-security-exception.json` autorise jusqu’au **18 décembre 2026 à 00:00 UTC** les seuls avis identifiés de `tar` 7.5.22 à 7.5.24, au chemin racine `node_modules/tar` du verrou npm. Les installateurs natifs `node-gyp` et `@mapbox/node-pre-gyp` utilisent encore son API de flux ; l’API de `tar` 8 est incompatible.

Cette exception accepte un risque pendant la compilation, elle ne corrige pas les vulnérabilités. Ne pas utiliser ces outils pour extraire des archives non fiables. Avant l’échéance, vérifier leur prise en charge de `tar` 8, migrer et retirer la politique ; ne pas prolonger automatiquement.

Les rapports npm et Trivy restent bruts et les avis acceptés sont affichés explicitement dans les journaux. Une nouvelle alerte, une sévérité CRITICAL, un autre paquet/emplacement/version ou un rapport invalide reste bloquant. L’expiration remet les avis connus en échec.

Les avis Dependabot correspondant exactement à cette liste sont classés « risque accepté » avec l’échéance et un lien vers la PR #740, sans être déclarés corrigés. Ils restent consultables parmi les alertes acceptées. Aucune règle `ignore` ne bloque les futures propositions de mise à jour. GitHub ne réouvre pas automatiquement ces avis : à l’échéance, le contrôle CI redevient bloquant indépendamment de leur état Dependabot ; rouvrir également les avis lors de la réévaluation.

Les scans des images n’utilisent jamais cette politique. Le Dockerfile supprime `tar` et `node-gyp` après compilation et vérifie l’absence de tout `tar/package.json` dans les dépendances finales. Les contrôles Trivy des images de production restent inchangés.

Validation : `python3 -m unittest discover -s .github/scripts -p build_security_gate_test.py`.

Les overrides limités à `@louislam/sqlite3` actualisent `@mapbox/node-pre-gyp` en 2.0.3 et `node-gyp` en 12.4.0. Ils éliminent `glob` 7 et les anciens outils de cache sans imposer une API moderne aux anciens appelants de `glob`. La version 12 de `node-gyp` conserve la compatibilité avec le minimum Node 22.14.0 du projet. Les installateurs utilisent toujours `tar` 7 : cette migration ne résout pas ses alertes et ne modifie ni la liste des exceptions ni leur échéance.
