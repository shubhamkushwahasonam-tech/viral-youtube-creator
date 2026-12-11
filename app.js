const MAX_FILE_SIZE = 14 * 1024 * 1024;
const MODEL = "gemini-2.5-flash";

const form = document.querySelector("#creator-form");
const fileInput = document.querySelector("#video-file");
const uploadZone = document.querySelector("#upload-zone");
const preview = document.querySelector("#video-preview");
const apiKeyInput = document.querySelector("#api-key");
const submitButton = document.querySelector("#generate-button");
const submitLabel = document.querySelector("#generate-label");
const spinner = document.querySelector("#spinner");
const message = document.querySelector("#form-message");
const results = document.querySelector("#results");
let selectedFile = null;
let previewUrl = null;
let generated = null;
let installPrompt = null;

const keySession = "viral-gemini-key";
try {
  apiKeyInput.value = sessionStorage.getItem(keySession) || "";
} catch {
  // Session storage can be unavailable in private browsing; the field still works.
}
apiKeyInput.addEventListener("input", () => {
  try {
    sessionStorage.setItem(keySession, apiKeyInput.value);
  } catch {
    // Keep the key in memory for this page if storage is unavailable.
  }
});

function showMessage(text) {
  message.textContent = text;
}

function useFile(file) {
  showMessage("");
  if (!file) return;
  if (!file.type.startsWith("video/")) {
    showMessage("Kripya video file chunein.");
    return;
  }
  if (file.size > MAX_FILE_SIZE) {
    showMessage("Video 14 MB se chhota hona chahiye. Chhota clip export karke try karein.");
    return;
  }
  selectedFile = file;
  document.querySelector("#upload-title").textContent = file.name;
  document.querySelector("#upload-subtitle").textContent = `${(file.size / 1024 / 1024).toFixed(1)} MB · video ready`;
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = URL.createObjectURL(file);
  preview.src = previewUrl;
  preview.hidden = false;
}

fileInput.addEventListener("change", () => useFile(fileInput.files[0]));
for (const eventName of ["dragenter", "dragover"]) {
  uploadZone.addEventListener(eventName, (event) => {
    event.preventDefault();
    uploadZone.classList.add("dragging");
  });
}
for (const eventName of ["dragleave", "drop"]) {
  uploadZone.addEventListener(eventName, (event) => {
    event.preventDefault();
    uploadZone.classList.remove("dragging");
  });
}
uploadZone.addEventListener("drop", (event) => useFile(event.dataTransfer.files[0]));

function makePrompt() {
  const topic = document.querySelector("#topic").value.trim();
  const details = document.querySelector("#details").value.trim();
  const language = document.querySelector("#language").value;
  return [
    "Analyze the attached video content and create YouTube metadata optimized for discoverability without misleading clickbait.",
    `Write all output in ${language}.`,
    topic ? `Creator-provided topic: ${topic}` : "",
    details ? `Creator notes: ${details}` : "",
    "Return valid JSON only, matching this shape:",
    '{"title":"best YouTube title (max 100 characters)","alternativeTitles":["two distinct alternatives"],"description":"ready-to-paste YouTube description with a concise hook and useful context","tags":["10 to 15 comma-free search tags"],"hashtags":["3 to 5 hashtags without the # character"]}',
    "Use details visible or audible in the video. Do not invent claims, names, locations, or events. Keep title compelling and accurate. Do not include markdown fences."
  ].filter(Boolean).join("\n");
}

function extractText(payload) {
  const parts = payload?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) {
    const reason = payload?.promptFeedback?.blockReason;
    throw new Error(reason ? `Google ne request block ki: ${reason}.` : "AI se response nahi mila. API key, quota, aur video format check karein.");
  }
  return parts.map((part) => part.text || "").join("").trim();
}

function parseOutput(text) {
  const cleaned = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  let data;
  try {
    data = JSON.parse(cleaned);
  } catch {
    throw new Error("AI ka response samajh nahi aaya. Dobara generate karein.");
  }
  if (typeof data.title !== "string" || !data.title.trim() ||
      typeof data.description !== "string" ||
      !Array.isArray(data.tags) || !Array.isArray(data.hashtags)) {
    throw new Error("AI ka response adhoora tha. Dobara generate karein.");
  }
  return {
    title: data.title.trim(),
    alternativeTitles: Array.isArray(data.alternativeTitles) ? data.alternativeTitles.filter((item) => typeof item === "string").slice(0, 3) : [],
    description: data.description.trim(),
    tags: data.tags.filter((item) => typeof item === "string").map((item) => item.trim()).filter(Boolean).slice(0, 15),
    hashtags: data.hashtags.filter((item) => typeof item === "string").map((item) => item.replace(/^#+/, "").trim()).filter(Boolean).slice(0, 5)
  };
}

async function generateMetadata(file, apiKey) {
  const base64 = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Video file read nahi ho paayi."));
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.readAsDataURL(file);
  });
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${encodeURIComponent(apiKey)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{
        parts: [
          { text: makePrompt() },
          { inline_data: { mime_type: file.type || "video/mp4", data: base64 } }
        ]
      }],
      generationConfig: { responseMimeType: "application/json", temperature: 0.7 }
    })
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const apiMessage = payload?.error?.message;
    if (response.status === 400 || response.status === 403) {
      throw new Error(apiMessage || "API key check karein. Gemini API enable honi chahiye.");
    }
    if (response.status === 429) throw new Error("Gemini quota limit poori ho gayi. Thodi der baad try karein.");
    throw new Error(apiMessage || `Google API error (${response.status}). Dobara try karein.`);
  }
  return parseOutput(extractText(payload));
}

function renderOutput(data) {
  generated = data;
  document.querySelector("#result-title").textContent = data.title;
  document.querySelector("#result-description").textContent = data.description;
  document.querySelector("#result-tags").replaceChildren(...data.tags.map((tag) => {
    const chip = document.createElement("span");
    chip.className = "tag";
    chip.textContent = tag;
    return chip;
  }));
  document.querySelector("#result-hashtags").textContent = data.hashtags.map((tag) => `#${tag}`).join(" ");
  const alternatives = document.querySelector("#result-alternatives");
  alternatives.replaceChildren(...data.alternativeTitles.map((title) => {
    const row = document.createElement("div");
    row.className = "alternative-title";
    const text = document.createElement("span");
    text.textContent = title;
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "Copy";
    button.addEventListener("click", () => copyText(title, button));
    row.append(text, button);
    return row;
  }));
  document.querySelector("#alternatives-wrap").hidden = data.alternativeTitles.length === 0;
  results.hidden = false;
}

async function copyText(text, button) {
  try {
    await navigator.clipboard.writeText(text);
    const original = button.textContent;
    button.textContent = "Copied";
    setTimeout(() => { button.textContent = original; }, 1200);
  } catch {
    showMessage("Clipboard access nahi mila. Text select karke copy karein.");
  }
}

document.querySelectorAll("[data-copy]").forEach((button) => {
  button.addEventListener("click", () => {
    const key = button.dataset.copy;
    const text = key === "tags" ? generated.tags.join(", ") :
      key === "hashtags" ? generated.hashtags.map((tag) => `#${tag}`).join(" ") : generated[key];
    copyText(text, button);
  });
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  showMessage("");
  const apiKey = apiKeyInput.value.trim();
  if (!selectedFile) {
    showMessage("Pehle apna video upload karein.");
    return;
  }
  if (!apiKey) {
    document.querySelector(".settings").open = true;
    showMessage("Gemini API key daalein. Google AI Studio se free key le sakte hain.");
    apiKeyInput.focus();
    return;
  }
  submitButton.disabled = true;
  submitLabel.hidden = true;
  spinner.hidden = false;
  try {
    renderOutput(await generateMetadata(selectedFile, apiKey));
  } catch (error) {
    showMessage(error.message || "Kuch galat hua. Dobara try karein.");
  } finally {
    submitButton.disabled = false;
    submitLabel.hidden = false;
    spinner.hidden = true;
  }
});

window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  installPrompt = event;
  document.querySelector("#install-button").hidden = false;
});
document.querySelector("#install-button").addEventListener("click", async () => {
  if (!installPrompt) return;
  installPrompt.prompt();
  await installPrompt.userChoice;
  installPrompt = null;
  document.querySelector("#install-button").hidden = true;
});

if ("serviceWorker" in navigator && location.protocol !== "file:") {
  window.addEventListener("load", () => navigator.serviceWorker.register("./service-worker.js").catch(() => {}));
}
