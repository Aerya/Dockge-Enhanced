// Keep the full inventory for logs, actions and stack status.
export function containerVisibility(instances, hideStopped, editing) {
    const hiddenServices = new Set();
    if (!hideStopped || editing) {
        return { instances, hiddenServices };
    }

    const visible = instances.filter(instance => {
        if ([ "exited", "dead", "created" ].includes(instance.state)) {
            hiddenServices.add(instance.service);
            return false;
        }
        return true;
    });
    // A service with mixed replicas must keep its card.
    for (const instance of visible) {
        hiddenServices.delete(instance.service);
    }
    return { instances: visible, hiddenServices };
}
