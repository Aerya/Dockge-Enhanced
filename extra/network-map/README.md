# Cartographie des connexions Docker

Ce module ajoute à la page Topologie une observation optionnelle des connexions des stacks gérées par Dockge-Enhanced. Il s’inspire de l’approche de [TapMap](https://github.com/olalie/tapmap), sans embarquer son application ni son code. Il affiche les destinations sur une carte locale et dans un tableau filtrable et paginé. L’accès est réservé aux administrateurs et revérifié après collecte.

La case "Cartographier les connexions" ouvre la vue. Le serveur reste inactif si `DOCKGE_NETWORK_MAP_URL` et `DOCKGE_NETWORK_MAP_TOKEN_FILE` ne sont pas définis. Le jeton, d’au moins 32 caractères, reste dans un fichier privé ; il ne revient jamais au navigateur. Le collecteur n’a aucun port publié et s’utilise sur un réseau Docker interne dédié. Il est interrogé uniquement lorsque la vue est ouverte, toutes les 15 secondes si l’actualisation est activée et l’onglet visible.

Le collecteur lit les tables TCP/UDP IPv4/IPv6 sous `/host/proc/<pid>/net`, après vérification de l’identité du conteneur dans son cgroup et de son espace réseau. Le backend lui transmet seulement les identifiants, PID et noms des conteneurs gérés en cours d’exécution. Les conteneurs non gérés, arrêtés ou utilisant directement ou indirectement le réseau hôte sont exclus. Le backend résout la chaîne de partage réseau avant de transmettre les PID ; le collecteur ne demande aucun accès au processus 1 de l’hôte. Le label `io.dockge.network-map.exclude: "true"` exclut explicitement un conteneur, notamment les composants d’observation eux-mêmes. Un espace réseau partagé est interrogé une seule fois.

## Gluetun

L’image officielle `qmcgaw/gluetun` est détectée indépendamment du nom du conteneur. La case "Inclure Gluetun" active séparément l’observation des espaces réseau contenant une instance détectée. Toutes les applications d’un même espace sont affichées ensemble : les connexions ne sont pas attribuées individuellement à un service. Une destination observée n’est pas une preuve du chemin réellement suivi ; le module ne certifie pas l’absence de fuite VPN. Les autres systèmes VPN n’ont pas de traitement spécifique.

## Collecte et limites

- Lecture passive des sockets, sans capture du contenu, changement de route, DNS, interface ou pare-feu, ni commande dans les conteneurs observés.
- Les connexions très brèves peuvent manquer entre deux observations. Les sockets UDP non connectés ne donnent pas leurs destinations et sont exclus du tableau.
- Les états indisponibles, exclus et les résultats partiels sont explicites ; ils ne deviennent pas un résultat vide présenté comme complet. Certains profils de sécurité peuvent refuser la lecture de processus appartenant à des conteneurs particuliers, qui restent alors signalés comme inaccessibles.
- Maximum 256 conteneurs et 5 000 connexions par observation ; tables limitées à 2 Mio. Historique en mémoire plafonné à 20 000 entrées, avec éviction des connexions inactives depuis 15 minutes. Aucune base de connexions persistante.
- La date de première observation concerne la période réellement observée depuis le démarrage du collecteur, pas la création de la socket. Un redémarrage remet la mémoire à zéro.
- Le collecteur demande une lecture de `/proc` de l’hôte et `SYS_PTRACE`. Ces accès sont sensibles et restent confinés à ce composant optionnel. Le système de fichiers est en lecture seule, sans `NET_ADMIN`, sans `SYS_ADMIN`, sans mode privilégié et sans socket Docker. La compatibilité des profils de sécurité dépend de l’hôte.

## Carte et GeoIP

Le fond SVG provient des données [Natural Earth](https://www.naturalearthdata.com/), domaine public. Aucune tuile externe n’est chargée. La base locale `/data/geoip.mmdb` utilise un format MaxMind compatible ; elle est optionnelle et n’est pas distribuée dans l’image. Pour DB-IP Lite, conserver l’attribution [IP Geolocation by DB-IP](https://db-ip.com/db/lite.php) et respecter sa licence CC BY 4.0. Les adresses des connexions ne sont pas envoyées à un service de géolocalisation. Les coordonnées sont approximatives et ne donnent pas la localisation physique d’un utilisateur.

## Instance de test isolée

`Dockerfile.dockge-test` applique les fichiers du module et le frontend construit à une image Dockge de base compatible, choisie par digest. Utiliser une base de données de test neuve. Ne jamais copier une base SQLite active ni monter le dossier de données de production en écriture.

`readonly_docker_proxy.py` est une passerelle destinée au test : seuls certains endpoints GET Docker et HEAD sont autorisés. POST, PUT, PATCH et DELETE sont refusés ; aucun endpoint d’exécution, d’archive ou de création n’est exposé. Elle seule monte le socket Docker et ne publie aucun port. Le montage `:ro` du socket n’est pas ce qui interdit les écritures API : c’est l’allowlist HTTP de la passerelle. Les stacks observées sont montées en lecture seule dans Dockge de test.

La stack de test est installée et mise à jour par une instance Dockge-Enhanced existante. Arrêter la stack de test arrête les seuls composants d’observation ; les applications surveillées et Gluetun continuent à fonctionner.

## Vérification

```bash
python3 -m unittest discover -s extra/network-map -p 'test_*.py'
node --import tsx --test backend/network-connections.test.ts backend/topology-observation.test.ts
npm run check-ts
npm run build:frontend
```

La suite couvre les adresses IPv4/IPv6, l’exclusion des listeners, la déduplication Gluetun et son activation séparée, la cohérence PID/conteneur, les données indisponibles, l’authentification HTTP et les plafonds de requête.

## Suite technique

La collecte événementielle, l’attribution des sockets aux processus et conteneurs partageant Gluetun, l’observation des destinations UDP non connectées, les compteurs par flux et l’historique persistant demandent une implémentation distincte. Ils ne sont pas déduits des instantanés actuels. La version complète devra notamment valider le collecteur sur les noyaux NAS et conserver un repli explicite vers la lecture périodique lorsqu’une capacité manque.
