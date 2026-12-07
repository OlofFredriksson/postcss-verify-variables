import type { Plugin } from "vite";
import type { VerifyOptions } from "./verify-vars.ts";
import { verifyDevelopment } from "./vite/dev.ts";
import { verifyOutput } from "./vite/output.ts";

export type { VerifyOptions } from "./verify-vars.ts";

/**
 * Verify generated Vite CSS assets and inline HTML styles together.
 */
export function verifyVarsVite(options: VerifyOptions = {}): Plugin[] {
    return [...verifyOutput(options), verifyDevelopment(options)];
}
