# Cartographie des connexions Docker

Ce module ajoute à la page Topologie une observation optionnelle des connexions des stacks gérées par Dockge-Enhanced. Il s’inspire de l’approche de [TapMap](https://github.com/olalie/tapmap), sans embarquer son application ni son code. Il affiche les destinations sur une carte locale et dans un tableau filtrable et paginé. L’accès est réservé aux administrateurs et revérifié après collecte.

La carte est la vue principale de la page ; l’ancien inventaire est replié par défaut et groupé par stack. Les connexions sont également groupées par stack, avec ouverture des détails et option de dégroupage. Les tableaux suivent les couleurs du thème. Les trois filtres sont alignés et se réorganisent en colonne sur écran étroit. Les bulles utilisent des seuils fixes avec une légende : bleu 1–9, cyan 10–49, jaune 50–99, orange 100–499, rouge 500+ connexions. Les couleurs décrivent uniquement le nombre de connexions de la période et des filtres sélectionnés, sans indiquer un niveau de risque. La molette et les boutons règlent le zoom ; glisser déplace la carte. Les bulles montrent les comptes par pays puis par ville en zoomant, avec les stacks concernées et leurs comptes au survol ou au clic. Les villes affichées sont celles des destinations observées, sans carte de rues externe. Un rafraîchissement conserve le zoom, le déplacement et les groupes ouverts ; une erreur conserve le dernier relevé réussi. Le serveur reste inactif tant que la collecte n’est pas activée. Une installation gérée par Dockge utilise un socket Unix local ; la configuration manuelle par `DOCKGE_NETWORK_MAP_URL` et `DOCKGE_NETWORK_MAP_TOKEN_FILE` reste compatible et prioritaire. Le jeton, d’au moins 32 caractères, reste dans un fichier privé ; il ne revient jamais au navigateur. Le collecteur n’a aucun port publié. L’installation automatique utilise `network_mode: none` et un socket Unix privé ; la configuration manuelle HTTP utilise un réseau Docker interne dédié. La case "Activer la collecte continue" conserve son état côté serveur. Un worker unique collecte même lorsque toutes les pages sont fermées, reprend au redémarrage et ne lance jamais deux relevés simultanément. Il attend au minimum 15 secondes après la fin d’un relevé. L’affichage lit les résultats sans lancer de collecte. La case Gluetun est également conservée côté serveur.

Le collecteur lit les tables TCP/UDP IPv4/IPv6 sous `/host/proc/<pid>/net`, après vérification de l’identité du conteneur dans son cgroup et de son espace réseau. Le backend lui transmet seulement les identifiants, PID et noms des conteneurs gérés en cours d’exécution. Les conteneurs non gérés, arrêtés ou utilisant directement ou indirectement le réseau hôte sont exclus. Le backend résout la chaîne de partage réseau avant de transmettre les PID ; le collecteur ne demande aucun accès au processus 1 de l’hôte. Le label `io.dockge.network-map.exclude: "true"` exclut explicitement un conteneur, notamment les composants d’observation eux-mêmes. Un espace réseau partagé est interrogé une seule fois.

## Disponibilité dans la fédération

Chaque hôte Docker surveillé a besoin de son propre collecteur local. La mise à jour de Dockge ne l’installe pas : une instance liée peut piloter l’activation et lire les relevés d’un collecteur déjà configuré sur l’hôte cible. Le bouton "Installer le collecteur" de chaque fiche lance désormais l’installation sur l’instance choisie, depuis la même page centrale. Les instances liées doivent aussi disposer de cette version pour proposer ce bouton.

Après confirmation de la lecture de `/proc` de l’hôte et de `SYS_PTRACE`, Dockge crée la stack `dockge-network-map` par ses mécanismes de sauvegarde et de déploiement. Les sources du collecteur incluses dans l’image Dockge servent à construire son image. Aucun port n’est publié ; la liaison utilise un socket Unix avec jeton dans le seul sous-dossier `network-map/runtime` des données Dockge. Le collecteur ne monte pas la base de données ni les autres données de Dockge. L’installation ne recrée pas Dockge et ne modifie pas sa stack.

Le montage des données Dockge doit être un bind mount accessible au moteur Docker local ; les volumes nommés nécessitent une configuration manuelle. Un conflit avec une stack existante ou modifiée est refusé. Les erreurs sont affichées et une nouvelle tentative est possible pour la stack créée par cet installateur. La progression est conservée en mémoire du serveur pendant l’installation ; un redémarrage demande de relancer une tentative. Les droits sont revérifiés avant le déploiement. Une déconnexion avant cette étape peut donc annuler l’installation.

DB-IP Lite du mois courant est téléchargée depuis DB-IP, décompressée avec une limite de taille et conservée localement. Un échec du téléchargement ne bloque pas la collecte : la carte indique l’absence de GeoIP et le tableau reste utilisable. La base n’est pas mise à jour périodiquement. La vérification finale interroge le collecteur avec une liste vide, sans démarrer le suivi. Une fois la vérification réussie, cocher "Activer la collecte continue" ; "Inclure Gluetun" reste un choix séparé. Les installations manuelles existantes restent prioritaires.

Les cases restent désactivées avant confirmation de la connexion et de la configuration du collecteur, pendant la lecture ou la sauvegarde, puis lors d’une déconnexion ou d’une requête échouée. Une réponse arrivée après déconnexion est ignorée. L’interface distingue connexion non établie, vérification en cours et collecteur non configuré. Les derniers relevés disponibles restent consultables ; une erreur de collecte côté serveur n’empêche pas d’arrêter le worker lorsque l’instance répond encore.

## Gluetun

L’image officielle `qmcgaw/gluetun` est détectée indépendamment du nom du conteneur. La case "Inclure Gluetun" active séparément l’observation des espaces réseau contenant une instance détectée. Toutes les applications d’un même espace sont affichées ensemble : les connexions ne sont pas attribuées individuellement à un service. Une destination observée n’est pas une preuve du chemin réellement suivi ; le module ne certifie pas l’absence de fuite VPN. Les autres systèmes VPN n’ont pas de traitement spécifique.

## Collecte et limites

- Lecture passive des sockets, sans capture du contenu, changement de route, DNS, interface ou pare-feu, ni commande dans les conteneurs observés.
- Les connexions très brèves peuvent manquer entre deux observations. Les sockets UDP non connectés ne donnent pas leurs destinations et sont exclus du tableau.
- Les états indisponibles, exclus et les résultats partiels sont explicites ; ils ne deviennent pas un résultat vide présenté comme complet. Certains profils de sécurité peuvent refuser la lecture de processus appartenant à des conteneurs particuliers, qui restent alors signalés comme inaccessibles.
- Maximum 256 conteneurs et 5 000 connexions par observation ; tables limitées à 2 Mio. Le collecteur conserve en mémoire au plus 20 000 entrées pour ses premières observations, avec éviction après 15 minutes d’inactivité. Dockge conserve séparément un historique local sur 24 heures, plafonné à 10 000 connexions distinctes, dans `network-map-state.json` sous son dossier de données. Le fichier est écrit atomiquement avec des permissions `0600`. Les événements expirés ne sont plus affichés et sont retirés lors de la prochaine sauvegarde. Le dernier relevé reste consultable après arrêt de la collecte.
- La date de première observation concerne la période réellement observée depuis le démarrage du collecteur, pas la création de la socket. Un redémarrage du collecteur remet sa mémoire à zéro ; l’historique conservé par Dockge et les réglages reprennent depuis le fichier local.
- Le collecteur demande une lecture de `/proc` de l’hôte et `SYS_PTRACE`. Ces accès sont sensibles et restent confinés à ce composant optionnel. Le système de fichiers est en lecture seule, sans `NET_ADMIN`, sans `SYS_ADMIN`, sans mode privilégié et sans socket Docker. La compatibilité des profils de sécurité dépend de l’hôte.

## Carte et GeoIP

Le fond SVG avec frontières de pays au 1:50m provient des données [Natural Earth](https://www.naturalearthdata.com/), domaine public. Aucune tuile externe n’est chargée. La base locale `/data/geoip.mmdb` utilise un format MaxMind compatible ; elle est optionnelle et n’est pas distribuée dans l’image. Pour DB-IP Lite, conserver l’attribution [IP Geolocation by DB-IP](https://db-ip.com/db/lite.php) et respecter sa licence CC BY 4.0. Les adresses des connexions ne sont pas envoyées à un service de géolocalisation. Les coordonnées sont approximatives et ne donnent pas la localisation physique d’un utilisateur.

## Instance de test isolée

`Dockerfile.dockge-test` applique les fichiers du module et le frontend construit à une image Dockge de base compatible, choisie par digest. Cette image active `DOCKGE_NETWORK_MAP_OBSERVER_ONLY=1` : seul le worker de cartographie est démarré, sans les autres tâches périodiques de Dockge, afin de ne pas dupliquer la supervision sur le NAS. Cette option ne modifie pas le comportement des images ordinaires. Utiliser une base de données de test neuve. Ne jamais copier une base SQLite active ni monter le dossier de données de production en écriture.

`readonly_docker_proxy.py` est une passerelle destinée au test : seuls certains endpoints GET Docker et HEAD sont autorisés. POST, PUT, PATCH et DELETE sont refusés ; aucun endpoint d’exécution, d’archive ou de création n’est exposé. Elle seule monte le socket Docker et ne publie aucun port. Le montage `:ro` du socket n’est pas ce qui interdit les écritures API : c’est l’allowlist HTTP de la passerelle. Les stacks observées sont montées en lecture seule dans Dockge de test.

La stack de test est installée et mise à jour par une instance Dockge-Enhanced existante. Arrêter la stack de test arrête les seuls composants d’observation ; les applications surveillées et Gluetun continuent à fonctionner.

## Vérification

```bash
python3 -m unittest discover -s extra/network-map -p 'test_*.py'
npx tsx --test backend/network-map-install.test.ts backend/network-map-transport.test.ts backend/network-map-manager.test.ts backend/network-map-inventory.test.ts frontend/src/network-map.test.ts backend/network-connections.test.ts backend/topology-observation.test.ts backend/docker-topology.test.ts frontend/src/topology.test.ts frontend/src/topology-ui.test.js
npm run check-ts
npm run build:frontend
```

La suite couvre la collecte sans navigateur, la reprise des réglages et de l’historique, son expiration et son plafond, les rafraîchissements sans disparition, le zoom et les comptes par stack, les adresses IPv4/IPv6, l’exclusion des listeners, la déduplication Gluetun et son activation séparée, la cohérence PID/conteneur, les données indisponibles, l’authentification HTTP et les plafonds de requête.

## Suite technique

La collecte événementielle, l’attribution des sockets aux processus et conteneurs partageant Gluetun, l’observation des destinations UDP non connectées, les compteurs par flux et les compteurs détaillés demandent une implémentation distincte. Ils ne sont pas déduits des instantanés actuels. La version complète devra notamment valider le collecteur sur les noyaux NAS et conserver un repli explicite vers la lecture périodique lorsqu’une capacité manque.
