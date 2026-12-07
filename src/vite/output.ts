import type { Plugin, Rolldown } from "vite";
import postcss, { CssSyntaxError } from "postcss";
import verifyVars, {
    type VerifyOptions,
    VERIFY_VARS_PLUGIN_NAME,
} from "../verify-vars.ts";
import { verifyStyles } from "./verify-styles.ts";

const decoder = new TextDecoder();

type OutputAsset = Rolldown.OutputAsset;

function readSource(asset: OutputAsset): string {
    return typeof asset.source === "string"
        ? asset.source
        : decoder.decode(asset.source);
}

export function verifyOutput(options: VerifyOptions): Plugin[] {
    // Module ids are unique per build, so one map covering all environments
    // is enough; generateBundle filters it down to the current bundle.
    const inlineStyles = new Map<string, string>();

    const inlineHtml: Plugin = {
        name: `${VERIFY_VARS_PLUGIN_NAME}:inline-html`,
        apply: "build",
        transform(code, id) {
            const queryStart = id.indexOf("?");
            if (queryStart === -1) {
                return;
            }
            const params = new URLSearchParams(id.slice(queryStart + 1));
            if (
                !params.has("html-proxy") ||
                !params.has("inline-css") ||
                params.has("style-attr")
            ) {
                return;
            }
            // Vite has compiled the CSS, but has not yet put it back in HTML.
            inlineStyles.set(id, code);
        },
    };

    const output: Plugin = {
        name: `${VERIFY_VARS_PLUGIN_NAME}:output`,
        apply: "build",
        enforce: "post",
        configResolved(config) {
            const output = config.build.rolldownOptions.output;
            if (Array.isArray(output) && output.length > 1) {
                throw new Error(
                    "verifyVarsVite does not support builds with multiple output configurations.",
                );
            }
        },
        generateBundle: {
            order: "post",
            async handler(_outputOptions, bundle) {
                const sources: Array<[string, string]> = [];
                for (const asset of Object.values(bundle)) {
                    if (asset.type !== "asset") {
                        continue;
                    }
                    if (asset.fileName.endsWith(".css")) {
                        sources.push([asset.fileName, readSource(asset)]);
                    }
                }
                const moduleIds = new Set(this.getModuleIds());
                for (const [id, code] of inlineStyles) {
                    if (moduleIds.has(id)) {
                        sources.push([id.slice(0, id.indexOf("?")), code]);
                    } else {
                        inlineStyles.delete(id);
                    }
                }

                try {
                    await verifyStyles(postcss([verifyVars(options)]), sources);
                } catch (error) {
                    if (
                        !(error instanceof CssSyntaxError) ||
                        error.plugin !== VERIFY_VARS_PLUGIN_NAME
                    ) {
                        throw error;
                    }
                    this.error({ message: error.message, stack: "" });
                }
            },
        },
    };

    return [inlineHtml, output];
}
