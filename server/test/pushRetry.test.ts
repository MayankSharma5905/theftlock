import { describe, expect, it } from "vitest";
import { isTransientPushError, withOneRetry } from "../src/services/push.js";

const noSleep = async () => {};
const fbError = (code: string) => Object.assign(new Error(code), { code });

function flaky(failures: Error[]) {
  let calls = 0;
  const fn = async () => {
    calls++;
    const err = failures.shift();
    if (err) throw err;
    return "ok";
  };
  return { fn, calls: () => calls };
}

describe("push retry", () => {
  it("classifies errors", () => {
    expect(isTransientPushError(fbError("app/network-timeout"))).toBe(true);
    expect(isTransientPushError(fbError("messaging/server-unavailable"))).toBe(true);
    expect(isTransientPushError(new Error("socket hang up"))).toBe(true);
    expect(isTransientPushError(fbError("messaging/registration-token-not-registered"))).toBe(false);
    expect(isTransientPushError(fbError("messaging/invalid-argument"))).toBe(false);
  });

  it("succeeds without retrying", async () => {
    const f = flaky([]);
    await expect(withOneRetry(f.fn, { sleep: noSleep })).resolves.toBe("ok");
    expect(f.calls()).toBe(1);
  });

  it("retries a transient failure once", async () => {
    const f = flaky([fbError("app/network-error")]);
    await expect(withOneRetry(f.fn, { sleep: noSleep })).resolves.toBe("ok");
    expect(f.calls()).toBe(2);
  });

  it("gives up after the second failure", async () => {
    const f = flaky([fbError("app/network-error"), fbError("app/network-error")]);
    await expect(withOneRetry(f.fn, { sleep: noSleep })).rejects.toThrow("app/network-error");
    expect(f.calls()).toBe(2);
  });

  it("does not retry a dead token", async () => {
    const f = flaky([fbError("messaging/registration-token-not-registered")]);
    await expect(withOneRetry(f.fn, { sleep: noSleep })).rejects.toThrow();
    expect(f.calls()).toBe(1);
  });

  it("does not retry when the first attempt was already slow", async () => {
    let t = 0;
    const f = flaky([fbError("app/network-timeout")]);
    const slow = async () => {
      t += 30_000;
      return f.fn();
    };
    await expect(withOneRetry(slow, { sleep: noSleep, now: () => t })).rejects.toThrow();
    expect(f.calls()).toBe(1);
  });
});
