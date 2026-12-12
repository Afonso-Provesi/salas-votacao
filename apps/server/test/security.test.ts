import { describe, expect, it } from "vitest";
import { hashPassword, verifyPassword } from "../src/security/password.js";
import { KeyedRateLimiter, perMinute, perSecond, SocketRateLimiter, TokenBucket } from "../src/security/rateLimit.js";

describe("password", () => {
  it("hash com salt aleatório e verificação", async () => {
    const h1 = await hashPassword("segredo");
    const h2 = await hashPassword("segredo");
    expect(h1).not.toBe(h2);
    expect(h1).not.toContain("segredo");
    expect(await verifyPassword("segredo", h1)).toBe(true);
    expect(await verifyPassword("Segredo", h1)).toBe(false);
    expect(await verifyPassword("", h1)).toBe(false);
    expect(await verifyPassword("segredo", "lixo")).toBe(false);
  });
});

describe("rate limit", () => {
  it("token bucket com reposição", () => {
    const b = new TokenBucket(2, 1 / 1000, 0);
    expect(b.take(0)).toBe(true);
    expect(b.take(0)).toBe(true);
    expect(b.take(0)).toBe(false);
    expect(b.take(999)).toBe(false);
    expect(b.take(1000)).toBe(true);
  });

  it("limite por chave (5/min) e prune", () => {
    let t = 0;
    const l = new KeyedRateLimiter(perMinute(5), () => t);
    for (let i = 0; i < 5; i++) expect(l.take("1.1.1.1")).toBe(true);
    expect(l.take("1.1.1.1")).toBe(false);
    expect(l.take("2.2.2.2")).toBe(true);
    expect(l.peek("1.1.1.1")).toBe(false);
    t += 12_000;
    expect(l.take("1.1.1.1")).toBe(true);
    t += 120_000;
    l.prune();
    expect(l.keys).toBe(0);
  });

  it("socket: 15/s com burst 30, abuso contínuo vira 'abuse'", () => {
    let t = 0;
    const s = new SocketRateLimiter(() => t, perSecond(15, 30), 20, 10_000);
    for (let i = 0; i < 30; i++) expect(s.check()).toBe("ok");
    expect(s.check()).toBe("limited");
    t += 1000;
    for (let i = 0; i < 15; i++) expect(s.check()).toBe("ok");
    expect(s.check()).toBe("limited");
    let verdict = "limited";
    for (let i = 0; i < 30 && verdict !== "abuse"; i++) verdict = s.check();
    expect(verdict).toBe("abuse");
  });
});
