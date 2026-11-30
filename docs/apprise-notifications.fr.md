# Canaux Apprise et messages de diagnostic

[English](apprise-notifications.md) · [Français](apprise-notifications.fr.md) · [Deutsch](apprise-notifications.de.md) · [Español](apprise-notifications.es.md) · [简体中文](apprise-notifications.zh-CN.md)

Apprise envoie uniquement si l’URL serveur partagée et au moins une URL destinataire du canal concerné sont configurées. Une liste vide ou composée d’espaces désactive l’envoi sans requête `/notify/` vide. Les destinataires des sauvegardes sont distincts de ceux des images et de Trivy.

Dans Notifications, enregistrez l’URL serveur partagée, puis ajoutez et enregistrez les URLs destinataires dans Sauvegarde. Testez cette section après enregistrement. Le bouton Test général utilise la première liste non vide (images, Trivy, puis sauvegardes) et peut réussir même si les notifications de sauvegarde sont désactivées. Tester les valeurs éditées ne les enregistre pas. Configurez chaque instance liée séparément.

Les sauvegardes lisent les URLs enregistrées de leur canal dans le répertoire de données de l’instance. Le notifier utilise Apprise sans état avec des URLs explicites, sans destinataire par défaut côté serveur. Les diagnostics serveur sont en anglais quelle que soit la langue de l’interface. Les erreurs connues de l’interface et les résultats de nettoyage suivent la langue choisie ; chemins, noms de ressources et sorties brutes Docker/Restic restent inchangés. Les notifications gardent leur langue configurée. Les erreurs Apprise indiquent le statut HTTP sans afficher les réponses du fournisseur susceptibles de contenir des identifiants destinataires.
