import type { ErrorPayload, ViteDevServer } from "vite";
import postcss, { type Processor } from "postcss";
import verifyVars, { type VerifyOptions } from "../../verify-vars.ts";
import { verifyStyles } from "../verify-styles.ts";
import { createErrorPayload, toError } from "./error-payload.ts";
import type { StyleSource } from "./style-source.ts";

const VERIFICATION_DELAY_MS = 75;

/**
 * Keeps the CSS of all stylesheets loaded by the dev server and verifies them
 * together whenever one changes. Errors are logged and shown in the browser
 * overlay, never thrown, so that development transforms keep working.
 */
export class StyleVerifier {
    readonly #server: ViteDevServer;
    readonly #processor: Processor;
    readonly #styles = new Map<string, { file: string; code: string }>();
    #timer: ReturnType<typeof setTimeout> | undefined;
    #activeError: ErrorPayload | undefined;

    public constructor(server: ViteDevServer, processor: Processor) {
        this.#server = server;
        this.#processor = processor;

        // Clients connecting after the error was reported must still see it.
        server.ws.on("vite:client:connect", (_data, client) => {
            if (this.#activeError) {
                client.send(this.#activeError);
            }
        });
    }

    public update(source: StyleSource, code: string): void {
        if (this.#styles.get(source.key)?.code === code) {
            return;
        }
        this.#styles.set(source.key, { file: source.file, code });
        this.#schedule();
    }

    /**
     * Forget the stylesheets of all files matching the predicate.
     */
    public removeFiles(matches: (file: string) => boolean): void {
        let removed = false;
        for (const [key, { file }] of this.#styles) {
            if (!matches(file)) {
                continue;
            }
            this.#styles.delete(key);
            removed = true;
        }
        if (removed) {
            this.#schedule();
        }
    }

    public dispose(): void {
        clearTimeout(this.#timer);
    }

    #schedule(): void {
        clearTimeout(this.#timer);
        this.#timer = setTimeout(() => {
            void this.#verify();
        }, VERIFICATION_DELAY_MS);
    }

    async #verify(): Promise<void> {
        this.#timer = undefined;
        if (this.#styles.size === 0) {
            this.#clearError();
            return;
        }

        try {
            const sources = Array.from(
                this.#styles.values(),
                ({ file, code }): [string, string] => [file, code],
            );
            await verifyStyles(this.#processor, sources);
            this.#clearError();
        } catch (error) {
            this.#reportError(createErrorPayload(toError(error)));
        }
    }

    #reportError(payload: ErrorPayload): void {
        if (payload.err.message === this.#activeError?.err.message) {
            return;
        }

        this.#server.config.logger.warn(payload.err.message);
        this.#activeError = payload;
        if (this.#server.ws.clients.size > 0) {
            this.#server.ws.send(payload);
        }
    }

    // The error overlay is only cleared by Vite on an HMR update or reload, so
    // tell connected clients to reload once a reported error has been fixed.
    #clearError(): void {
        if (!this.#activeError) {
            return;
        }
        this.#activeError = undefined;
        if (this.#server.ws.clients.size > 0) {
            this.#server.ws.send({ type: "full-reload" });
        }
    }
}

/**
 * Create a verifier for the dev server, or `undefined` (after logging a
 * warning) when the options cannot be used, such as an invalid `global`.
 */
export function createStyleVerifier(
    server: ViteDevServer,
    options: VerifyOptions,
): StyleVerifier | undefined {
    try {
        return new StyleVerifier(server, postcss([verifyVars(options)]));
    } catch (error) {
        server.config.logger.warn(toError(error).message);
        return undefined;
    }
}
