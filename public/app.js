const MAX_FILE_SIZE = 14 * 1024 * 1024;
const form = document.querySelector("#creator-form");
const fileInput = document.querySelector("#video-file");
const uploadZone = document.querySelector("#upload-zone");
const preview = document.querySelector("#video-preview");
const submitButton = document.querySelector("#generate-button");
const submitLabel = document.querySelector("#generate-label");
const spinner = document.querySelector("#spinner");
const message = document.querySelector("#form-message");
const results = document.querySelector("#results");
let selectedFile = null;
let previewUrl = null;
let generated = null;
let activeLanguage = "hindi";
let installPrompt = null;

const localizedErrors = {
  BACKEND_NOT_CONFIGURED: "AI service abhi set up nahi hai. Thodi der baad try karein.",
  INVALID_REQUEST: "Video ya request valid nahi hai. Supported video file dobara chunein.",
  VIDEO_TOO_LARGE: "Video 14 MB se chhota hona chahiye. Chhota clip export karke try karein.",
  UNSUPPORTED_VIDEO: "Yeh video format supported nahi hai. MP4, MOV ya WebM use karein.",
  INVALID_API_KEY: "Gemini API key server par valid nahi hai. App administrator ko batayein.",
  MODEL_NOT_FOUND: "Gemini model available nahi hai. App administrator ko model configuration check karni hogi.",
  QUOTA_EXCEEDED: "Gemini quota limit poori ho gayi. Thodi der baad try karein.",
  VIDEO_PROCESSING: "Gemini video process nahi kar paaya. Chhota MP4/WebM clip try karein.",
  UPSTREAM_TIMEOUT: "Video analysis mein zyada samay laga. Chhota clip try karein.",
  UPSTREAM_UNAVAILABLE: "Gemini service abhi available nahi hai. Baad mein dobara try karein.",
  RATE_LIMITED: "Bahut saari requests bheji gayi hain. Ek minute baad dobara try karein.",
  INVALID_AI_RESPONSE: "AI response samajh nahi aaya. Dobara generate karein."
};

function showMessage(text) {
  message.textContent = text;
}

function inferMimeType(file) {
  if (file.type && ["video/mp4", "video/webm", "video/quicktime", "video/mpeg", "video/x-msvideo"].includes(file.type)) {
    return file.type;
  }
  const extension = file.name.split(".").pop()?.toLowerCase();
  return ({
    mp4: "video/mp4",
    m4v: "video/mp4",
    webm: "video/webm",
    mov: "video/quicktime",
    mpeg: "video/mpeg",
    mpg: "video/mpeg",
    avi: "video/x-msvideo"
  })[extension] || "";
}

function useFile(file) {
  showMessage("");
  if (!file) return;
  const mimeType = inferMimeType(file);
  if (!mimeType) {
    showMessage("Kripya MP4, MOV, WebM, MPEG ya AVI video chunein.");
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

function makePrompt(topic, details) {
  return [
    "Analyze the attached video and create accurate, search-optimized YouTube metadata.",
    "Generate TWO complete versions: one naturally written in Hindi (Devanagari) and one in English.",
    "Do not translate mechanically; write naturally for each language's YouTube audience.",
    "Use only facts evident in the video or supplied by the creator; never fabricate names, claims, events, or timestamps.",
    "Keep each title under 100 characters. Write a useful description with a hook, accurate summary, and a short relevant call to action.",
    "Give 10-15 concise YouTube tags and 5-10 search keywords per language, plus 3-5 relevant hashtags per language.",
    topic ? `Creator-provided topic: ${topic}` : "",
    details ? `Creator notes: ${details}` : "",
    "Return only JSON matching this shape:",
    '{"hindi":{"title":"...","alternativeTitles":["...","..."],"description":"...","tags":["..."],"keywords":["..."],"hashtags":["..."]},"english":{"title":"...","alternativeTitles":["...","..."],"description":"...","tags":["..."],"keywords":["..."],"hashtags":["..."]}}'
  ].filter(Boolean).join("\n");
}

function parseLanguageResult(value, languageName) {
  if (!value || typeof value.title !== "string" || !value.title.trim() ||
      typeof value.description !== "string" || !value.description.trim() ||
      !Array.isArray(value.tags) || !Array.isArray(value.keywords) ||
      !Array.isArray(value.hashtags)) {
    throw new Error(`${languageName} output adhoora tha. Dobara generate karein.`);
  }
  const cleanList = (items, max) => items.filter((item) => typeof item === "string")
    .map((item) => item.trim()).filter(Boolean).slice(0, max);
  return {
    title: value.title.trim(),
    alternativeTitles: Array.isArray(value.alternativeTitles) ? cleanList(value.alternativeTitles, 3) : [],
    description: value.description.trim(),
    tags: cleanList(value.tags, 15),
    keywords: cleanList(value.keywords, 10),
    hashtags: cleanList(value.hashtags, 5).map((tag) => tag.replace(/^#+/, ""))
  };
}

function parseOutput(data) {
  if (!data || typeof data !== "object") throw new Error("AI response samajh nahi aaya. Dobara try karein.");
  return {
    hindi: parseLanguageResult(data.hindi, "Hindi"),
    english: parseLanguageResult(data.english, "English")
  };
}

async function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Video file read nahi ho paayi."));
    reader.onload = () => {
      const base64 = String(reader.result).split(",")[1];
      if (!base64) reject(new Error("Video file encode nahi ho paayi."));
      else resolve(base64);
    };
    reader.readAsDataURL(file);
  });
}

async function generateMetadata(file) {
  const response = await fetch("./api/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      mimeType: inferMimeType(file),
      video: await fileToBase64(file),
      topic: document.querySelector("#topic").value.trim(),
      details: document.querySelector("#details").value.trim()
    })
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const code = payload?.error?.code;
    throw new Error(localizedErrors[code] || payload?.error?.message || "Request fail hua. Dobara try karein.");
  }
  return parseOutput(payload?.data);
}

function renderList(container, items, className = "tag") {
  container.replaceChildren(...items.map((item) => {
    const element = document.createElement("span");
    element.className = className;
    element.textContent = item;
    return element;
  }));
}

function renderOutput(data) {
  generated = data;
  setLanguage(activeLanguage);
  results.hidden = false;
}

function setLanguage(language) {
  if (!generated) return;
  activeLanguage = language;
  const data = generated[language];
  document.querySelector("#result-title").textContent = data.title;
  document.querySelector("#result-description").textContent = data.description;
  renderList(document.querySelector("#result-tags"), data.tags);
  renderList(document.querySelector("#result-keywords"), data.keywords);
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
  document.querySelectorAll("[data-language-tab]").forEach((tab) => {
    const isActive = tab.dataset.languageTab === language;
    tab.classList.toggle("active", isActive);
    tab.setAttribute("aria-selected", String(isActive));
  });
  document.querySelector("#language-output").setAttribute("aria-labelledby", `tab-${language}`);
}

document.querySelectorAll("[data-language-tab]").forEach((tab) => {
  tab.addEventListener("click", () => setLanguage(tab.dataset.languageTab));
});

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
    if (!generated) return;
    const key = button.dataset.copy;
    const data = generated[activeLanguage];
    const text = key === "hashtags" ? data.hashtags.map((tag) => `#${tag}`).join(" ") :
      key === "tags" || key === "keywords" ? data[key].join(", ") : data[key];
    copyText(text, button);
  });
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  showMessage("");
  if (!selectedFile) {
    showMessage("Pehle apna video upload karein.");
    return;
  }
  submitButton.disabled = true;
  submitLabel.hidden = true;
  spinner.hidden = false;
  try {
    const preferredLanguage = document.querySelector("#language").value.toLowerCase();
    activeLanguage = preferredLanguage === "english" ? "english" : "hindi";
    renderOutput(await generateMetadata(selectedFile));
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
