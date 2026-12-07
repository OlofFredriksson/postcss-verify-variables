import { normalizePath } from "vite";
import { isInlineHtmlStyleQuery } from "../style-id.ts";

const STYLE_FILE = /\.(?:css|pcss|postcss|sass|scss|less|styl|stylus)$/i;
const NON_CSS_QUERY = /[?&](?:worker|sharedworker|raw|url)\b/;

/**
 * Where the CSS of a module comes from.
 */
export interface StyleSource {
    /**
     * The Vite module id of the stylesheet.
     */
    id: string;

    /**
     * Identifies one stylesheet. A file with several embedded style blocks has
     * one key per block.
     */
    key: string;

    /**
     * The file containing the stylesheet.
     */
    file: string;
}

/**
 * Whether the file is a stylesheet rather than a file embedding styles, such
 * as a Vue SFC or an HTML page.
 */
export function isStyleFile(file: string): boolean {
    return STYLE_FILE.test(file);
}

function getEmbeddedKind(query: string): "vue" | "html-proxy" | undefined {
    const params = new URLSearchParams(query);
    if (params.get("type") === "style" && params.has("vue")) {
        return "vue";
    }
    return isInlineHtmlStyleQuery(query) ? "html-proxy" : undefined;
}

/**
 * Get the source of the CSS in a Vite module, or `undefined` when the module
 * is not CSS that ends up in a stylesheet.
 *
 * Besides stylesheet files this covers Vue SFC style blocks and inline HTML
 * styles, which Vite serves as `file.vue?vue&type=style&index=0&lang.css` and
 * `file.html?html-proxy&index=0.css`.
 */
export function getStyleSource(id: string): StyleSource | undefined {
    if (NON_CSS_QUERY.test(id)) {
        return undefined;
    }

    const queryStart = id.indexOf("?");
    const file = normalizePath(
        queryStart === -1 ? id : id.slice(0, queryStart),
    );
    if (isStyleFile(file)) {
        return { id, key: file, file };
    }
    if (queryStart === -1 || !isStyleFile(id)) {
        return undefined;
    }

    const query = id.slice(queryStart + 1);
    const kind = getEmbeddedKind(query);
    const index = /(?:^|&)index=(\d+)/.exec(query)?.[1];
    if (kind === undefined || index === undefined) {
        return undefined;
    }
    return { id, key: `${file}?${kind}&index=${index}`, file };
}
