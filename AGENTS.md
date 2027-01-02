# Instructions pour les agents (Codex, Claude et autres)

Ces règles s’appliquent à toute modification de Dockge-Enhanced qui touche une fonctionnalité visible, un README, un CHANGELOG ou un guide de `docs/`. Elles complètent les consignes données dans chaque demande.

## Fichiers concernés

| Rôle | Fichiers |
| --- | --- |
| README (présentation, nouveautés, catalogue) | `README.md`, `README.fr.md`, `README.de.md`, `README.es-ES.md`, `README.zh-CN.md`, `README.ru.md` |
| Historique complet | `CHANGELOG.md`, `CHANGELOG.fr.md`, `CHANGELOG.de.md`, `CHANGELOG.es-ES.md`, `CHANGELOG.zh-CN.md`, `CHANGELOG.ru.md` |
| Guides techniques | `docs/*.md` (suffixes `.fr`, `.de`, `.es`, `.zh-CN` pour les traductions) |
| Contrôle automatique | `.github/scripts/check_docs.py` (exécuté par `ci.yml` sur chaque PR) |
| Changement de mois | `.github/workflows/readme-month.yml` et `.github/scripts/readme_month.py` |

## Règles permanentes

- **Ne jamais ajouter de mention de statut provisoire dans les README**, telle que "Proposed fix, not yet published", "Correctif proposé, pas encore publié" ou une traduction équivalente. Réservez les informations de suivi de publication à la PR.

1. **Vérifier le code avant toute annonce.** Pour une fonctionnalité existante, vérifiez l’implémentation dans `main` et la PR qui l’a introduite. Pour un changement en cours, comparez le code de la PR à `main` et documentez le comportement que la fusion livrera. Vérifiez le backend, le frontend et les libellés dans `frontend/src/lang/`. N’inventez ni option, ni valeur par défaut, ni libellé d’interface.
2. **Tenir les deux sections de présentation à jour dans les six README.** À chaque ajout, modification, renommage ou retrait d’une fonctionnalité visible, relisez systématiquement les deux sections ci-dessous dans les six langues. Corrigez les lignes et les puces concernées dans la même PR que le changement. Vérifiez ces deux sections même si les nouveautés et le CHANGELOG sont déjà à jour.

   - **"What sets Dockge Enhanced apart"** ("Ce qui distingue Dockge Enhanced") résume les apports du fork dans un tableau à deux colonnes. Actualisez la ligne du domaine concerné. Ajoutez une ligne seulement si aucun domaine existant ne convient. Retirez les descriptions devenues inexactes.
   - **"Feature catalogue"** ("Catalogue des fonctionnalités") détaille les fonctions disponibles par catégorie. Ajoutez, corrigez, renommez ou retirez la puce concernée. Conservez les limites d’usage et les liens vers les guides.
   - Gardez les mêmes rubriques, catégories, fonctionnalités, avertissements et liens équivalents dans le même ordre dans les six versions. Utilisez les libellés de l’interface de chaque langue, y compris le libellé de repli quand une traduction manque. Synchronisez aussi les six CHANGELOG selon la règle 7.

3. **Ouvrir uniquement le mois en cours dans les six README.** La section "Latest updates" ("Dernières nouveautés") reste juste après le tableau de synthèse. Le bloc général "Show the latest changes" ("Afficher les dernières nouveautés") reste replié par défaut avec `<details>`. À son ouverture, seul le mois courant est déplié.

   - Classez les mois du plus récent au plus ancien, chacun dans un bloc indépendant. Réservez `<details open>` et le repère 🆕 au mois courant. Placez immédiatement après la balise un titre cliquable de la forme `<summary><strong>🆕 Mois Année</strong></summary>`, traduit selon la langue. Chaque mois passé utilise `<details>` sans `open` et garde son titre cliquable sans 🆕.
   - L’Action "Changement de mois des six README" est programmée uniquement les 1er, 2 et 3 de chaque mois à 00 h 17 UTC. Les 2 et 3 permettent de rattraper une bascule manquée le 1er. Elle ouvre le nouveau mois en tête, sans inventer d’entrée, et replie les précédents. Si les six fichiers sont à jour, elle ne crée aucun commit. Sinon, elle teste le commit sur une branche temporaire et avance `main` sans forcer après les quatre contrôles obligatoires. Si `main` a changé, le passage suivant repart de sa dernière version.
   - Avant la fusion, vérifiez le mois et l’année en UTC, comme pour les CHANGELOG. Si la bascule manque, lancez `python3 -B .github/scripts/readme_month.py` avant d’ajouter la première entrée ou relancez l’Action sur `main`. Pour tester le mois suivant sans modifier `main`, cochez `preview_next` lors du lancement manuel. Gardez le bloc du mois vide jusqu’à la première nouveauté.
   - Ajoutez les nouveautés et correctifs visibles en tête de leur mois, du plus récent au plus ancien. Chaque entrée a un titre en gras et un paragraphe explicatif avec les précautions utiles. Séparez les entrées par une ligne vide, sans puce ni épingle devant le titre. Ne raccourcissez pas, ne supprimez pas et ne déplacez pas vers le CHANGELOG les descriptions récentes existantes.
   - Fermez chaque mois avec `</details>`. Gardez le lien vers le CHANGELOG de la langue après tous les mois, à l’intérieur du bloc général.

4. **Placer chaque fonctionnalité dans la bonne catégorie du catalogue.** Le catalogue ne contient que des catégories `###` suivies de listes à puces courtes. Ne placez aucun paragraphe ni élément avant la première catégorie. Utilisez les catégories du README anglais comme référence pour toutes les langues et conservez leur ordre. Les explications longues vont dans un guide de `docs/`, lié depuis la catégorie.
5. **Éviter les doublons.** Avant d’ajouter une puce ou une entrée, cherchez si la fonctionnalité est déjà décrite ; complétez l’existant plutôt que de répéter. Une même fonctionnalité n’apparaît qu’une fois dans le catalogue.
6. **Vérifier les liens.** Liens entre langues, guides, captures (`screens/`), ancres et chemins relatifs doivent pointer vers des fichiers existants. Un guide traduit garde la ligne de navigation entre ses cinq versions.
7. **Synchroniser les CHANGELOG.** Chaque entrée suit le format `**AAAA-MM-JJ - Titre** - description`, du plus récent au plus ancien. La date est celle de la fusion dans `main` (UTC, `gh pr view <n> --json mergedAt`). Les six fichiers contiennent les mêmes entrées, dans le même ordre. Le README présente les nouveautés importantes ; le CHANGELOG garde l’historique complet, sans le recopier entièrement dans le README.
8. **Contrôler le statut de publication.** Dans les annonces, confirmez la fusion dans `main` avant de présenter un changement comme disponible. Pour les modifications applicatives, vérifiez la publication de `ghcr.io/aerya/dockge-enhanced:latest` avec `gh run list --workflow build-publish.yml`. Les commits purement documentaires ne produisent pas d’image. Ne présentez jamais une PR ouverte ou une image de test (`test-*`) comme publiée. Aucune entrée "Unreleased" ou "À paraître" ne doit rester après la fusion.
9. **Préserver les avertissements de sécurité et de récupération.** Ne supprimez jamais une précaution (rétrogradation, secrets dans les logs, montages à ne pas exposer, clé `two-factor.key`, réinitialisation de dépôt, proxy de confiance, etc.) pour raccourcir un texte : déplacez-la dans un guide si nécessaire, sans la perdre. Ne supprimez ni capture, ni crédit, ni attribution (Dockge, crossly, hamphh, Lorwell, darthrater78 et les autres projets cités).
10. **Vérifier la structure et le rendu avant toute PR.** Exécutez :

    ```bash
    python3 .github/scripts/check_docs.py
    python3 -B -m unittest discover -s .github/scripts -p readme_month_test.py
    git diff --check
    ```

    Relisez le diff complet et contrôlez le rendu des six README dans l’aperçu GitHub ou un équivalent. Comparez le tableau et le catalogue au code livré. Ouvrez le bloc des nouveautés et vérifiez que seul le mois courant est déplié, que chaque mois passé s’ouvre séparément et que le lien vers le CHANGELOG reste accessible quand tous les mois sont repliés. Indiquez le résultat de ces vérifications dans le bilan de validation de la PR.

## Ce que vérifie `check_docs.py`

- liens relatifs, ancres internes, images et liens entre les six langues ;
- équilibre des blocs `<details>`, `<summary>`, `<table>` et des clôtures de code ;
- présence des crédits ;
- tableau de synthèse à deux colonnes avec des cellules renseignées et le même nombre de rubriques dans les six langues,
- bloc des nouveautés fermé, premier mois seul ouvert, titres mensuels distincts et lien vers le CHANGELOG après les mois,
- catalogue composé de catégories et de puces, sans doublon textuel, avec le même nombre de puces par catégorie dans les six langues,
- même nombre de sections, de mois, de captures et de variables d’environnement dans les six README,
- format et ordre chronologique des CHANGELOG, absence d’entrée "Unreleased" et même nombre d’entrées par date dans les six langues.

Le contrôle de structure est indépendant de la date. L’Action mensuelle compare les titres traduits au calendrier UTC et refuse les doublons, les mois futurs ou les historiques divergents. Comparez toujours les fonctionnalités au code et relisez les traductions.

## Langue des journaux serveur

- Écrire en anglais tous les messages de diagnostic serveur (`log.*`, `console.*`, scripts et agents), indépendamment de la langue de l’interface. Les textes destinés à l’interface et les notifications restent traduits.
- Conserver les sorties Docker/Restic et les données utilisateur telles quelles ; ne pas les traduire par remplacement de sous-chaînes.
- Ne jamais journaliser de secrets, URLs de notification contenant des identifiants, ni réponses de fournisseurs susceptibles de les reproduire.
