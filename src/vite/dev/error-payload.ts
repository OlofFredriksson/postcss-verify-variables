import type { ErrorPayload } from "vite";
import { CssSyntaxError } from "postcss";
import { VERIFY_VARS_PLUGIN_NAME } from "../../verify-vars.ts";
import { isStyleFile } from "./style-source.ts";

const PREPROCESSED_FILE = /\.(?:sass|scss|less|styl|stylus)$/i;
export const DEVELOPMENT_PLUGIN_NAME = `${VERIFY_VARS_PLUGIN_NAME}:development`;

export function toError(error: unknown): Error {
    return error instanceof Error ? error : new Error(String(error));
}

/**
 * Create the payload Vite sends to the browser to show the error overlay.
 */
export function createErrorPayload(error: Error): ErrorPayload {
    const syntaxError = error instanceof CssSyntaxError ? error : undefined;
    const file = syntaxError?.file;
    const location: ErrorPayload["err"]["loc"] =
        file !== undefined && syntaxError?.line !== undefined
            ? {
                  file,
                  line: syntaxError.line,
                  column: syntaxError.column ?? 1,
              }
            : undefined;

    // A position in compiled CSS, or in a style block embedded in another file,
    // does not match a line and column in the file itself.
    const processed =
        file !== undefined &&
        (!isStyleFile(file) || PREPROCESSED_FILE.test(file));

    let message = error.message;
    if (syntaxError && location) {
        const position = `${location.line}:${location.column}`;
        const source = processed
            ? `${location.file} (processed CSS:${position})`
            : `${location.file}:${position}`;
        message = `${source}: ${syntaxError.reason}`;
    }

    return {
        type: "error",
        err: {
            message,
            stack: "",
            plugin: DEVELOPMENT_PLUGIN_NAME,
            id: location?.file,
            loc: processed ? undefined : location,
        },
    };
}
