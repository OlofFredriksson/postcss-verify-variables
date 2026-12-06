import type { Plugin } from "vite";
import { normalizePath } from "vite";
import type { VerifyOptions } from "../verify-vars.ts";
import { DEVELOPMENT_PLUGIN_NAME } from "./dev/error-payload.ts";
import { getStyleSource } from "./dev/style-source.ts";
import {
    type StyleVerifier,
    createStyleVerifier,
} from "./dev/style-verifier.ts";

export function verifyDevelopment(options: VerifyOptions): Plugin {
    let verifier: StyleVerifier | undefined;

    return {
        name: DEVELOPMENT_PLUGIN_NAME,
        apply: "serve",
        configureServer(server) {
            const current = createStyleVerifier(server, options);
            if (!current) {
                return;
            }
            verifier = current;

            server.watcher.on("unlink", (file) => {
                const normalized = normalizePath(file);
                current.removeFiles((styleFile) => styleFile === normalized);
            });
            server.watcher.on("unlinkDir", (directory) => {
                const normalized = normalizePath(directory);
                current.removeFiles((styleFile) =>
                    styleFile.startsWith(`${normalized}/`),
                );
            });
            server.httpServer?.once("close", () => {
                current.dispose();
                verifier = undefined;
            });
        },
        transform(code, id) {
            const source = getStyleSource(id);
            if (source) {
                verifier?.update(source, code);
            } else {
                verifier?.checkImports();
            }
        },
    };
}
