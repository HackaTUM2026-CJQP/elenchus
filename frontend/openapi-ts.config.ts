import { defineConfig } from "@hey-api/openapi-ts";

export default defineConfig({
  input: process.env.OPENAPI_INPUT ?? "./openapi.json",
  output: {
    header: (ctx) => [
      "/* eslint-disable @typescript-eslint/no-explicit-any */",
      ...ctx.defaultValue,
    ],
    path: "lib/api-client",
    postProcess: ["prettier"],
  },
  plugins: [
    "@hey-api/typescript",
    {
      name: "@hey-api/client-fetch",
      runtimeConfigPath: "@/hey-api",
    },
    {
      name: "@hey-api/sdk",
      paramsStructure: "flat",
      operations: {
        containerName: "ApiClient",
        strategy: "single",
      },
    },
  ],
});
