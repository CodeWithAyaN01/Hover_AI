# HoverAI

AI-powered visual desktop assistant built with Electron. Captures your screen, runs OCR (tesseract.js), and uses Google Gemini to guide you step by step with an on-screen overlay.

## Setup

```bash
npm install
```

Create a `.env` file in the project root:

```env
GEMINI_API_KEY=YOUR_API_KEY
```

The API key can also be saved inside the app (stored in the OS credential store via keytar).

## Run

```bash
npm start
```

## Build (Windows installer)

```bash
npm run build
```

Output goes to `dist/`. See [Setup.md](Setup.md) for the full setup guide.
