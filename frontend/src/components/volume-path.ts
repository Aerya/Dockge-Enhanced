export async function copyVolumePath(element: HTMLElement): Promise<boolean> {
    const text = element.textContent;
    if (!text) {
        return false;
    }
    const doc = element.ownerDocument;
    try {
        const clipboard = doc.defaultView?.navigator.clipboard;
        if (clipboard?.writeText) {
            await clipboard.writeText(text);
            return true;
        }
    } catch {
        // Clipboard access may be denied even on secure origins.
    }

    try {
        const selection = doc.getSelection();
        if (!selection || !element.isConnected) {
            return false;
        }
        selection.selectAllChildren(element);
        if (doc.execCommand("copy")) {
            selection.removeAllRanges();
            return true;
        }
    } catch {
        // Keep the path selected for manual copying when possible.
    }
    return false;
}
