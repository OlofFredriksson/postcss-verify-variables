import type { ErrorPayload, ViteDevServer } from "vite";
import postcss, { type Processor } from "postcss";
import verifyVars, { type VerifyOptions } from "../../verify-vars.ts";
import { verifyStyles } from "../verify-styles.ts";
import { createErrorPayload, toError } from "./error-payload.ts";
import type { StyleSource } from "./style-source.ts";

const VERIFICATION_DELAY_MS = 75;

interface LoadedStyle {
    id: string;
    file: string;
    code: string;

    /**
     * Whether another module has imported the stylesheet. A stylesheet that
     * was imported and later has no importers is no longer part of the app,
     * while one loaded directly, such as with a `<link>`, never has any.
     */
    imported: boolean;
}

/**
 * Keeps the CSS of all stylesheets loaded by the dev server and verifies them
 * together whenever one changes. Errors are logged and shown in the browser
 * overlay, never thrown, so that development transforms keep working.
 */
export class StyleVerifier {
    readonly #server: ViteDevServer;
    readonly #processor: Processor;
    readonly #styles = new Map<string, LoadedStyle>();
    #timer: ReturnType<typeof setTimeout> | undefined;
    #changed = false;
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
        const previous = this.#styles.get(source.key);
        this.#styles.set(source.key, {
            id: source.id,
            file: source.file,
            code,
            imported: previous?.imported || this.#isImported(source.id),
        });
        if (previous?.code === code) {
            return;
        }

        this.#changed = true;
        this.#schedule();
    }

    /**
     * Forget the stylesheets of all files matching the predicate.
     */
    public removeFiles(matches: (file: string) => boolean): void {
        for (const [key, { file }] of this.#styles) {
            if (!matches(file)) {
                continue;
            }

            this.#styles.delete(key);
            this.#changed = true;
        }
        if (this.#changed) {
            this.#schedule();
        }
    }

    /**
     * Called when any other module is transformed. Vite does not report modules
     * that stop being imported, such as after removing an import or a style
     * block, so look for them once the module graph has settled.
     */
    public checkImports(): void {
        if (this.#styles.values().some(({ imported }) => imported)) {
            this.#schedule();
        }
    }

    public dispose(): void {
        clearTimeout(this.#timer);
    }

    #isImported(id: string): boolean {
        const module =
            this.#server.environments.client.moduleGraph.getModuleById(id);
        return module !== undefined && module.importers.size > 0;
    }

    // Only stylesheets that were imported can lose their importers, and a
    // module unknown to the graph is kept.
    #isNoLongerImported({ id, imported }: LoadedStyle): boolean {
        const module =
            this.#server.environments.client.moduleGraph.getModuleById(id);
        return imported && module?.importers.size === 0;
    }

    #removeUnimported(): void {
        for (const [key, style] of this.#styles) {
            if (!this.#isNoLongerImported(style)) {
                continue;
            }

            this.#styles.delete(key);
            this.#changed = true;
        }
    }

    #schedule(): void {
        clearTimeout(this.#timer);
        this.#timer = setTimeout(() => {
            void this.#verify();
        }, VERIFICATION_DELAY_MS);
    }

    async #verify(): Promise<void> {
        this.#timer = undefined;
        this.#removeUnimported();
        if (!this.#changed) {
            return;
        }
        this.#changed = false;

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
