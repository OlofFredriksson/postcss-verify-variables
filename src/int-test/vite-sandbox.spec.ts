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
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sandbox = fileURLToPath(new URL("../../vite-sandbox", import.meta.url));
const modules = fileURLToPath(new URL("../../node_modules", import.meta.url));
const setupTimeout = 60_000;
const pageTimeout = 15_000;

let root: string | undefined;
let sandboxRoot: string;
let server: ViteDevServer | undefined;
let browser: Browser | undefined;
let page: Page;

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

async function createSandbox(): Promise<void> {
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

async function startSandbox(): Promise<void> {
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

async function stopSandbox(): Promise<void> {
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

async function appendInvalidCss(): Promise<void> {
    await appendFile(
        join(sandboxRoot, "src/style.css"),
        "\nmain { color: var(--undefined-for-overlay); }\n",
    );
}

async function appendSfcStyle(
    css: string,
    attributes: string = "",
): Promise<void> {
    await appendFile(
        join(sandboxRoot, "src/app.vue"),
        `\n<style${attributes}>\n${css}\n</style>\n`,
    );
}

async function addHtmlStyle(css: string): Promise<void> {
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

async function addHtmlStyleAttribute(css: string): Promise<void> {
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

async function appendGlobalCss(css: string): Promise<void> {
    await appendFile(join(sandboxRoot, "src/style.css"), `\n${css}\n`);
}

async function overlayMessage(): Promise<string | null | undefined> {
    const overlay = await page.waitForSelector("vite-error-overlay", {
        visible: true,
        timeout: pageTimeout,
    });
    return overlay?.evaluate((element) => element.shadowRoot?.textContent);
}

async function overlayHidden(): Promise<boolean> {
    await page.waitForFunction(
        () => !document.querySelector("vite-error-overlay"),
        { timeout: pageTimeout },
    );
    return (await page.$("vite-error-overlay")) === null;
}

function buildSandbox(): ReturnType<typeof build> {
    return build({
        root: sandboxRoot,
        logLevel: "silent",
        build: { write: false },
    });
}

beforeEach(createSandbox, setupTimeout);

afterEach(stopSandbox, setupTimeout);

describe("with valid CSS", () => {
    beforeEach(startSandbox, setupTimeout);

    it(
        "the Vite sandbox renders a button",
        async () => {
            expect.assertions(3);
            expect(
                await page.waitForSelector("button", { timeout: pageTimeout }),
            ).not.toBeNull();
            expect(await overlayHidden()).toBe(true);
            await expect(buildSandbox()).resolves.toBeDefined();
        },
        setupTimeout,
    );
});

describe("with an undefined CSS variable", () => {
    beforeEach(appendInvalidCss);

    beforeEach(startSandbox, setupTimeout);

    it(
        "Vite displays the variable error in its overlay",
        async () => {
            expect.assertions(3);
            const message = await overlayMessage();
            expect(message).toContain('CSS variable "--undefined-for-overlay"');
            expect(message).toContain("postcss-verify-variables:development");
            await expect(buildSandbox()).rejects.toThrow(
                'CSS variable "--undefined-for-overlay"',
            );
        },
        setupTimeout,
    );
});

describe("with a custom error banner", () => {
    beforeEach(async () => {
        await appendInvalidCss();
        const configPath = join(sandboxRoot, "vite.config.js");
        const config = await readFile(configPath, "utf8");
        await writeFile(
            configPath,
            config.replace(
                "verifyVarsVite()",
                'verifyVarsVite({ errorBanner: "Custom variable error" })',
            ),
        );
    });

    beforeEach(startSandbox, setupTimeout);

    it(
        "Vite displays the banner above the variable error in its overlay",
        async () => {
            expect.assertions(2);
            const message = await overlayMessage();
            expect(message).toContain(
                'Custom variable error\nCSS variable "--undefined-for-overlay"',
            );
            await expect(buildSandbox()).rejects.toThrow(
                'Custom variable error\nCSS variable "--undefined-for-overlay"',
            );
        },
        setupTimeout,
    );
});

describe.each([
    ["a Vue SFC style block", ""],
    ["a scoped Vue SFC style block", " scoped"],
    ["a Vue SFC style block compiled from Sass", ' lang="scss"'],
])("with an undefined CSS variable in %s", (_name, attributes) => {
    beforeEach(() =>
        appendSfcStyle("main { color: var(--undefined-in-sfc); }", attributes),
    );

    beforeEach(startSandbox, setupTimeout);

    it(
        "Vite displays the variable error in its overlay",
        async () => {
            expect.assertions(2);
            expect(await overlayMessage()).toContain(
                'CSS variable "--undefined-in-sfc"',
            );
            await expect(buildSandbox()).rejects.toThrow(
                'CSS variable "--undefined-in-sfc"',
            );
        },
        setupTimeout,
    );
});

describe("with an undefined CSS variable in an inline HTML style", () => {
    beforeEach(() => addHtmlStyle("main { color: var(--undefined-in-html); }"));

    beforeEach(startSandbox, setupTimeout);

    it(
        "Vite displays the variable error in its overlay",
        async () => {
            expect.assertions(2);
            expect(await overlayMessage()).toContain(
                'CSS variable "--undefined-in-html"',
            );
            await expect(buildSandbox()).rejects.toThrow(
                'CSS variable "--undefined-in-html"',
            );
        },
        setupTimeout,
    );
});

describe("with an undefined CSS variable in an HTML style attribute", () => {
    beforeEach(() =>
        addHtmlStyleAttribute(
            "background-image: url(data:image/svg+xml,%3Csvg/%3E); color: var(--undefined-in-html-attribute);",
        ),
    );

    beforeEach(startSandbox, setupTimeout);

    it(
        "Vite reports the variable in development and production builds",
        async () => {
            expect.assertions(2);
            expect(await overlayMessage()).toContain(
                'CSS variable "--undefined-in-html-attribute"',
            );
            await expect(buildSandbox()).rejects.toThrow(
                'CSS variable "--undefined-in-html-attribute"',
            );
        },
        setupTimeout,
    );
});

describe("with a CSS variable declared in a Vue SFC style block", () => {
    beforeEach(async () => {
        await appendSfcStyle(":root { --declared-in-sfc: red; }");
        await appendGlobalCss("main { color: var(--declared-in-sfc); }");
    });

    beforeEach(startSandbox, setupTimeout);

    it(
        "Vite counts the declaration and shows no error",
        async () => {
            expect.assertions(3);
            expect(
                await page.waitForSelector("button", { timeout: pageTimeout }),
            ).not.toBeNull();
            expect(await overlayHidden()).toBe(true);
            await expect(buildSandbox()).resolves.toBeDefined();
        },
        setupTimeout,
    );
});

describe("with a CSS variable imported from Sass and used in a Vue SFC", () => {
    beforeEach(async () => {
        await writeFile(
            join(sandboxRoot, "src/main.scss"),
            ":root { --imported-from-main-scss: red; }\n",
        );
        await appendFile(
            join(sandboxRoot, "src/main.ts"),
            '\nimport "./main.scss";\n',
        );
        await appendSfcStyle("main { color: var(--imported-from-main-scss); }");
    });

    beforeEach(startSandbox, setupTimeout);

    it(
        "Vite counts the imported Sass declaration and shows no error",
        async () => {
            expect.assertions(3);
            expect(
                await page.waitForSelector("button", { timeout: pageTimeout }),
            ).not.toBeNull();
            expect(await overlayHidden()).toBe(true);
            await expect(buildSandbox()).resolves.toBeDefined();
        },
        setupTimeout,
    );
});

describe("with an undefined CSS variable declared in a Vue SFC style block that is then removed", () => {
    beforeEach(() =>
        appendSfcStyle("main { color: var(--undefined-in-sfc); }"),
    );

    beforeEach(startSandbox, setupTimeout);

    it(
        "Vite clears the variable error from its overlay",
        async () => {
            expect.assertions(3);
            expect(await overlayMessage()).toContain(
                'CSS variable "--undefined-in-sfc"',
            );

            const file = join(sandboxRoot, "src/app.vue");
            const content = await readFile(file, "utf8");
            await writeFile(
                file,
                content.slice(0, content.indexOf("\n<style")),
            );

            expect(await overlayHidden()).toBe(true);
            await expect(buildSandbox()).resolves.toBeDefined();
        },
        setupTimeout,
    );
});

describe("with a CSS variable declared in an inline HTML style", () => {
    beforeEach(async () => {
        await addHtmlStyle(":root { --declared-in-html: red; }");
        await appendGlobalCss("main { color: var(--declared-in-html); }");
    });

    beforeEach(startSandbox, setupTimeout);

    it(
        "Vite counts the declaration and shows no error",
        async () => {
            expect.assertions(3);
            expect(
                await page.waitForSelector("button", { timeout: pageTimeout }),
            ).not.toBeNull();
            expect(await overlayHidden()).toBe(true);
            await expect(buildSandbox()).resolves.toBeDefined();
        },
        setupTimeout,
    );
});
