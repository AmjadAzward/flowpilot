const { Readable } = require("node:stream");
const { pipeline } = require("node:stream/promises");

const HOP_BY_HOP_HEADERS = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

async function handler(req, res) {
  const configuredOrigin = process.env.FLOWPILOT_API_ORIGIN;
  if (!configuredOrigin) {
    res.statusCode = 503;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ detail: "The FlowPilot API origin is not configured." }));
    return;
  }

  let origin;
  try {
    origin = new URL(configuredOrigin);
    if (
      !["http:", "https:"].includes(origin.protocol) ||
      origin.username ||
      origin.password ||
      origin.pathname !== "/" ||
      origin.search ||
      origin.hash
    ) {
      throw new Error("Invalid API origin");
    }
  } catch {
    res.statusCode = 500;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ detail: "The FlowPilot API origin is invalid." }));
    return;
  }

  const requestUrl = new URL(req.url || "/", "http://vercel.local");
  const path = requestUrl.searchParams.get("__fp_path");
  if (
    path === null ||
    path.startsWith("/") ||
    path.includes("\\") ||
    path.split("/").some(segment => segment === "." || segment === "..")
  ) {
    res.statusCode = 400;
    res.end("Invalid API path.");
    return;
  }

  const encodedPath = path.split("/").map(encodeURIComponent).join("/");
  const target = new URL(`/api/${encodedPath}`, origin);
  for (const [name, value] of requestUrl.searchParams) {
    if (name !== "__fp_path") target.searchParams.append(name, value);
  }

  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    const lowerName = name.toLowerCase();
    if (lowerName === "host" || HOP_BY_HOP_HEADERS.has(lowerName)) continue;
    headers.set(name, Array.isArray(value) ? value.join(", ") : value);
  }
  headers.set("accept-encoding", "identity");
  headers.set("x-forwarded-proto", "https");

  try {
    const method = req.method || "GET";
    const hasBody = method !== "GET" && method !== "HEAD";
    const upstream = await fetch(target, {
      method,
      headers,
      ...(hasBody ? { body: req, duplex: "half" } : {}),
    });

    res.statusCode = upstream.status;
    for (const [name, value] of upstream.headers) {
      if (name !== "set-cookie" && !HOP_BY_HOP_HEADERS.has(name.toLowerCase())) {
        res.setHeader(name, value);
      }
    }
    const cookies = upstream.headers.getSetCookie();
    if (cookies.length) res.setHeader("set-cookie", cookies);

    if (!upstream.body) {
      res.end();
      return;
    }
    await pipeline(Readable.fromWeb(upstream.body), res);
  } catch (error) {
    console.error("FlowPilot API proxy request failed:", error.message);
    if (!res.headersSent) {
      res.statusCode = 502;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ detail: "The FlowPilot API could not be reached." }));
    } else {
      res.destroy(error);
    }
  }
}

handler.config = { api: { bodyParser: false } };
module.exports = handler;
