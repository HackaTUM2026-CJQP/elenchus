const config: import("prettier").Config &
  import("prettier-plugin-tailwindcss").PluginOptions &
  import("@ianvs/prettier-plugin-sort-imports").PluginConfig = {
  plugins: [
    "@ianvs/prettier-plugin-sort-imports",
    "prettier-plugin-tailwindcss",
  ],
  importOrder: [
    "^react$",
    "^next(/.*)?$",
    "",
    "<BUILTIN_MODULES>",
    "",
    "<THIRD_PARTY_MODULES>",
    "",
    "^@/components/(.*)$",
    "",
    "^@/lib/?(.*)$",
    "",
    "^[.]",
  ],
  endOfLine: "lf",
  semi: true,
  singleQuote: false,
  tabWidth: 2,
  printWidth: 80,
  tailwindStylesheet: "assets/globals.css",
  tailwindFunctions: ["cn", "cva"],
};

module.exports = config;
