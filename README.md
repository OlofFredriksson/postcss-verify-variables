# postcss-verify-variables

A PostCSS plugin that detects missing or misspelled CSS custom property references during a build.

## Installation

Install the plugin and PostCSS in your project:

```sh
npm install --save-dev postcss-verify-variables postcss
```

## Usage

Add the plugin to a PostCSS pipeline:

```js
import postcss from "postcss";
import { verifyVars } from "postcss-verify-variables";

const css = `
    :root {
        --brand-color: #005ea8;
    }

    .button {
        color: var(--brand-color);
    }
`;

const result = await postcss([verifyVars()]).process(css, {
    from: "src/styles.css",
});

console.log(result.css);
```

An undefined reference causes PostCSS processing to fail with an error identifying the variable and declaration. For example, `color: var(--missing)` fails unless `--missing` is declared or ignored.

### Vite

Vite runs PostCSS on CSS modules separately, so the PostCSS plugin may report variables declared in another module as missing. Use the Vite plugin to check the combined CSS output instead. For Vite, add it to your configuration:

```js
import { defineConfig } from "vite";
import { verifyVarsVite } from "postcss-verify-variables/vite";

export default defineConfig({
    plugins: [verifyVarsVite()],
});
```

## What is checked

The plugin checks `var(--name)` references in declaration values against custom properties declared or registered with `@property` anywhere in the processed PostCSS root or in the [`global`](#global-compiled-css) option. Variables listed in [`ignore`](#ignoring-variables) are also allowed.

This is a presence check, not a cascade or scope analysis. A declaration or registration counts regardless of its selector or position, even if it would not apply to the element using the variable.

References in fallbacks are checked too. For example, `var(--primary, var(--fallback))` requires both variables to be declared or ignored, even if `--primary` is declared.

References are detected by parsing declaration values with [postcss-value-parser](https://github.com/TrySound/postcss-value-parser). Whitespace, comments, escaped and non-ASCII names are handled. Text inside quoted strings and unquoted `url()` contents is not checked. Names are compared exactly, including case and escape sequences as written, so `--\31 23` only matches a declaration written the same way.

To check variables across files, place this plugin after plugins that import or combine CSS into the same PostCSS root.

## Ignoring variables

Use `ignore` for variables supplied at runtime or by CSS outside the processed root. Provide exact names, including the `--` prefix:

```diff
verifyVars({
+   ignore: ["--runtime-color", "--host-theme"],
})
```

`ignore` also accepts regular expressions in the list. For example, to allow any variable whose name starts with `--fkds-`:

```js
verifyVars({
    ignore: [/^--fkds-/],
});
```

Regular expressions are tested against the full variable name, including the `--` prefix. `ignore` is optional and defaults to an empty list.

## Global compiled CSS

Use `global` to provide compiled CSS whose variables will be available in the final build:

```diff
verifyVars({
+   global: ":root { --runtime-color: black; --host-theme: white; }",
}),
```

`global` is optional and defaults to an empty string. It must contain valid CSS. Its custom property declarations and `@property` registrations count as defined, but text in comments or strings does not. References inside `global` itself are not checked.

## Custom error banner

Use `errorBanner` to display custom text above an undefined-variable error:

```js
verifyVars({
    errorBanner: "Check the project's shared CSS variables.",
});
```

`errorBanner` is an optional string. If omitted or empty, the error is unchanged.
