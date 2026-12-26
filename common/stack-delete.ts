interface DeleteTarget {
    name: string;
    isExternal?: boolean;
    externalPath?: string;
    externalProject?: string;
}

export function deletionTarget(stack: DeleteTarget, endpoint: string) {
    return JSON.stringify([ endpoint, stack.name, !!stack.isExternal, stack.externalPath, stack.externalProject ]);
}

export function deletionSummary(stack: DeleteTarget, removeFiles: boolean, force: boolean) {
    const removed = [ "stackDelete.resources" ];
    const kept = [ "stackDelete.preserved" ];
    if (stack.isExternal) {
        removed.push("stackDelete.registration");
    }
    if (removeFiles) {
        removed.push("stackDelete.directory");
    } else {
        kept.push("stackDelete.files");
    }
    return { removed,
        kept,
        requiresName: removeFiles || force,
        requiresPath: !!stack.isExternal && removeFiles };
}
