# Viral — YouTube Creator

Viral is a mobile-friendly installable app that analyzes a short video and creates Hindi and English YouTube SEO titles, descriptions, tags, keywords, hashtags, and alternate titles. The Gemini model call is made by a Cloudflare Pages Function; the browser never receives the Gemini API key.

## Deploy the app and secure API

1. Create a Cloudflare Pages project named `viral-youtube-creator` with `main` as its production branch. The deploy workflow publishes the site at `https://viral-youtube-creator.pages.dev/`.
2. Add GitHub Actions repository secrets `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN`. The token needs permission to deploy Cloudflare Pages/Workers scripts for the account.
3. In **Cloudflare Dashboard → Workers & Pages → viral-youtube-creator → Settings → Variables and Secrets**, add `GEMINI_API_KEY` as an encrypted secret. Never put this value in HTML, JavaScript, GitHub Pages files, or a committed configuration file.
4. Push to `main` or run **Deploy app and Gemini backend to Cloudflare Pages** from GitHub Actions.

The Pages Function uses `gemini-3.5-flash-lite`, accepts same-origin POSTs only, limits uploads to 14 MB, applies the per-IP Cloudflare rate limiter configured in `wrangler.toml`, and returns stable error codes for quota, invalid-key, model, timeout, and video-processing failures. The video is sent to Google Gemini for analysis and is not stored by this app.

## Local use and tests

Serve `public/` over HTTP to preview the UI. The `/api/generate` endpoint requires Cloudflare Pages Functions and the `GEMINI_API_KEY` and `RATE_LIMIT` bindings; configure those in a Cloudflare Pages development environment to test generation.

Run the backend unit tests with:

```sh
npm test
```

## Install on a phone

Once deployed, open `https://viral-youtube-creator.pages.dev/` on the phone:

- **Android / Vivo:** Open in Chrome and choose **Install app** or **Add to Home screen**.
- **iPhone:** Open in Safari, tap **Share**, then **Add to Home Screen**.

The Android WebView wrapper and APK release workflow are in `android/` and `.github/workflows/android-apk.yml`. After the Cloudflare Pages site is deployed, run **Build and publish Android APK** manually from GitHub Actions to create an APK for sideloading. APKs are unsigned debug builds, not Play Store distribution.
