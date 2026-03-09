# Base64 Tools — RBeverything

A free, fast, and developer-friendly collection of online Base64 tools.
Static site hosted at [base64tools.rbeverything.com](https://base64tools.rbeverything.com).

## Features

- Base64 Text Encode / Decode
- Base64 Image Encode / Decode
- Base64 File Encode / Decode
- URL-Safe Base64 Encode
- Bulk CSV to ZIP
- Health Check
- SPA experience — no page reloads when switching tools
- Fully responsive (mobile + desktop)

## Architecture

This is a **100% static site** (HTML + CSS + Alpine.js). No PHP, no build step.

Tool configurations (names, fields, categories) are fetched from the main
[rbeverything.com](https://rbeverything.com) Laravel API at runtime:

```
GET  https://rbeverything.com/api/base64/tools        → tool catalogue JSON
POST https://rbeverything.com/api/base64/proxy/{slug} → API proxy + logging
```

The actual external base64 API URL is kept secret server-side.

## Project Structure

```
base64tools/
├── index.html                   Main SPA shell
├── assets/
│   ├── css/
│   │   └── base64.css           Styles (glassmorphism, SPA animations)
│   └── js/
│       └── base64-app.js        Alpine.js SPA engine
└── .github/
    └── workflows/
        └── deploy.yml           FTP deploy to cPanel
```

## Local Development

Just open `index.html` in your browser. No build step.

> [!NOTE]
> The tool catalogue and proxy calls hit `https://rbeverything.com` — you must
> have the staging/production API running for tools to load.

## Deployment

Push to `main` → GitHub Actions deploys via FTP to the `base64tools/` subfolder
of the cPanel account.

**Required GitHub Secrets:**
- `FTP_HOST` — cPanel FTP server hostname
- `FTP_USER` — FTP username
- `FTP_PASSWORD` — FTP password

## Managing Tools

Tools (name, category, fields, API URL) are managed from the
[RBeverything Dashboard](https://rbeverything.com/dashboard).
Changes appear on this site immediately — no redeployment needed.

## License

&copy; 2026 RBeverything. All rights reserved.
