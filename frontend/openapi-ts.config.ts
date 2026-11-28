import { defineConfig } from "@hey-api/openapi-ts";

export default defineConfig({
  // Defaults to the running backend; set OPENAPI_INPUT to a URL or a schema
  // file (e.g. a dump of app.openapi()) to generate without a server.
  input: process.env.OPENAPI_INPUT ?? "http://localhost:8000/openapi.json",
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
