import { existsSync } from "node:fs";
import {
    appendFile,
    copyFile,
    cp,
    mkdir,
    mkdtemp,
    readFile,
    readdir,
    rm,
    stat,
    symlink,
    writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type ViteDevServer, build, createServer } from "vite";
import { type Browser, type Page, launch } from "puppeteer";
import { vi } from "vitest";

const sandbox = fileURLToPath(new URL("../../vite-sandbox", import.meta.url));
const modules = fileURLToPath(new URL("../../node_modules", import.meta.url));
export const setupTimeout = 60_000;
export const pageTimeout = 15_000;

let root: string | undefined;
let sandboxRoot: string;
let server: ViteDevServer | undefined;
let browser: Browser | undefined;
let page: Page;

export const sandboxContext = {
    get root(): string {
        return sandboxRoot;
    },
    get page(): Page {
        return page;
    },
};

async function linkModules(source: string, target: string): Promise<void> {
    await mkdir(target, { recursive: true });
    if (!existsSync(source)) {
        return;
    }

    const entries = await readdir(source);
    for (const entry of entries) {
        if (entry === ".vite" || entry === ".vite-temp") {
            continue;
        }
        const from = join(source, entry);
        const to = join(target, entry);
        const info = await stat(from);
        const type = info.isDirectory() ? "junction" : "file";
        await symlink(from, to, type);
    }
}

export async function createSandbox(): Promise<void> {
    root = await mkdtemp(join(tmpdir(), "verify-variables-sandbox-"));
    sandboxRoot = join(root, "vite-sandbox");
    await cp(sandbox, sandboxRoot, {
        recursive: true,
        filter: (source) => source !== join(sandbox, "node_modules"),
    });
    await copyFile(
        fileURLToPath(new URL("../../tsconfig.json", import.meta.url)),
        join(root, "tsconfig.json"),
    );
    await symlink(modules, join(root, "node_modules"), "junction");
    await linkModules(
        join(sandbox, "node_modules"),
        join(sandboxRoot, "node_modules"),
    );
}

export async function startSandbox(): Promise<void> {
    server = await createServer({
        root: sandboxRoot,
        server: { host: "127.0.0.1", port: 0 },
    });
    vi.spyOn(server.config.logger, "warn").mockImplementation(() => undefined);
    await server.listen();
    const url = server.resolvedUrls?.local[0];
    if (!url) {
        throw new Error("Vite did not provide a local URL");
    }
    browser = await launch({
        headless: true,
        args: ["--no-sandbox"],
    });
    page = await browser.newPage();
    await page.goto(url, { waitUntil: "networkidle0" });
}

export async function stopSandbox(): Promise<void> {
    try {
        await browser?.close();
    } finally {
        try {
            await server?.close();
        } finally {
            vi.restoreAllMocks();
            if (root) {
                await rm(root, { recursive: true, force: true });
            }
            root = undefined;
            server = undefined;
            browser = undefined;
        }
    }
}

export async function appendInvalidCss(): Promise<void> {
    await appendFile(
        join(sandboxRoot, "src/style.css"),
        "\nmain { color: var(--undefined-for-overlay); }\n",
    );
}

export async function appendSfcStyle(
    css: string,
    attributes: string = "",
): Promise<void> {
    await appendFile(
        join(sandboxRoot, "src/app.vue"),
        `\n<style${attributes}>\n${css}\n</style>\n`,
    );
}

export async function addHtmlStyle(css: string): Promise<void> {
    const file = join(sandboxRoot, "index.html");
    const html = await readFile(file, "utf8");
    if (!html.includes("</head>")) {
        throw new Error("Vite sandbox HTML is missing the closing head tag");
    }
    await writeFile(
        file,
        html.replace("</head>", () => `<style>\n${css}\n</style>\n</head>`),
    );
}

export async function addHtmlStyleAttribute(css: string): Promise<void> {
    const file = join(sandboxRoot, "index.html");
    const html = await readFile(file, "utf8");
    const app = '<div id="app"></div>';
    if (!html.includes(app)) {
        throw new Error("Vite sandbox HTML is missing the app element");
    }
    await writeFile(
        file,
        html.replace(app, () => `<div id="app" style="${css}"></div>`),
    );
}

export async function appendGlobalCss(css: string): Promise<void> {
    await appendFile(join(sandboxRoot, "src/style.css"), `\n${css}\n`);
}

export async function overlayMessage(): Promise<string | null | undefined> {
    const overlay = await page.waitForSelector("vite-error-overlay", {
        visible: true,
        timeout: pageTimeout,
    });
    return overlay?.evaluate((element) => element.shadowRoot?.textContent);
}

export async function overlayHidden(): Promise<boolean> {
    await page.waitForFunction(
        () => !document.querySelector("vite-error-overlay"),
        { timeout: pageTimeout },
    );
    return (await page.$("vite-error-overlay")) === null;
}

export function buildSandbox(): ReturnType<typeof build> {
    return build({
        root: sandboxRoot,
        logLevel: "silent",
        build: { write: false },
    });
}
