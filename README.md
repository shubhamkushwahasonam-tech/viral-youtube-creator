# Viral — YouTube Creator

A mobile-friendly installable web app that analyzes a short video with Google Gemini and drafts YouTube titles, a description, tags, and hashtags.

## Run locally

Serve this directory over HTTP (for example, `python3 -m http.server 8000`) and open `http://localhost:8000`.

## Generate metadata

Choose a video up to 14 MB, optionally add a topic and creator notes, and provide a Gemini API key from [Google AI Studio](https://aistudio.google.com/apikey). The key is held in the current browser session and sent directly to Google's Gemini API. The app does not save videos or keys on its own server. Video analysis requires an internet connection.

## Install on a phone

Deploy the app to an HTTPS origin, then open its URL in the phone's browser:

- **Android / Vivo:** Open in Chrome and choose **Install app** or **Add to Home screen**.
- **iPhone:** Open in Safari, tap **Share**, then **Add to Home Screen**.

The static site is deployed to GitHub Pages by the workflow in `.github/workflows/deploy.yml`.

## Android APK

The `android` directory contains a small Android WebView app that opens the hosted creator. Pushing Android changes builds a debug APK and publishes it as a GitHub Release. The APK is unsigned for Play Store distribution; Android may ask you to allow installs from your browser.

The latest APK is available from the repository's [latest release](https://github.com/shubhamkushwahasonam-tech/viral-youtube-creator/releases/latest).
