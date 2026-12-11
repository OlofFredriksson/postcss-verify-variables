import { appendFile, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
    addHtmlStyle,
    addHtmlStyleAttribute,
    appendGlobalCss,
    appendInvalidCss,
    appendSfcStyle,
    buildSandbox,
    createSandbox,
    overlayHidden,
    overlayMessage,
    pageTimeout,
    sandboxContext,
    setupTimeout,
    startSandbox,
    stopSandbox,
} from "./test-utils";

beforeEach(createSandbox, setupTimeout);

afterEach(stopSandbox, setupTimeout);

describe("Vite sandbox smoke test (only verifies that the sandbox itself works)", () => {
    beforeEach(startSandbox, setupTimeout);

    it(
        "renders the sandbox and updates the button counter",
        async () => {
            expect.assertions(3);
            expect(
                await sandboxContext.page.$eval(
                    "h1",
                    (element) => element.textContent,
                ),
            ).toBe("Vite sandbox");
            expect(
                await sandboxContext.page.$eval(
                    "p",
                    (element) => element.textContent,
                ),
            ).toBe("Button clicks: 0");
            await sandboxContext.page.click("button");
            expect(
                await sandboxContext.page.$eval(
                    "p",
                    (element) => element.textContent,
                ),
            ).toBe("Button clicks: 1");
        },
        setupTimeout,
    );
});

describe("with valid CSS", () => {
    beforeEach(startSandbox, setupTimeout);

    it(
        "the Vite sandbox renders a button",
        async () => {
            expect.assertions(3);
            expect(
                await sandboxContext.page.waitForSelector("button", {
                    timeout: pageTimeout,
                }),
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
        const configPath = join(sandboxContext.root, "vite.config.js");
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
                await sandboxContext.page.waitForSelector("button", {
                    timeout: pageTimeout,
                }),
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
            join(sandboxContext.root, "src/main.scss"),
            ":root { --imported-from-main-scss: red; }\n",
        );
        await appendFile(
            join(sandboxContext.root, "src/main.ts"),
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
                await sandboxContext.page.waitForSelector("button", {
                    timeout: pageTimeout,
                }),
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

            const file = join(sandboxContext.root, "src/app.vue");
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
                await sandboxContext.page.waitForSelector("button", {
                    timeout: pageTimeout,
                }),
            ).not.toBeNull();
            expect(await overlayHidden()).toBe(true);
            await expect(buildSandbox()).resolves.toBeDefined();
        },
        setupTimeout,
    );
});
