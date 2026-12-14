import http from "node:http";
import { randomBytes } from "node:crypto";

/** A loopback-only, Upstash-compatible counter for the compiled local preview.
 * It is never deployed with Next.js. Every preview run gets a private token.
 */
export async function startLocalLimiter() {
  const token = randomBytes(32).toString("hex");
  const buckets = new Map();
  const server = http.createServer(async (req, res) => {
    const send = (status, body) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (req.headers.authorization !== "Bearer " + token)
      return send(401, { error: "Unauthorized" });
    if (req.method !== "POST" || req.url !== "/pipeline")
      return send(404, { error: "Not found" });
    try {
      let body = "";
      for await (const chunk of req) {
        body += chunk.toString();
        if (Buffer.byteLength(body) > 8192)
          return send(413, { error: "Too large" });
      }
      const commands = JSON.parse(body);
      if (!Array.isArray(commands) || commands.length !== 2) throw new Error();
      const [increment, expire] = commands;
      const key = increment?.[1];
      if (
        increment?.[0] !== "INCR" ||
        increment.length !== 2 ||
        expire?.[0] !== "EXPIRE" ||
        expire.length !== 3 ||
        typeof key !== "string" ||
        !/^civic:[\w.:_-]{1,160}$/.test(key) ||
        expire[1] !== key ||
        expire[2] !== 120
      )
        throw new Error();
      const now = Date.now();
      for (const [k, value] of buckets)
        if (value.expires <= now) buckets.delete(k);
      if (!buckets.has(key) && buckets.size >= 1000)
        return send(429, { error: "Too many counters" });
      const entry = buckets.get(key) || { count: 0, expires: now + 120000 };
      entry.count++;
      entry.expires = now + 120000;
      buckets.set(key, entry);
      send(200, [{ result: entry.count }, { result: 1 }]);
    } catch {
      send(400, { error: "Invalid counter request" });
    }
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    token,
    close: () =>
      new Promise((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      ),
  };
}
