export function isInlineHtmlStyleQuery(query: string): boolean {
    const params = new URLSearchParams(query);
    const index = params.get("index");
    return (
        params.has("html-proxy") && index !== null && /^\d+\.css$/.test(index)
    );
}
