import test from "node:test";
import assert from "node:assert/strict";
import { onRequestPost } from "./generate.js";

const requestOrigin = "https://viral-youtube-creator.pages.dev";
const video = Buffer.from("sample video").toString("base64");
const metadata = {
  hindi: {
    title: "वीडियो शीर्षक",
    alternativeTitles: ["एक और शीर्षक"],
    description: "वीडियो का विवरण",
    tags: ["हिंदी वीडियो", "वीडियो", "हिंदी", "ट्यूटोरियल", "जानकारी", "सीखें", "गाइड", "टिप्स", "कैसे करें", "नया वीडियो"],
    keywords: ["वीडियो विषय", "हिंदी गाइड", "सीखें", "टिप्स", "जानकारी"],
    hashtags: ["वीडियो", "हिंदी", "सीखें"]
  },
  english: {
    title: "Video title",
    alternativeTitles: ["Another title"],
    description: "Video description",
    tags: ["video topic", "video", "English guide", "tutorial", "learn", "how to", "tips", "explained", "creator", "new video"],
    keywords: ["video keyword", "English guide", "learn", "tutorial", "tips"],
    hashtags: ["video", "learn", "tutorial"]
  }
};

function makeRequest(body = { mimeType: "video/mp4", video }, origin = requestOrigin) {
  return new Request(`${requestOrigin}/api/generate`, {
    method: "POST",
    headers: { Origin: origin, "CF-Connecting-IP": "203.0.113.8", "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
}

function makeEnv(overrides = {}) {
  return {
    GEMINI_API_KEY: "server-only-test-key",
    RATE_LIMIT: { limit: async () => ({ success: true }) },
    ...overrides
  };
}

test("rejects cross-origin calls before invoking Gemini", async () => {
  const response = await onRequestPost({ request: makeRequest(undefined, "https://attacker.example"), env: makeEnv() });
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error.code, "INVALID_REQUEST");
});

test("requires server-side Gemini key and rate limiting", async () => {
  const missingKey = await onRequestPost({ request: makeRequest(), env: makeEnv({ GEMINI_API_KEY: "" }) });
  assert.equal(missingKey.status, 503);
  assert.equal((await missingKey.json()).error.code, "BACKEND_NOT_CONFIGURED");
  const missingLimiter = await onRequestPost({ request: makeRequest(), env: makeEnv({ RATE_LIMIT: undefined }) });
  assert.equal(missingLimiter.status, 503);
});

test("enforces the configured per-IP request limit", async () => {
  const response = await onRequestPost({
    request: makeRequest(),
    env: makeEnv({ RATE_LIMIT: { limit: async () => ({ success: false }) } })
  });
  assert.equal(response.status, 429);
  assert.equal((await response.json()).error.code, "RATE_LIMITED");
});

test("validates the video MIME type and per-video size", async () => {
  const badType = await onRequestPost({
    request: makeRequest({ mimeType: "text/plain", video }),
    env: makeEnv()
  });
  assert.equal(badType.status, 400);
  const tooLarge = await onRequestPost({
    request: makeRequest({ mimeType: "video/mp4", video: "A".repeat(19 * 1024 * 1024) }),
    env: makeEnv()
  });
  assert.equal(tooLarge.status, 413);
});

test("sends video and server key to the requested Gemini model and returns bilingual SEO metadata", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  let upstreamRequest;
  globalThis.fetch = async (url, options) => {
    upstreamRequest = { url: String(url), options, body: JSON.parse(options.body) };
    return Response.json({
      candidates: [{ content: { parts: [{ text: JSON.stringify(metadata) }] } }]
    });
  };
  const response = await onRequestPost({
    request: makeRequest({ mimeType: "video/mp4", video, topic: "chai", details: "quick recipe" }),
    env: makeEnv()
  });
  assert.equal(response.status, 200);
  assert.match(upstreamRequest.url, /models\/gemini-3\.5-flash-lite:generateContent$/);
  assert.equal(upstreamRequest.options.headers["x-goog-api-key"], "server-only-test-key");
  assert.equal(new URL(upstreamRequest.url).search, "");
  assert.equal(upstreamRequest.body.contents[0].parts[1].inline_data.data, video);
  assert.deepEqual(await response.json(), { data: metadata });
  assert.equal(response.headers.get("Cache-Control"), "no-store");
});

test("maps Gemini quota and unavailable-model errors to stable client error codes", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  for (const [status, code, clientStatus] of [
    [429, "QUOTA_EXCEEDED", 429],
    [404, "MODEL_NOT_FOUND", 502]
  ]) {
    globalThis.fetch = async () => Response.json({ error: { message: "provider detail" } }, { status });
    const response = await onRequestPost({ request: makeRequest(), env: makeEnv() });
    assert.equal(response.status, clientStatus);
    assert.equal((await response.json()).error.code, code);
  }
});
