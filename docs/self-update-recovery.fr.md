# Récupérer une auto-mise à jour bloquée

[en](self-update-recovery.md) · [fr](self-update-recovery.fr.md) · [de](self-update-recovery.de.md) · [es](self-update-recovery.es.md) · [zh-CN](self-update-recovery.zh-CN.md)

La procédure initiale concerne l’erreur « Duplicate mount point » au lancement du sidecar. Le correctif #607 est publié dans l’image officielle `:latest`. L’ancienne version ne peut pas l’installer elle-même. Je vous présente mes excuses pour cette régression.

## Récupération après ImageWatcher (#713)

Si ImageWatcher a laissé Enhanced arrêté, utilisez la procédure de récupération ci-dessous depuis l’hôte Docker, en conservant tous les fichiers Compose et options d’environnement. Avant d’installer la version corrigée, désactivez la mise à jour automatique ImageWatcher pour l’image Enhanced. Le blocage des nouvelles tentatives sur un digest en échec appartient au mécanisme dédié de self-update : examinez son erreur avant une nouvelle tentative manuelle ; ne supprimez pas ses fichiers d’état.

## Avant toute commande

Travaillez depuis le terminal de l’hôte Docker, pas depuis le terminal d’un conteneur Enhanced. Conservez une sauvegarde récente des données. Ne lancez ni `down -v`, ni purge, ni suppression des données. Seul Enhanced sera brièvement interrompu ; ne recréez pas les autres services.

## Identifier votre installation

Remplacez `ENHANCED_CONTAINER` par le nom réel du conteneur. Ces commandes lisent uniquement ses métadonnées Compose :

```bash
docker inspect ENHANCED_CONTAINER --format '{{index .Config.Labels "com.docker.compose.project"}}'
docker inspect ENHANCED_CONTAINER --format '{{index .Config.Labels "com.docker.compose.service"}}'
docker inspect ENHANCED_CONTAINER --format '{{index .Config.Labels "com.docker.compose.project.working_dir"}}'
docker inspect ENHANCED_CONTAINER --format '{{index .Config.Labels "com.docker.compose.project.config_files"}}'
```

Conservez le nom du projet, le service, le dossier de travail et TOUS les fichiers Compose/overrides indiqués, dans leur ordre. Gardez aussi vos options `--env-file` et profils habituels. Ne publiez pas votre configuration ni vos secrets.

## Mettre à jour une installation Compose

Dans le dossier de travail identifié, créez un fichier durable `recovery-image.yaml` avec le contenu suivant. Remplacez `SERVICE` par le nom du service Enhanced, pas le nom du conteneur :

```yaml
services:
  SERVICE:
    image: ghcr.io/aerya/dockge-enhanced:latest
```

Dans CHAQUE commande ci-dessous, remplacez `PROJECT`, `BASE_COMPOSE` et `SERVICE`. Entre le fichier de base et `recovery-image.yaml`, ajoutez un `-f` pour CHAQUE override déjà utilisé, dans son ordre d’origine. Le fichier de récupération doit être le dernier : il remplace seulement l’image, même si un ancien override fixe un digest. Ne continuez pas si un fichier manque ou si vous ne savez pas lequel utiliser.

```bash
docker compose -p PROJECT -f BASE_COMPOSE -f recovery-image.yaml config --images
```

Vérifiez que la liste des images contient `ghcr.io/aerya/dockge-enhanced:latest`. Puis :

```bash
docker compose -p PROJECT -f BASE_COMPOSE -f recovery-image.yaml pull SERVICE
docker compose -p PROJECT -f BASE_COMPOSE -f recovery-image.yaml up -d --no-deps SERVICE
```

N’effacez pas `recovery-image.yaml` après le démarrage : Docker enregistre son chemin dans les métadonnées Compose et une opération future peut le relire. Conservez les anciens overrides ; n’en supprimez pas aveuglément. Après vérification de l’interface et de l’état de santé, le mécanisme corrigé sera utilisé pour les prochaines mises à jour.

## Autres installations et assistance

Sans métadonnées Compose (par exemple template Unraid ou installation gérée par un autre outil), utilisez la fonction de mise à jour de l’outil d’origine, avec l’image officielle `:latest`, en conservant tous les paramètres, ports, réseaux et montages. N’appliquez pas ces commandes Compose à une installation qui n’en utilise pas. Si nécessaire, ouvrez une issue avec l’erreur et le mode d’installation, sans secrets. Une image personnalisée doit intégrer #607 ; elle n’est pas automatiquement couverte par le ciblage de cette alerte.


## Mode de compatibilité Synology

**Délai maximal de démarrage** — Le sidecar attend jusqu’à 15 minutes en mode de compatibilité Synology et 3 minutes ailleurs. Une valeur fixe de 1 à 30 minutes reste prioritaire si le mode change. Après la mise à jour, Dockge-Enhanced doit démarrer et rester prêt pendant 15 secondes dans ce délai. Le même délai s’applique au retour arrière.

Utilise json-file avec rotation (3 fichiers de 10 Mo) pour Dockge-Enhanced et son updater lors des prochaines mises à jour et récupérations. Indépendant du mode faible consommation du monitoring. Ne modifie ni le moteur Docker ni les autres stacks.

Le pilote actuel ne change pas immédiatement : le conteneur doit être recréé. Son premier arrêt utilise encore l’ancien pilote et peut nécessiter une récupération manuelle si Docker est déjà bloqué. Désactiver cette option conserve le conteneur courant ; la prochaine mise à jour reprend la configuration de journaux du Compose d’origine. Les journaux restent accessibles dans Dockge ; leur affichage dans Container Manager peut différer.

Les appels Docker de l’updater ont des délais maximaux, y compris les inspections et la récupération par API. Cette protection ne débloque pas un moteur déjà figé et ne protège pas des autres conteneurs utilisant encore db. Le réglage est désactivé par défaut ; l’activer remplace aussi tout pilote de journaux personnalisé de Dockge lors de la prochaine recréation.

[Docker: json-file](https://docs.docker.com/engine/logging/drivers/json-file/)
