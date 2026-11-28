import type { CreateClientConfig } from "@/lib/api-client/client.gen";

export const createClientConfig: CreateClientConfig = (config) => ({
  ...config,
  baseUrl: process.env.BACKEND_URL ?? "http://localhost:8000",
});
