type Translate = (key: string, values?: Record<string, string | number>) => string;

// Match complete Enhanced-owned diagnostics, never substrings of Docker output or user text.
export const serverMessageTemplates = [
    "Vérification après suppression impossible : {detail}",
    "Vérification de l’absence impossible : {detail}",
    "Vérification de la référence {reference} impossible : {detail}",
    "La référence {reference} ne correspond plus à l’image {image}",
    "Image ID invalide : {image}",
    "Image encore présente après la purge (résultat précédent : {detail})",
    "Mise à jour appliquée, mais le digest exécuté n'a pas pu être vérifié : {detail}",
    "Stack introuvable: {stack}",
    "Image introuvable dans la stack: {image}",
    "Aucun manifest distant pour {platform}",
    "Aucun manifest distant Dockge-Enhanced pour {platform}",
    "Accès refusé par le registre {registry} pour l'image {image} (HTTP 401). Vérifiez les identifiants configurés et leur autorisation de lecture.",
    "Le registre {registry} n'a pas répondu à temps pour l'image {image}. Une reprise limitée a été tentée.",
    "Registry {registry} en limitation de débit jusqu'à {time}",
    "Aucun digest local comparable pour l'image {image}. Elle peut avoir été construite, chargée ou retaggée localement.",
    "Impossible de vérifier les conteneurs de {stack}: {detail}",
    "\"{label}\" — {detail}. Initialisation refusée.",
    "\"{label}\" — Initialisation non vérifiée ({detail})",
    "New remote repository is not provably absent: {detail}",
    "New repository not verified: {detail}",
    "Aucun fichier à sauvegarder — {detail}",
    "Préparation des stacks échouée : {detail}",
    "[{label}] Restore test échoué : {detail}",
    "Stack externe \"{stack}\" ignorée : ce nom est déjà utilisé dans STACKS_DIR",
    "Stack externe \"{stack}\" ignorée : {detail}",
    "Nom de stack invalide : \"{stack}\"",
    "Compose introuvable pour la stack \"{stack}\"",
    "Stack \"{stack}\" non restaurée correctement : {detail}",
    "Impossible de préparer les fichiers de la stack \"{stack}\" : {detail}",
    "Impossible de lire STACKS_DIR ({path}) : {detail}",
    "Volume sélectionné absent ou non monté : {path}",
    "Chemin supplémentaire absent ou non monté : {path}",
    "Métadonnées absent ou non monté : {path}",
    "Fichier de recovery incohérent: {path}",
    "Lecture ciblée OK: {path}",
    "Le dossier à sauvegarder {source} est dans le dépôt Restic local {repository} : ce chemin ne peut pas être sauvegardé.",
    "Le conteneur {container} existe mais n’appartient pas à Dockge-Enhanced",
    "Fichier trop volumineux (max {size} Mio)",
    "Contenu trop volumineux (max {size} Mio)",
    "Échec de l'opération (code {code})",
    "Nettoyage interrompu avant {category} : {detail}",
] as const;

const patterns = serverMessageTemplates.map(template => {
    const fields: string[] = [];
    const escaped = template.split(/(\{[a-zA-Z]+\})/).map(part => {
        if (/^\{[a-zA-Z]+\}$/.test(part)) {
            fields.push(part.slice(1, -1));
            return "([\\s\\S]*?)";
        }
        return part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }).join("");
    return { template,
        fields,
        expression: new RegExp(`^${escaped}$`) };
});

/** Translate known Enhanced messages only; never rewrite Docker output, paths or user text. */
export function localizeServerMessage(message: string, translate: Translate): string {
    return localizeMessage(message, translate, 0);
}

function localizeMessage(message: string, translate: Translate, depth: number): string {
    // Routers using String(error) prefix otherwise translatable errors with "Error: ".
    const prefix = message.startsWith("Error: ") ? "Error: " : "";
    const body = prefix ? message.slice(prefix.length) : message;
    return prefix + localizeKnownMessage(body, translate, depth);
}

function localizeKnownMessage(message: string, translate: Translate, depth: number): string {
    const busy = /^Another operation is active on this stack; retry when it finishes \(operation: ([a-z-]+); elapsed: (\d+)s\)$/.exec(message);
    if (busy) {
        const key = `stackOperation.${busy[1]}`;
        const label = translate(key);
        return translate("stackOperation.busy", {
            operation: label === key ? translate("stackOperation.other") : label,
            seconds: Number(busy[2]),
        });
    }
    const exact = translate(message);
    if (exact !== message) {
        return exact;
    }
    const required = /^([a-zA-Z][a-zA-Z0-9_, ]*?)(?: sont)? requis(.*)$/.exec(message);
    if (required) {
        const and = translate("serverMessage.and");
        return translate("serverMessage.required", { fields: and === "serverMessage.and" ? required[1] : required[1].replace(/\bet\b/g, and),
            detail: required[2] });
    }
    const network = /^Réseau utilisé par (\d+) conteneur\(s\)$/.exec(message);
    if (network) {
        return translate("serverMessage.networkUsed", { count: Number(network[1]) });
    }
    if (depth < 4) {
        for (const { template, fields, expression } of patterns) {
            const match = expression.exec(message);
            if (match && translate(template) !== template) {
                const values = Object.fromEntries(fields.map((field, index) => [ field, field === "detail"
                    ? localizeMessage(match[index + 1], translate, depth + 1) : match[index + 1] ]));
                return translate(template, values);
            }
        }
    }
    return message;
}

/** Only call for Enhanced's cleanup result fields, never arbitrary Docker output. */
export function localizeCleanupResult(message: string, translate: Translate): string {
    if (message === "Exclu") {
        return translate("dockerResources.cleanup.excluded");
    }
    const removed = /^(\d+) supprimé\(s\)( : [\s\S]*)?$/.exec(message);
    if (removed) {
        return translate("serverMessage.cleanupRemoved", { count: Number(removed[1]),
            detail: removed[2] || "" });
    }
    for (const [ prefix, key ] of [
        [ "Reporté : ", "serverMessage.cleanupDeferred" ],
        [ "Échec : ", "serverMessage.cleanupFailed" ],
    ]) {
        if (message.startsWith(prefix)) {
            return translate(key, { detail: localizeServerMessage(message.slice(prefix.length), translate) });
        }
    }
    return localizeServerMessage(message, translate);
}

export function localizeServerResponse<T>(response: T, translate: Translate): T {
    if (!response || typeof response !== "object" || Array.isArray(response)) {
        return response;
    }
    const result = { ...response } as Record<string, unknown>;
    for (const key of [ "msg", "message", "error" ]) {
        if (typeof result[key] === "string") {
            result[key] = localizeServerMessage(result[key], translate);
        }
    }
    return result as T;
}
