import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";
import pluginVue from "eslint-plugin-vue";
import { defineConfig, globalIgnores } from "eslint/config";

export default defineConfig([
    globalIgnores(["node_modules/", "dist/", ".wrangler/", "public/", "scripts/", ".claude/", "worker-configuration.d.ts"]),
    { linterOptions: { reportUnusedDisableDirectives: "error" } },
    { files: ["**/*.{js,mjs,ts,vue}"], plugins: { js }, extends: ["js/recommended"] },
    { files: ["**/*.{js,mjs,ts,vue}"], languageOptions: { globals: { ...globals.browser, ...globals.node } } },
    tseslint.configs.recommendedTypeChecked,
    { languageOptions: { parserOptions: { tsconfigRootDir: import.meta.dirname } } },
    pluginVue.configs["flat/strongly-recommended"],
    {
        files: ["**/*.{ts,vue}"],
        languageOptions: { parserOptions: { projectService: true, extraFileExtensions: [".vue"] } },
    },
    { files: ["**/*.vue"], languageOptions: { parserOptions: { parser: tseslint.parser } } },
    { files: ["**/*.{js,mjs}"], extends: [tseslint.configs.disableTypeChecked] },
    { files: ["**/*.{ts,vue}"], rules: {
        "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
        "@typescript-eslint/no-floating-promises": ["error", { ignoreVoid: true }],
        "@typescript-eslint/consistent-type-imports": ["error", { fixStyle: "inline-type-imports" }],
    } },
    { files: ["**/*.vue"], rules: {
        "vue/max-attributes-per-line": ["error", { singleline: { max: 3 }, multiline: { max: 1 } }],
    } },
]);
