[English](portabase.md) · [Français](portabase.fr.md) · [Deutsch](portabase.de.md) · [Español](portabase.es.md) · [简体中文](portabase.zh-CN.md)

# Portabase

Dans Sauvegardes, connecter une installation [Portabase](https://github.com/Portabase/portabase) existante avec son origine HTTP(S) et sa clé API. Le connecteur utilise l’API v1 et `x-api-key`, vérifiés sur le commit amont `02e248815e2582ee71c9fc1c0da7e14d9b9442f0`. Désactivé par défaut, la connexion seule ne déploie aucun service ; l’installation guidée est décrite ci-dessous.

1. Activer `API_ENABLED=true` dans Portabase puis le redémarrer avant de créer une clé API standard (`sk_`) pour le connecteur. Configurer les bases, agents, destinations et rétentions dans Portabase. Limiter les permissions de la clé au nécessaire. Utiliser HTTPS sur les réseaux non fiables.
2. Enregistrer la connexion dans Dockge. La clé reste côté serveur dans `portabase-settings.json` (mode 0600) ; un champ vide la conserve uniquement pour la même URL. Changer d’URL exige une nouvelle clé. Le fichier n’est pas chiffré au repos : protéger les données Dockge et leurs sauvegardes.
3. Actualiser les bases, ajouter des associations explicites aux stacks locales et enregistrer. Plusieurs bases par stack sont possibles. L’accès est réservé aux administrateurs ; configurer chaque instance Dockge séparément.
4. Cocher éventuellement la sauvegarde avant mise à jour. Dockge demande une nouvelle sauvegarde pour chaque base associée puis suit son identifiant exact. Seul `success` autorise la mise à jour. Le délai total de 30 à 3600 secondes comprend toutes les bases. Échec, réponse inattendue, sauvegarde concurrente ou perte d’accès bloquent la mise à jour. Un POST expiré n’est jamais relancé automatiquement : vérifier Portabase avant de réessayer.

La protection couvre les mises à jour de stack et de service, les actions Pull & Recreate, ImageWatcher et les mises à jour d’automatisation/API/webhook. Elle ne remplace pas la récupération de l’auto-mise à jour de Dockge, ne protège pas les actions explicites démarrer/arrêter/redémarrer/recréer et ne s’exécute pas avant un rollback d’image. Retirer une association ou décocher sa protection supprime explicitement cette protection. Désactiver la connexion en conservant des associations protégées bloque ces mises à jour. Les planifications externes Portabase restent indépendantes ; aucun verrou de maintenance commun aux applications n’est fourni. Associer une base externe à une stack ne garantit pas qu’une autre stack ne puisse pas y écrire.

Le tableau montre le dernier état et la dernière réussite parmi les 50 dernières sauvegardes. Actualiser explicitement ; une sauvegarde en attente n’est pas une réussite. Un historique inconnu n’est jamais présenté comme une protection. Le lien direct utilise la route du projet Portabase lorsqu’elle existe, sinon le tableau de bord. Sélectionner la bonne organisation dans Portabase si nécessaire. La restauration s’effectue dans Portabase, pas dans Dockge. La version amont référencée ne restaure pas Redis/Valkey.

Une sauvegarde de base réussie ne constitue ni un snapshot complet de l’application ni un test de restauration. Conserver Restic/Zerobyte pour les autres fichiers et tester séparément la restauration avant de compter sur un retour arrière après migration de schéma. Ce connecteur ne déclare aucune couverture dans le rapport des volumes Dockge et ne restaure pas automatiquement une base après échec de mise à jour.

Contrat API : `GET /api/v1/databases`, `GET/POST /api/v1/databases/{id}/backup`, `GET /api/v1/databases/{id}/backup/{backupId}`. Redirections refusées, requêtes bornées dans le temps, réponses limitées à 2 Mio et seuls les champs de synthèse transmis au navigateur. Les secrets et corps d’erreur distants ne sont ni renvoyés ni journalisés. Les changements de configuration et demandes manuelles de sauvegarde sont audités.

## Portabase facultatif et installation guidée

Portabase reprend la présentation de Zerobyte : icône de base de données, titre, espacements et interrupteur "Activer" à droite. Les réglages désactivés sont masqués. Ouvrir la configuration n’enregistre ni n’active une connexion incomplète ; l’enregistrement l’active, tandis que désactiver une connexion existante est enregistré immédiatement.

Le bouton "Installer un nouveau serveur Portabase" prépare Portabase avec PostgreSQL 17 et des secrets aléatoires dans l’éditeur Compose ; vérifier le port et le nom de stack avant de déployer. Le compte, la clé API, les agents et les destinations restent à configurer dans Portabase. Protéger le fichier .env et les deux volumes persistants. Aucun serveur existant n’est modifié automatiquement.

[Docker Compose](https://portabase.io/docs/installation/docker)
