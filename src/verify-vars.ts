import { type Plugin, type Root, parse } from "postcss";
import valueParser from "postcss-value-parser";

export const VERIFY_VARS_PLUGIN_NAME = "postcss-verify-variables-vars";

/**
 * Configuration options for postcss-verify-variables-vars.
 */
export interface VerifyOptions {
    /**
     * Variable names that are allowed without being defined in the processed CSS.
     * Specify each name exactly, including the `--` prefix.
     *
     * @defaultValue `[]`
     */
    ignore?: Array<string | RegExp>;

    /**
     * Already compiled global CSS containing variables that are provided at the
     * final build stage. Variables declared in this string are allowed in the
     * processed CSS even if they are not declared in the PostCSS root.
     * The string must be valid CSS.
     *
     * @defaultValue `""`
     */
    global?: string;

    /**
     * Custom text displayed above an undefined-variable error.
     */
    errorBanner?: string;
}

function collectDefinedVars(root: Root, definedVars: Set<string>): void {
    root.walkDecls((decl) => {
        if (decl.prop.startsWith("--")) {
            definedVars.add(decl.prop);
        }
    });
    root.walkAtRules(/^property$/i, (rule) => {
        const name = rule.params.trim();
        if (name.startsWith("--")) {
            definedVars.add(name);
        }
    });
}

/**
 * Find the custom properties referenced by `var()` in a declaration value,
 * including references nested in fallbacks and other functions. Strings and
 * unquoted `url()` contents are not searched.
 */
function findReferencedVars(value: string): string[] {
    const names: string[] = [];
    valueParser(value).walk((node) => {
        if (node.type !== "function" || node.value.toLowerCase() !== "var") {
            return;
        }

        const divider = node.nodes.findIndex((child) => child.type === "div");
        const argument =
            divider === -1 ? node.nodes : node.nodes.slice(0, divider);
        const name = valueParser
            .stringify(argument.filter((child) => child.type !== "comment"))
            .trim();
        if (name.startsWith("--")) {
            names.push(name);
        }
    });
    return names;
}

function verifyVars(opts: VerifyOptions = {}): Plugin {
    const ignoredNames = new Set(
        (opts.ignore || []).filter(
            (entry): entry is string => typeof entry === "string",
        ),
    );
    const ignorePatterns = (opts.ignore || [])
        .filter((entry): entry is RegExp => entry instanceof RegExp)
        .map((pattern) => new RegExp(pattern.source, pattern.flags));
    const globalDefinedVars = new Set<string>();
    if (opts.global !== undefined) {
        collectDefinedVars(
            parse(opts.global, { from: undefined }),
            globalDefinedVars,
        );
    }

    return {
        postcssPlugin: VERIFY_VARS_PLUGIN_NAME,
        Once(root) {
            const definedVars = new Set(globalDefinedVars);
            collectDefinedVars(root, definedVars);

            root.walkDecls((decl) => {
                if (!decl.value.toLowerCase().includes("var(")) {
                    return;
                }

                for (const varName of findReferencedVars(decl.value)) {
                    const isIgnored =
                        ignoredNames.has(varName) ||
                        ignorePatterns.some((pattern) => {
                            pattern.lastIndex = 0;
                            return pattern.test(varName);
                        });
                    if (!definedVars.has(varName) && !isIgnored) {
                        throw decl.error(
                            [
                                ...(opts.errorBanner ? [opts.errorBanner] : []),
                                `CSS variable "${varName}" referenced in "${decl.prop}" could not be verified.`,
                                'It is not declared in the processed CSS or "global" and is not listed in "ignore".',
                                "Declare the variable in the processed CSS.",
                                'If it is defined elsewhere, provide its CSS via "global" or add its name to "ignore".',
                            ].join("\n"),
                            { word: varName },
                        );
                    }
                }
            });
        },
    };
}

verifyVars.postcss = true;

export default verifyVars;
