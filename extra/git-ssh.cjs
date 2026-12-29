// Git invokes this transport for a mapped checkout. Validate the final host,
// port and repository, including Git URL rewrites, before invoking OpenSSH.
const { spawnSync } = require("node:child_process");
const { DOCKGE_SSH_IDENTITY: key, DOCKGE_SSH_HOSTS: hosts, DOCKGE_SSH_REMOTE: remote } = process.env;
const args = process.argv.slice(2);
const destination = /^([\w.][\w.-]*@[\w.][\w.-]*):([\w./-]+)$/.exec(remote);
const url = /^ssh:\/\/([\w.][\w.-]*@[\w.][\w.-]*)(?::(\d{1,5}))?(\/[\w./-]+)$/.exec(remote);
if (!destination && !url) {
    process.exit(1);
}
const target = destination ? destination[1] : url[1];
const repository = destination ? destination[2] : url[3];
const port = url?.[2];
if (args[0] === "-o" && args[1] === "SendEnv=GIT_PROTOCOL") {
    args.splice(0, 2);
}
if (port && args[0] === "-p" && args[1] === port) {
    args.splice(0, 2);
} else if (port) {
    process.exit(1);
}
if (args.length !== 2 || args[0] !== target || ![ "git-upload-pack", "git-receive-pack" ]
    .some(program => args[1] === program + " '" + repository + "'")) {
    process.exit(1);
}
const result = spawnSync("ssh", [
    "-F", "/dev/null", "-o", "BatchMode=yes", "-o", "IdentitiesOnly=yes", "-o", "IdentityAgent=none",
    "-o", "StrictHostKeyChecking=yes", "-o", "GlobalKnownHostsFile=/dev/null", "-o", "UpdateHostKeys=no",
    "-o", "UserKnownHostsFile=" + hosts, "-o", "SendEnv=GIT_PROTOCOL", "-o", "ConnectTimeout=15",
    "-i", key, ...(port ? [ "-p", port ] : []), "--", ...args,
], { stdio: "inherit" });
process.exit(result.status ?? 1);
