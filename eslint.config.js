import js from "@eslint/js";
import tseslint from "typescript-eslint";

// D-762 (threat A4): external text reaches a page only as React text; every raw-HTML sink is an error, pages included
// (scripts/html-sinks-lint.test.ts fails if this goes).
const RAW_HTML = "raw HTML from external text is an XSS sink (threat A4, D-762); render it as React text";
const HTML_SINKS = [
  { selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']", message: RAW_HTML },
  { selector: "AssignmentExpression[left.property.name=/^(innerHTML|outerHTML)$/]", message: RAW_HTML },
  { selector: "CallExpression[callee.property.name=/^(insertAdjacentHTML|createContextualFragment)$/]", message: RAW_HTML },
  { selector: "CallExpression[callee.object.name='document'][callee.property.name=/^write(ln)?$/]", message: RAW_HTML },
];

export default tseslint.config(
  { ignores: ["**/dist/**", "**/coverage/**", "**/node_modules/**", "fixtures/**", ".mandat/**", "docs/spec/**", ".next/**", "**/.next/**", "apps/site/out/**", ".claude/**", "docs/competition/**", "docs/presentation/**"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      globals: { process: "readonly", self: "readonly", navigator: "readonly", window: "readonly", Notification: "readonly", atob: "readonly", console: "readonly", Buffer: "readonly", URL: "readonly", setTimeout: "readonly", clearTimeout: "readonly", setInterval: "readonly", clearInterval: "readonly", fetch: "readonly", AbortSignal: "readonly", Response: "readonly", Headers: "readonly", Request: "readonly", document: "readonly", localStorage: "readonly" },
    },
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/consistent-type-imports": "error",
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      "no-restricted-syntax": ["error", { selector: "ExportDefaultDeclaration", message: "Named exports only (AGENTS.md)." }, ...HTML_SINKS],
    },
  },
  {
    // Next.js App Router (page/layout/global-not-found) and Playwright globalSetup require default exports (D-285, D-377)
    files: ["apps/web/src/app/**/page.tsx", "apps/web/src/app/**/layout.tsx", "apps/web/src/app/manifest.ts", "apps/web/e2e/global-setup.ts", "apps/site/src/app/**/page.tsx", "apps/site/src/app/**/layout.tsx", "apps/site/src/app/global-not-found.tsx"],
    rules: { "no-restricted-syntax": ["error", ...HTML_SINKS] },
  },
  {
    files: ["**/*.config.ts", "**/*.config.js", "**/*.config.mjs", "eslint.config.js"],
    rules: { "no-restricted-syntax": "off" },
  },
);
