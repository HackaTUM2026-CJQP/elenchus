import js from "@eslint/js";
import reactHooks from "eslint-plugin-react-hooks";
import { defineConfig, globalIgnores } from "eslint/config";
import tseslint from "typescript-eslint";

const eslintConfig = defineConfig([
  // Build output, the types WXT generates and the Hey API client
  // (npm run build:api-client).
  globalIgnores([".output/**", ".wxt/**", "lib/api-client/**"]),
  js.configs.recommended,
  // Lints .ts/.tsx and turns off no-undef there, which would otherwise flag
  // WXT's auto-imports (defineContentScript, browser, ...).
  tseslint.configs.recommended,
  reactHooks.configs.flat.recommended,
  {
    linterOptions: {
      reportUnusedDisableDirectives: "off",
    },
  },
]);

export default eslintConfig;
