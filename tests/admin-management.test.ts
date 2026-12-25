import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import type { FastifyInstance } from "fastify";

describe("admin management authorization", () => {
  let app: FastifyInstance;
  beforeAll(async () => { app = await buildApp(); await app.ready(); });
  afterAll(async () => { await app.close(); });
  it.each([
    ["GET", "/admin/registrations/00000000-0000-4000-8000-000000000001"],
    ["POST", "/admin/registrations"],
    ["POST", "/admin/vehicles"],
    ["GET", "/admin/driver-kyc/00000000-0000-4000-8000-000000000001"],
    ["POST", "/admin/driver-kyc/00000000-0000-4000-8000-000000000001"],
    ["GET", "/admin/locations/cities"],
    ["GET", "/admin/locations/franchises"],
    ["GET", "/admin/categories"],
    ["GET", "/admin/directory/all"],
  ] as const)("rejects unauthenticated %s %s", async (method, url) => {
    const res = await app.inject({ method, url });
    expect([401, 503]).toContain(res.statusCode);
    expect(res.headers["cache-control"]).toBe("no-store");
  });
});
