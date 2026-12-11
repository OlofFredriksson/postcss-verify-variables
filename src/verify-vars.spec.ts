import postcss, { type Result } from "postcss";
import { describe, expect, it } from "vitest";
import verifyVars, { type VerifyOptions } from "./verify-vars.ts";

const processCss = async (
    css: string,
    options?: VerifyOptions,
): Promise<Result> =>
    postcss([verifyVars(options)]).process(css, { from: undefined });

describe("verifyVars", () => {
    it("allows variables defined anywhere in the stylesheet", async () => {
        expect.assertions(1);

        const result = await processCss(
            ".component { color: var(--text-color); } :root { --text-color: black; }",
        );

        expect(result.css).toBe(
            ".component { color: var(--text-color); } :root { --text-color: black; }",
        );
    });

    it("allows variables defined in the html selector", async () => {
        expect.assertions(1);

        const css =
            "html { --text-color: black; } .component { color: var(--text-color); }";

        const result = await processCss(css);

        expect(result.css).toBe(css);
    });

    it("allows properties registered anywhere in the stylesheet", async () => {
        expect.assertions(1);
        const css =
            ".component { color: var(--color); } @media screen { @PROPERTY --color { initial-value: red; } }";

        const result = await processCss(css);

        expect(result.css).toBe(css);
    });

    it("allows properties registered in global CSS", async () => {
        expect.assertions(1);
        const css = ".component { color: var(--color); }";

        const result = await processCss(css, {
            global: "@property --color { initial-value: red; }",
        });

        expect(result.css).toBe(css);
    });

    it("matches registered property names exactly and ignores other at-rules", async () => {
        expect.assertions(2);
        await expect(
            processCss(
                "@property --Color { initial-value: red; } .component { color: var(--color); }",
            ),
        ).rejects.toThrow('"--color"');
        await expect(
            processCss("@other --color {} .component { color: var(--color); }"),
        ).rejects.toThrow('"--color"');
    });

    it("rejects undefined references within the html selector", async () => {
        expect.assertions(1);
        await expect(
            processCss("html { --text-color: var(--missing); }"),
        ).rejects.toThrow("--missing");
    });

    it("rejects an undefined variable and reports its declaration", async () => {
        expect.assertions(1);
        await expect(
            processCss(".component { color: var(--missing); }"),
        ).rejects.toMatchObject({
            plugin: "postcss-verify-variables",
            reason: [
                'CSS variable "--missing" referenced in "color" could not be verified.',
                'It is not declared in the processed CSS or "global" and is not listed in "ignore".',
                "Declare the variable in the processed CSS.",
                'If it is defined elsewhere, provide its CSS via "global" or add its name to "ignore".',
            ].join("\n"),
        });
    });

    it("places a custom banner above the undefined-variable error", async () => {
        expect.assertions(1);
        await expect(
            processCss(".component { color: var(--missing); }", {
                errorBanner: "Custom heading\nAdditional context",
            }),
        ).rejects.toMatchObject({
            reason: [
                "Custom heading",
                "Additional context",
                'CSS variable "--missing" referenced in "color" could not be verified.',
                'It is not declared in the processed CSS or "global" and is not listed in "ignore".',
                "Declare the variable in the processed CSS.",
                'If it is defined elsewhere, provide its CSS via "global" or add its name to "ignore".',
            ].join("\n"),
            line: 1,
            column: 25,
        });
    });

    it("does not add a blank line for an empty banner", async () => {
        expect.assertions(1);
        await expect(
            processCss(".component { color: var(--missing); }", {
                errorBanner: "",
            }),
        ).rejects.toMatchObject({
            reason: expect.stringMatching(/^CSS variable "--missing"/),
        });
    });

    it("allows undefined variables listed in ignore", async () => {
        expect.assertions(1);

        const result = await processCss(
            ".component { color: var(--external); }",
            {
                ignore: ["--external"],
            },
        );

        expect(result.css).toBe(".component { color: var(--external); }");
    });

    it("allows variables declared in the global CSS", async () => {
        expect.assertions(1);
        const result = await processCss(
            ".component { color: var(--global-color); }",
            {
                global: ":root { --global-color: rebeccapurple; }",
            },
        );

        expect(result.css).toBe(".component { color: var(--global-color); }");
    });

    it("allows variables matching an ignore regular expression", async () => {
        expect.assertions(2);
        const result = await processCss(
            ".component { color: var(--fkds-color); background: var(--fkds-surface); }",
            { ignore: [/^--fkds-/g] },
        );

        expect(result.css).toBe(
            ".component { color: var(--fkds-color); background: var(--fkds-surface); }",
        );
        await expect(
            processCss(".component { color: var(--other-color); }", {
                ignore: [/^--fkds-/g],
            }),
        ).rejects.toThrow("--other-color");
    });

    it("does not check undefined variable references in global CSS", async () => {
        expect.assertions(1);
        const result = await processCss(".component { color: red; }", {
            global: ":root { color: var(--missing); }",
        });

        expect(result.css).toBe(".component { color: red; }");
    });

    it.each(["/* --missing: red; */", ':root { content: "--missing: red;"; }'])(
        "does not treat non-declarations in global CSS as variables: %s",
        async (global) => {
            expect.assertions(1);
            await expect(
                processCss(".component { color: var(--missing); }", { global }),
            ).rejects.toThrow("--missing");
        },
    );

    it("rejects malformed global CSS", async () => {
        expect.assertions(1);
        await expect(
            processCss(".component { color: red; }", {
                global: ":root { --color: red;",
            }),
        ).rejects.toThrow("Unclosed block");
    });

    it("treats the var() function name case-insensitively", async () => {
        expect.assertions(2);
        await expect(
            processCss(".component { color: VAR(--missing); }"),
        ).rejects.toThrow("--missing");

        const result = await processCss(
            ":root { --text-color: black; } .component { color: Var(--text-color); }",
        );

        expect(result.css).toContain("Var(--text-color)");
    });

    it("checks variables nested in fallbacks", async () => {
        expect.assertions(1);
        await expect(
            processCss(
                ":root { --text-color: black; } .component { color: var(--text-color, var(--fallback)); }",
            ),
        ).rejects.toThrow("--fallback");
    });

    it("requires the variable itself even when the fallback is a plain value", async () => {
        expect.assertions(1);
        await expect(
            processCss(".component { padding: var(--missing, 10px); }"),
        ).rejects.toThrow("--missing");
    });

    it("checks variables nested in deeper fallbacks", async () => {
        expect.assertions(1);
        await expect(
            processCss(
                ":root { --a: 1; } .component { color: var(--a, var(--b, var(--c))); }",
            ),
        ).rejects.toThrow("--b");
    });

    it("checks variables used inside other functions", async () => {
        expect.assertions(2);
        await expect(
            processCss(".component { width: calc(var(--missing) * 2); }"),
        ).rejects.toThrow("--missing");

        const result = await processCss(
            ":root { --gap: 4px; } .component { width: calc(var(--gap) * 2); }",
        );

        expect(result.css).toContain("calc(var(--gap) * 2)");
    });

    it("checks every reference in a declaration value", async () => {
        expect.assertions(1);
        await expect(
            processCss(
                ":root { --a: 1px; } .component { margin: var(--a) var(--b); }",
            ),
        ).rejects.toThrow("--b");
    });

    it("checks variables used in other custom property values", async () => {
        expect.assertions(2);
        await expect(
            processCss(":root { --a: var(--missing); }"),
        ).rejects.toThrow("--missing");

        const result = await processCss(":root { --a: 1px; --b: var(--a); }");

        expect(result.css).toBe(":root { --a: 1px; --b: var(--a); }");
    });

    it.each([
        ["whitespace", "var(   --missing   )"],
        ["newlines", "var(\n    --missing\n)"],
        ["a leading comment", "var(/* note */ --missing)"],
        ["a trailing comment", "var(--missing /* note */)"],
        ["a fallback after whitespace", "var( --missing , red )"],
    ])("detects a reference with %s", async (_name, value) => {
        expect.assertions(1);
        await expect(
            processCss(`.component { color: ${value}; }`),
        ).rejects.toThrow('CSS variable "--missing"');
    });

    it.each([
        "var( --defined )",
        "var(\n--defined\n)",
        "var(/* c */ --defined)",
    ])("resolves a defined variable written as %j", async (value) => {
        expect.assertions(1);
        const css = `:root { --defined: red; } .component { color: ${value}; }`;

        const result = await processCss(css);

        expect(result.css).toBe(css);
    });

    it.each([
        '"var(--missing)"',
        "'var(--missing)'",
        '"before var(--missing) after"',
    ])("does not check text inside the string %s", async (value) => {
        expect.assertions(1);
        const css = `.component { content: ${value}; }`;

        const result = await processCss(css);

        expect(result.css).toBe(css);
    });

    it("still checks a reference next to a string", async () => {
        expect.assertions(1);
        await expect(
            processCss('.component { content: "text" var(--missing); }'),
        ).rejects.toThrow("--missing");
    });

    it("does not check unquoted url() contents", async () => {
        expect.assertions(1);
        const css = ".component { background: url(var(--missing)); }";

        const result = await processCss(css);

        expect(result.css).toBe(css);
    });

    it("does not treat functions that merely end in var as var()", async () => {
        expect.assertions(1);
        const css = ".component { color: not-var(--missing); }";

        const result = await processCss(css);

        expect(result.css).toBe(css);
    });

    it("ignores var() with a name that is not a custom property", async () => {
        expect.assertions(1);
        const css = ".component { color: var(missing); }";

        const result = await processCss(css);

        expect(result.css).toBe(css);
    });

    it("matches variable names case-sensitively", async () => {
        expect.assertions(1);
        await expect(
            processCss(
                ":root { --Color: red; } .component { color: var(--color); }",
            ),
        ).rejects.toThrow('"--color"');
    });

    it("does not treat a longer or shorter declared name as a match", async () => {
        expect.assertions(2);
        await expect(
            processCss(
                ":root { --color-primary: red; } .component { color: var(--color); }",
            ),
        ).rejects.toThrow('"--color"');
        await expect(
            processCss(
                ":root { --color: red; } .component { color: var(--color-primary); }",
            ),
        ).rejects.toThrow('"--color-primary"');
    });

    it("supports underscores and digits in variable names", async () => {
        expect.assertions(1);
        const css =
            ":root { --space_2x: 8px; } .component { margin: var(--space_2x); }";

        const result = await processCss(css);

        expect(result.css).toBe(css);
    });

    it("supports non-ASCII variable names", async () => {
        expect.assertions(2);
        const css = ":root { --färg: red; } .component { color: var(--färg); }";

        const result = await processCss(css);

        expect(result.css).toBe(css);
        await expect(
            processCss(".component { color: var(--färg); }"),
        ).rejects.toThrow('"--färg"');
    });

    it("supports escaped variable names", async () => {
        expect.assertions(2);
        const css =
            ":root { --\\31 23: red; } .component { color: var(--\\31 23); }";

        const result = await processCss(css);

        expect(result.css).toBe(css);
        await expect(
            processCss(".component { color: var(--\\31 23); }"),
        ).rejects.toThrow("--\\31 23");
    });

    it("allows an ignored variable nested in a fallback", async () => {
        expect.assertions(1);
        const result = await processCss(
            ".component { color: var(--a, var(--b)); }",
            { ignore: ["--a", "--b"] },
        );

        expect(result.css).toBe(".component { color: var(--a, var(--b)); }");
    });

    it("reports the position of the undefined variable", async () => {
        expect.assertions(1);
        await expect(
            processCss(".component {\n    color: var(--missing);\n}"),
        ).rejects.toMatchObject({ line: 2, column: 16 });
    });
});
