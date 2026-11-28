import { describe, expect, it } from "vitest";

import {
  backendHostPermission,
  DEFAULT_BACKEND_URL,
  resolveBackendUrl,
} from "./backend-url";

describe("resolveBackendUrl", () => {
  it("falls back to the local default", () => {
    expect(resolveBackendUrl(undefined)).toBe(DEFAULT_BACKEND_URL);
    expect(resolveBackendUrl("  ")).toBe(DEFAULT_BACKEND_URL);
  });

  it("accepts https on any host and strips trailing slashes", () => {
    expect(resolveBackendUrl("https://quiz.example.org/api/")).toBe(
      "https://quiz.example.org/api",
    );
  });

  it.each([
    "http://localhost:8000",
    "http://127.0.0.1:8000",
    "http://[::1]:8000",
    "http://api.localhost:8000",
    "http://LOCALHOST:8000",
  ])("accepts plain http for the local backend %s", (value) => {
    expect(() => resolveBackendUrl(value)).not.toThrow();
  });

  it.each([
    "http://quiz.example.org",
    "http://192.168.1.10:8000",
    "http://localhost.example.org",
    "http://127.0.0.2:8000",
  ])("rejects plain http for the remote backend %s", (value) => {
    expect(() => resolveBackendUrl(value)).toThrow(
      "WXT_BACKEND_URL must use https except for a local backend",
    );
  });

  it("rejects other schemes, credentials, queries and fragments", () => {
    expect(() => resolveBackendUrl("ftp://quiz.example.org")).toThrow(
      "must use http or https",
    );
    expect(() => resolveBackendUrl("https://user:pw@quiz.example.org")).toThrow(
      "must not contain credentials",
    );
    expect(() => resolveBackendUrl("https://quiz.example.org/?a=1")).toThrow(
      "must not contain credentials",
    );
    expect(() => resolveBackendUrl("not a url")).toThrow("not a valid URL");
  });
});

describe("backendHostPermission", () => {
  it("drops the port", () => {
    expect(backendHostPermission("http://localhost:8000")).toBe(
      "http://localhost/*",
    );
  });
});
