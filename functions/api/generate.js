const MODEL = "gemini-3.5-flash-lite";
const MAX_VIDEO_BYTES = 14 * 1024 * 1024;
const MAX_REQUEST_BYTES = 19 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set([
  "video/mp4",
  "video/webm",
  "video/quicktime",
  "video/mpeg",
  "video/x-msvideo"
]);

const responseHeaders = {
  "Cache-Control": "no-store",
  "Content-Type": "application/json; charset=utf-8",
  "X-Content-Type-Options": "nosniff"
};

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: responseHeaders });
}

function fail(code, message, status) {
  return jsonResponse({ error: { code, message } }, status);
}

function validString(value, maxLength) {
  return typeof value === "string" && value.length <= maxLength;
}

function normalizeList(value, maxItems, maxLength) {
  if (!Array.isArray(value)) return null;
  const items = value.filter((item) => typeof item === "string")
    .map((item) => item.trim()).filter(Boolean).slice(0, maxItems);
  if (items.some((item) => item.length > maxLength)) return null;
  return items;
}

function normalizeLanguage(value) {
  if (!value || typeof value !== "object" ||
      typeof value.title !== "string" || !value.title.trim() || [...value.title].length > 100 ||
      typeof value.description !== "string" || !value.description.trim() || value.description.length > 5000) {
    return null;
  }
  const alternativeTitles = normalizeList(value.alternativeTitles, 3, 100);
  const tags = normalizeList(value.tags, 15, 100);
  const keywords = normalizeList(value.keywords, 10, 100);
  const hashtags = normalizeList(value.hashtags, 5, 100)?.map((tag) => tag.replace(/^#+/, ""));
  if (!alternativeTitles || alternativeTitles.some((title) => [...title].length > 100) ||
      !tags || tags.length < 10 || tags.join(", ").length > 500 ||
      !keywords || keywords.length < 5 || !hashtags || hashtags.length < 3) return null;
  return {
    title: value.title.trim(),
    alternativeTitles,
    description: value.description.trim(),
    tags,
    keywords,
    hashtags
  };
}

function readModelOutput(payload) {
  const text = payload?.candidates?.[0]?.content?.parts
    ?.map((part) => typeof part.text === "string" ? part.text : "")
    .join("")
    .trim();
  if (!text) return null;
  let parsed;
  try {
    parsed = JSON.parse(text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, ""));
  } catch {
    return null;
  }
  const hindi = normalizeLanguage(parsed.hindi);
  const english = normalizeLanguage(parsed.english);
  return hindi && english ? { hindi, english } : null;
}

function providerFailure(status, payload) {
  const message = payload?.error?.message || "";
  if (status === 401 || status === 403 || /api.?key|permission|unauthorized/i.test(message)) {
    return ["INVALID_API_KEY", "Gemini API configuration is invalid.", 503];
  }
  if (status === 404 || /model.*not found|not supported for generatecontent/i.test(message)) {
    return ["MODEL_NOT_FOUND", "The configured Gemini model is not available.", 502];
  }
  if (status === 429) return ["QUOTA_EXCEEDED", "Gemini quota limit reached.", 429];
  if (status === 400) return ["VIDEO_PROCESSING", "Gemini could not process this video.", 422];
  return ["UPSTREAM_UNAVAILABLE", "Gemini service is temporarily unavailable.", 502];
}

export async function onRequestPost({ request, env }) {
  const requestUrl = new URL(request.url);
  const origin = request.headers.get("Origin");
  if (origin !== requestUrl.origin) {
    return fail("INVALID_REQUEST", "Cross-origin requests are not allowed.", 403);
  }
  if (!env.GEMINI_API_KEY) {
    return fail("BACKEND_NOT_CONFIGURED", "Gemini backend is not configured.", 503);
  }
  if (!env.RATE_LIMIT || typeof env.RATE_LIMIT.limit !== "function") {
    return fail("BACKEND_NOT_CONFIGURED", "API rate limiting is not configured.", 503);
  }
  const ip = request.headers.get("CF-Connecting-IP");
  if (!ip) return fail("INVALID_REQUEST", "Request could not be verified.", 403);
  let rateLimit;
  try {
    rateLimit = await env.RATE_LIMIT.limit({ key: ip });
  } catch {
    return fail("BACKEND_NOT_CONFIGURED", "API rate limiting is not available.", 503);
  }
  if (!rateLimit.success) return fail("RATE_LIMITED", "Too many requests. Please try again later.", 429);

  const contentLength = Number(request.headers.get("Content-Length") || 0);
  if (contentLength > MAX_REQUEST_BYTES) {
    return fail("VIDEO_TOO_LARGE", "Video must be smaller than 14 MB.", 413);
  }
  let rawBody;
  try {
    rawBody = await request.text();
  } catch {
    return fail("INVALID_REQUEST", "Request body could not be read.", 400);
  }
  if (new TextEncoder().encode(rawBody).byteLength > MAX_REQUEST_BYTES) {
    return fail("VIDEO_TOO_LARGE", "Video must be smaller than 14 MB.", 413);
  }

  let input;
  try {
    input = JSON.parse(rawBody);
  } catch {
    return fail("INVALID_REQUEST", "Request body must be valid JSON.", 400);
  }
  if (!input || typeof input !== "object" ||
      typeof input.video !== "string" ||
      !ALLOWED_MIME_TYPES.has(input.mimeType) ||
      !validString(input.topic || "", 160) ||
      !validString(input.details || "", 500)) {
    return fail("INVALID_REQUEST", "Video, format, or creator details are invalid.", 400);
  }
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(input.video)) {
    return fail("INVALID_REQUEST", "Video data is invalid.", 400);
  }
  const videoBytes = Math.floor(input.video.length * 3 / 4) -
    (input.video.endsWith("==") ? 2 : input.video.endsWith("=") ? 1 : 0);
  if (videoBytes < 1) return fail("INVALID_REQUEST", "Video is empty.", 400);
  if (videoBytes > MAX_VIDEO_BYTES) {
    return fail("VIDEO_TOO_LARGE", "Video must be smaller than 14 MB.", 413);
  }

  const prompt = [
    "Analyze the attached video and create accurate, search-optimized YouTube metadata.",
    "Generate TWO complete versions: one naturally written in Hindi (Devanagari) and one in English.",
    "Do not translate mechanically; write naturally for each language's YouTube audience.",
    "Use only facts evident in the video or supplied by the creator; never fabricate names, claims, events, or timestamps.",
    "Keep each title under 100 characters. Write a useful description with a hook, accurate summary, and a short relevant call to action.",
    "Give 10-15 concise YouTube tags and 5-10 search keywords per language, plus 3-5 relevant hashtags per language.",
    input.topic ? `Creator-provided topic: ${input.topic}` : "",
    input.details ? `Creator notes: ${input.details}` : "",
    "Return only JSON matching this shape:",
    '{"hindi":{"title":"...","alternativeTitles":["...","..."],"description":"...","tags":["..."],"keywords":["..."],"hashtags":["..."]},"english":{"title":"...","alternativeTitles":["...","..."],"description":"...","tags":["..."],"keywords":["..."],"hashtags":["..."]}}'
  ].filter(Boolean).join("\n");

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 90_000);
  let upstream;
  try {
    upstream = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": env.GEMINI_API_KEY
      },
      body: JSON.stringify({
        contents: [{
          parts: [
            { text: prompt },
            { inline_data: { mime_type: input.mimeType, data: input.video } }
          ]
        }],
        generationConfig: { responseMimeType: "application/json", temperature: 0.6 }
      }),
      signal: controller.signal
    });
  } catch (error) {
    if (error?.name === "AbortError") {
      return fail("UPSTREAM_TIMEOUT", "Gemini request timed out.", 504);
    }
    return fail("UPSTREAM_UNAVAILABLE", "Gemini service is temporarily unavailable.", 502);
  } finally {
    clearTimeout(timeout);
  }

  const payload = await upstream.json().catch(() => null);
  if (!upstream.ok) {
    const [code, message, status] = providerFailure(upstream.status, payload);
    return fail(code, message, status);
  }
  const data = readModelOutput(payload);
  if (!data) return fail("INVALID_AI_RESPONSE", "Gemini returned invalid metadata.", 502);
  return jsonResponse({ data });
}

export function onRequest({ request }) {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: { "Allow": "POST" } });
  }
  return fail("INVALID_REQUEST", "Only POST is supported.", 405);
}
