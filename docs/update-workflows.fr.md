# Workflows de mise à jour manuelle

[English](update-workflows.md) · [Français](update-workflows.fr.md) · [Deutsch](update-workflows.de.md) · [Español](update-workflows.es.md) · [简体中文](update-workflows.zh-CN.md)

Un administrateur ajoute l’extension Compose de premier niveau `x-dockge-update` pour que **Update** et **Pull & Recreate** exécutent un workflow ordonné. Sans extension, le comportement habituel reste inchangé. Les images officielles sont conservées ; les scripts sont montés en lecture seule, sans socket Docker dans l’application.

## Configuration et exécution

Rendez le script exécutable (`chmod 755 update-workflow-nextcloud.sh`) et montez-le aussi dans **app** à `/docker-entrypoint-hooks.d/before-starting/90-dockge-maintenance.sh:ro`. Sans argument, il réactive la maintenance appartenant au workflow après la logique de migration de l’image et avant PHP-FPM. Déployez les deux montages avant activation ; ils utilisent les hooks officiels sans remplacer l’entrypoint.

Fusionnez l’[exemple Nextcloud](../extra/examples/update-workflow-nextcloud.yaml) dans le Compose existant. Montez le [script](../extra/examples/update-workflow-nextcloud.sh) dans **app** avec `./update-workflow-nextcloud.sh:/opt/dockge/update-workflow.sh:ro` et déployez ce montage avant d’activer le workflow. Conservez stockage, identifiants, définitions et tags. Le contrôle cron vérifie seulement que son processus existe ; complétez-le si nécessaire.

La version `1` exige `services` dans l’ordre voulu et un hook `readiness` par service. `stop` contient des workers du groupe ; `before`, `after` et `failure` sont des listes facultatives. Chaque hook indique `service`, `command` comme tableau argv, éventuellement `user`, `workingDir`, et `timeoutSeconds` (60 par défaut, 1–600). Limites : huit services et seize hooks par phase. Utilisez explicitement `sh -ec` pour un shell. Les sondes readiness doivent être répétables et en lecture seule ; leur délai est un budget de scrutation, avec au plus dix secondes par invocation et une surcharge possible des inspections/délais clients.

Le workflow valide des services mono-réplique utilisant une image et des conteneurs actifs, télécharge et protège les images, lance `before`, arrête les workers puis recrée les services dans l’ordre avec `--no-deps`, en attendant chaque sonde. Les références partagées sont résolues une fois et figées par identifiant immuable dans un override temporaire. Les bases/proxys non sélectionnés ne sont pas recréés. Incluez les dépendants de namespace dans le groupe. L’utilitaire `timeout` est exigé dans les conteneurs pour y tuer les commandes ; les scripts ne doivent ni se détacher ni déléguer un travail sans limite.

`after` s’exécute uniquement après les contrôles de disponibilité. En cas d’échec, ces hooks de succès sont omis ; `failure` est tenté si `before` a commencé. Aucune désactivation implicite de maintenance, relance de worker ou restauration de base. La progression et l’audit masquent commandes et sorties, et montrent phase/statut. `DOCKGE_UPDATE_ID` identifie l’opération. N’insérez pas de secrets dans les arguments ou journaux.

## Portée et récupération

Cette première version couvre uniquement Update manuel de stack, sur l’instance hébergeant celle-ci ; mettez aussi les agents liés à jour. Les mises à jour de service, ImageWatcher (même manuelles) et API/webhook refusent ces stacks ; la détection continue. Start, Stop, Restart, Recreate, actions de cycle de vie programmées et commandes Docker directes gardent leur sens et n’exécutent pas les hooks. Désactivez les programmations/auto-heal conflictuels et coordonnez les scripts de sauvegarde externes. Les réservations internes stack/Docker sont conservées ; aucun verrou hôte externe ni sauvegarde de base automatique n’est ajouté.

Seuls les administrateurs devraient modifier les hooks. Une autorisation Update sur toute la stack délègue ce workflow configuré, y compris les hooks des autres services ; une permission par service ne le contourne pas. L’exemple Nextcloud refuse une maintenance préexistante et enregistre son propriétaire. L’entrypoint de l’image gère les migrations prises en charge ; vérifiez compatibilité et sauvegardes avant utilisation.

Le dernier état est conservé en mode 0600 dans `/app/data/update-workflows/<SHA256-du-chemin-absolu-de-stack>.json`. Un état échoué/inachevé bloque une nouvelle tentative ; après redémarrage, `running` signifie interrompu. Inspectez conteneurs, journaux, sauvegardes, phase et marqueur Nextcloud `config/.dockge-update-owner`. Rétablissez l’application volontairement avant de supprimer uniquement son journal et son marqueur pour réessayer. Ne les supprimez jamais automatiquement au démarrage et ne désactivez pas automatiquement la maintenance. Le journal terminé est remplacé au prochain lancement. Testez une restauration complète ; conserver une image ne restaure pas les données.
