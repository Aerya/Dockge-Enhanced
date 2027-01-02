import { repositorySsh } from "./git-ssh";
import { execFile } from "./buffered-process";
import { lstat, realpath } from "node:fs/promises";
import path from "node:path";
import { isDeepStrictEqual, promisify } from "node:util";
import { composeLabelIsTrue } from "../common/compose-labels";
import { assertNoUpdateWorkflow, type WorkflowModel } from "./update-workflow";
import { resolveNetworkNamespaceRecreateTargets } from "./compose-network-namespace";
import { ValidationError } from "./util-server";
import type { ComposeRun } from "./service-rollout";

const exec = promisify(execFile);
export type GitUpdateMode = "git" | "images" | "all";

export function validGitUpdateMode(mode: unknown): mode is GitUpdateMode {
    return mode === "git" || mode === "images" || mode === "all";
}

// Only real directories below the managed stack. Never follow a worktree
// pointer, a symlink, an external context or a repository above the stack.
async function repository(root: string, context: unknown) {
    if (typeof context !== "string" || !path.isAbsolute(context)) {
        return;
    }
    let dir = path.resolve(context);
    const relative = path.relative(root, dir);
    if (relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative)) {
        return;
    }
    if (await realpath(dir) !== dir || !(await lstat(dir)).isDirectory()) {
        return;
    }
    for (;;) {
        const entry = await lstat(path.join(dir, ".git")).catch((error: NodeJS.ErrnoException) => {
            if (error.code !== "ENOENT") {
                throw error;
            }
            return undefined;
        });
        if (entry) {
            return entry.isDirectory() ? path.relative(root, dir) || "." : undefined;
        }
        if (dir === root) {
            return;
        }
        dir = path.dirname(dir);
    }
}

export async function gitBuildPlan(directory: string, model: WorkflowModel) {
    assertNoUpdateWorkflow(model);
    const root = path.resolve(directory);
    if (await realpath(root) !== root) {
        return;
    }
    const repos = new Set<string>();
    const local = new Set<string>();
    const gitImages = new Set<string>();
    const built: string[] = [];
    const images: string[] = [];
    const consumers: string[] = [];
    const entries = Object.entries(model.services);
    for (const [ name, service ] of entries) {
        if (!/^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(name)
            || composeLabelIsTrue(service.labels as Record<string, unknown>, "dockge.rollout.enabled")) {
            return;
        }
        if (!service.build) {
            continue;
        }
        const context = (service.build as { context?: unknown }).context;
        const repo = await repository(root, context);
        const tag = String(service.image || `${model.name}-${name}`).replace(/:latest$/, "");
        local.add(tag);
        if (repo) {
            repos.add(repo);
            built.push(name);
            gitImages.add(tag);
        }
    }
    if (!repos.size) {
        return;
    }
    for (const [ name, service ] of entries) {
        if (service.build || typeof service.image !== "string") {
            continue;
        }
        const tag = service.image.replace(/:latest$/, "");
        if (gitImages.has(tag)) {
            consumers.push(name);
        } else if (!local.has(tag)) {
            images.push(name);
        }
    }
    return { repos: [ ...repos ].sort(),
        built,
        consumers,
        images };
}

type Plan = NonNullable<Awaited<ReturnType<typeof gitBuildPlan>>>;

async function git(cwd: string, args: string[]) {
    try {
        const { stdout } = await exec("git", [
            "-c", "safe.directory=" + cwd, "-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false",
            ...args,
        ], {
            cwd,
            timeout: 120000,
            maxBuffer: 256 * 1024,
            encoding: "utf8",
            env: { ...process.env,
                GIT_TERMINAL_PROMPT: "0",
                GIT_SSH_COMMAND: "ssh -o BatchMode=yes -o StrictHostKeyChecking=yes",
                ...(args[0] === "pull" ? await repositorySsh(cwd) : undefined) },
        });
        return stdout.trim();
    } catch {
        // Git diagnostics can include private remote URLs and credentials.
        throw new ValidationError("gitBuild.pullFailed");
    }
}

export async function pullBuildRepositories(root: string, repos: string[]) {
    async function clean(repo: string) {
        const cwd = path.resolve(root, repo);
        if (await repository(root, cwd) !== repo || await git(cwd, [ "rev-parse", "--show-toplevel" ]) !== cwd
            || (await git(cwd, [ "status", "--porcelain=v1", "--untracked-files=normal" ]))
                .split("\n").some(line => line && !(repo === "." && line === "?? .dockge-meta.json"))) {
            throw new ValidationError("gitBuild.dirty");
        }
        return cwd;
    }
    for (const repo of repos) {
        await clean(repo);
    }
    for (const repo of repos) {
        const cwd = await clean(repo);
        await git(cwd, [ "pull", "--ff-only", "--no-rebase", "--no-recurse-submodules" ]);
    }
}

export async function readBuildPlan(root: string, compose: ComposeRun) {
    const model = JSON.parse(await compose([ "config", "--format", "json" ], 30000)) as WorkflowModel;
    const plan = await gitBuildPlan(root, model);
    if (!plan) {
        throw new ValidationError("gitBuild.changed");
    }
    return { model,
        plan };
}

export async function runBuildUpdate(options: {
    root: string;
    mode: GitUpdateMode;
    preview: unknown;
    compose: ComposeRun;
    execute: (args: string[], targets?: string[]) => Promise<void>;
    beforeGit: () => Promise<void>;
    beforeUpdate: (services: string[]) => Promise<void>;
    beforeUp: () => Promise<void>;
}) {
    const { root, mode, preview, compose, execute } = options;
    const { model, plan } = await readBuildPlan(root, compose);
    if (!validGitUpdateMode(mode) || !isDeepStrictEqual(plan, preview) || (mode === "images" && !plan.images.length)) {
        throw new ValidationError("gitBuild.changed");
    }
    const check = async () => {
        const current = await readBuildPlan(root, compose);
        if (!isDeepStrictEqual(current.model, model) || !isDeepStrictEqual(current.plan, plan)) {
            throw new ValidationError("gitBuild.changed");
        }
    };
    const services = resolveNetworkNamespaceRecreateTargets(model, targets(plan, mode));
    const running = async () => new Set((await compose([ "ps", "--status", "running", "--services" ], 15000)).trim().split(/\s+/));
    const initial = await running();
    const active = services.filter(name => initial.has(name));
    await options.beforeUpdate(active);
    await check();
    if (mode !== "images") {
        await options.beforeGit();
        await pullBuildRepositories(root, plan.repos);
        await check();
        await execute([ "build", ...plan.built ]);
    }
    if (mode !== "git" && plan.images.length) {
        await check();
        await execute([ "pull", ...plan.images ]);
    }
    if (!active.length) {
        return;
    }
    await check();
    const live = await running();
    const restart = active.filter(name => live.has(name));
    if (restart.length) {
        await options.beforeUp();
        await execute([ "up", "-d", "--no-deps", "--no-build", "--pull", "never", ...restart ], restart);
    }
}

function targets(plan: Plan, mode: GitUpdateMode) {
    return [
        ...(mode === "images" ? [] : [ ...plan.built, ...plan.consumers ]),
        ...(mode === "git" ? [] : plan.images),
    ];
}
