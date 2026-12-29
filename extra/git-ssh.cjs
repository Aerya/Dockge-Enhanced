// Git invokes this transport for a mapped checkout. Validate the final host,
// port and repository, including Git URL rewrites, before invoking OpenSSH.
const { spawnSync } = require("node:child_process");
const { isIP } = require("node:net");
const { DOCKGE_SSH_IDENTITY: key, DOCKGE_SSH_HOSTS: hosts, DOCKGE_SSH_REMOTE: remote } = process.env;
const args = process.argv.slice(2);
const destination = /^(?<user>[\w.][\w.-]*)@(?<host>[\w.][\w.-]*):(?<repository>[\w./-]+)$/.exec(remote)?.groups;
const url = /^ssh:\/\/(?<user>[\w.][\w.-]*)@(?:(?<host>[\w.][\w.-]*)|\[(?<ipv6>[a-fA-F\d:.]+)\])(?::(?<port>\d{1,5}))?(?<repository>\/[\w./-]+)$/.exec(remote)?.groups;
const endpoint = destination || url;
if (!endpoint || (endpoint.ipv6 && isIP(endpoint.ipv6) !== 6)) {
    process.exit(1);
}
// Git removes the brackets around an IPv6 literal before invoking SSH.
const { user, host, ipv6, repository, port } = endpoint;
const target = user + "@" + (host || ipv6);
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
