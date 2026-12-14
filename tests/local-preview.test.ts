import { test } from "node:test";
import assert from "node:assert/strict";
import { startLocalLimiter } from "../scripts/local-rate-limit.mjs";
import { rateLimit } from "../lib/rate-limit";

test("compiled local preview has authenticated, bounded counters and enforces the production request limit", async () => {
  const limiter = await startLocalLimiter();
  const old = {
    url: process.env.UPSTASH_REDIS_REST_URL,
    token: process.env.UPSTASH_REDIS_REST_TOKEN,
  };
  try {
    assert.match(limiter.url, /^http:\/\/127\.0\.0\.1:/);
    const send = (body: unknown, token: string) =>
      fetch(limiter.url + "/pipeline", {
        method: "POST",
        headers: { Authorization: "Bearer " + token },
        body: JSON.stringify(body),
      });
    assert.equal((await send([], "wrong")).status, 401);
    assert.equal(
      (
        await send(
          [
            ["DELETE", "civic:test"],
            ["EXPIRE", "civic:test", 120],
          ],
          limiter.token,
        )
      ).status,
      400,
    );
    process.env.UPSTASH_REDIS_REST_URL = limiter.url;
    process.env.UPSTASH_REDIS_REST_TOKEN = limiter.token;
    for (let i = 0; i < 12; i++)
      assert.equal(await rateLimit("test", true), true);
    assert.equal(await rateLimit("test", true), false);
  } finally {
    if (old.url === undefined) delete process.env.UPSTASH_REDIS_REST_URL;
    else process.env.UPSTASH_REDIS_REST_URL = old.url;
    if (old.token === undefined) delete process.env.UPSTASH_REDIS_REST_TOKEN;
    else process.env.UPSTASH_REDIS_REST_TOKEN = old.token;
    await limiter.close();
  }
});
