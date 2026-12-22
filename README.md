# Prism

**Describe what you sell. Get three customers who disagree with each other, then interview them.**

**[Try it live](https://arshamchabok.github.io/prism/)**: every tool has a finished example that opens without an AI request.

![Prism home screen](docs/home.png)

Prism is a React app for rehearsing customer research. From one short description it writes three deliberately different fictional customers, each with three interview questions designed to prove the profile wrong. Five tools cover general products, fashion, B2B software, restaurants and fitness. The profiles are hypotheses to test with real people, not research.

| Three profiles | Side by side |
| --- | --- |
| ![Three generated profiles](docs/results.png) | ![Profiles compared in a table](docs/compare.png) |

![Interviewing one of the profiles](docs/interview.png)

- **Streaming results:** each profile appears as soon as it is written.
- **Interviews:** ask a profile up to eight questions and it answers in character.
- **Share links:** the whole result travels inside the URL, with no database.
- **Take it with you:** compare view, copy as Markdown, PDF export, edit and re-run.

## Engineering worth a look

- **Profiles stream before the JSON is complete.** A small incremental scanner ([`shared/sse.js`](shared/sse.js)) picks each finished object out of the model's still-open array, so the Worker can validate and forward one person at a time. A bad profile ends the stream, and the upstream request is cancelled both then and when the visitor leaves.
- **One validator, both sides.** [`shared/personas.js`](shared/personas.js) checks model output in the Worker and again in the browser, and the structured-output JSON schema is built from the same field lists ([`shared/schema.js`](shared/schema.js)).
- **The browser cannot steer the model.** It names a tool and sends bounded data. The Worker owns the model, prompt, token ceiling and tuning, and rejects any other key.
- **Share links are treated as hostile input.** [`src/utils/shareLink.js`](src/utils/shareLink.js) compresses a result with `CompressionStream`; decoding caps the encoded length, caps the inflated size while reading (zip bombs), and runs the profiles through the same validator.
- **Interview history is data, not turns.** Earlier answers are held by the browser, so they arrive as JSON inside one user message rather than being replayed as assistant turns that a visitor could forge.
- **Privacy by construction.** No accounts, analytics, cookies or browser storage. Images are re-encoded in the browser to strip metadata, URL query strings are removed, and the production build ships a Content Security Policy.
- **Light where it can be.** The PDF library and menu assets load only when used, the WebGL background is capped at 30fps and recovers from context loss, and reduced-motion preferences are honoured.

## Architecture

```mermaid
flowchart LR
  subgraph Browser["Browser (React, on GitHub Pages)"]
    UI[Five generator tools] --> V1[Shared validator]
    Link["Share link (#/s/…)"] --> V1
    Samples[Built-in examples] --> UI
  end
  subgraph Worker["Cloudflare Worker"]
    Limits[Origin check and rate limits] --> Generate["POST /"]
    Limits --> Interview["POST /interview"]
    Generate --> V2[Scanner and validator]
  end
  UI -- "tool + description or image" --> Limits
  UI -- "profile + history + question" --> Limits
  Generate --> Sonnet[Claude Sonnet]
  Interview --> Haiku[Claude Haiku]
  Sonnet -- stream --> V2
  V2 -- "one profile per event" --> V1
  Haiku -- "text, streamed through the Worker" --> UI
```

## Decisions and trade-offs

| Decision | Why | What it costs |
| --- | --- | --- |
| Static site plus one Worker | Nothing to run or patch, and the API key stays server-side | No accounts or saved history |
| Share links carry the data | No database, so nothing to store or leak | Long URLs, readable by anyone who has one, and no way to revoke them |
| Stateless interviews | The Worker keeps no sessions | The profile and history are sent every turn; the eight-question cap is checked against that history, so starting over resets it |
| A larger model to generate, a smaller one to interview | Profiles need the quality; short answers in character do not need the same price | Two prompts and two cost profiles to maintain |
| Interview answers stream unchecked | Text is useful as it arrives | They are not validated for content, so the UI labels them as AI-generated and renders them as plain text |
| Rate limits instead of sign-in | Anyone can try it | Approximate, per Cloudflare location; not a spending cap |
| Hash routing | Deep links work on GitHub Pages with no server rewrites | `#` in every URL |

## Testing

```sh
npm test               # unit and Worker tests (node:test)
npm run build
npm run test:e2e       # Playwright, with axe accessibility checks
npm run worker:check
npm audit
```

Unit tests cover validation, the event reader at every possible chunk split, the item scanner, Worker limits and failure paths, share-link abuse cases and the built-in examples. Browser tests cover all five tools, streaming, interviews, share links, errors and cancellation, image validation, mobile layouts, keyboard navigation, PDF downloads and WCAG 2.1 AA checks with axe. AI responses are mocked, so tests send nothing to Anthropic. Pushing `main` publishes only after unit tests, the build and browser tests pass.

Browser tests use installed Microsoft Edge on Windows and Playwright Chromium elsewhere (`npx playwright install --with-deps chromium` on Linux).

## Local development

Use Node 22.12+ (Node 22 LTS is used in CI).

```sh
npm ci
npm run dev
```

The frontend runs at `http://localhost:3000`. For local generation, copy `.env.example` to `.env.local` and enable `VITE_API_URL=http://localhost:8787`, copy `.dev.vars.example` to `.dev.vars`, set a development API key, and run `npm run worker:dev` in a second terminal. Restart Vite after changing environment variables. Never put an API key in a `VITE_*` variable: these are public browser values. `npm run preview` serves the production build at `http://localhost:4173/prism/`.

`src/data/profileFields.js` lists what each tool's profile shows; the cards, compare table and copied text read from it. The PDF keeps its own labels in `src/utils/downloadPdf.js`. Menu photos in `public/assets/*.webp` are resized from the originals in `assets/`.

## Deployment

Pushing `main` runs `.github/workflows/deploy.yml` and publishes the frontend. It uses the existing Worker endpoint unless `VITE_API_URL` is supplied during the build.

**The API Worker is deployed separately: deploy it whenever `worker.js`, `wrangler.toml` or `shared/` changes.** Interviews need the current Worker; against an older one the site says they are not available yet, and generation still works. Log in with `npx wrangler login`, set the secret with `npx wrangler secret put ANTHROPIC_API_KEY`, then run:

```sh
npm run worker:check
npm run worker:deploy
```

`wrangler.toml` includes the four rate-limiter bindings. Each endpoint refuses to run if its bindings or the API key are missing. Production accepts only `https://arshamchabok.github.io`; other frontend hosts need a comma-separated `ALLOWED_ORIGINS` Worker variable. Local origins belong in `.dev.vars`.

## API and model cost

| | `POST /` | `POST /interview` |
| --- | --- | --- |
| Request | `{ tool, messages: [one user message] }` | `{ tool, persona, description, history, question }` |
| Reply | JSON, or events `persona`, `done`, `error` with `Accept: text/event-stream` | Events `text`, `done`, `error` only |
| Model | `claude-sonnet-5` | `claude-haiku-5-5` |
| Output cap | 3,400 to 4,400 tokens by tool | 320 tokens |
| Limits per minute | 5 per IP, 30 overall | 10 per IP, 60 overall |

Interview input is capped too: 8 questions, 300 characters per question, 2,000 per earlier answer, 800 for the description, 6,000 for the profile and 64 KB for the body.

Cost is controlled by disabling thinking on both endpoints, capping output, and holding generation to a JSON schema so a paid reply is less likely to be lost to broken JSON. The generation system prompt carries a `cache_control` breakpoint, which only takes effect on prompts long enough to be cached. If Anthropic rejects an optional tuning field, the Worker retries once without it. These measures shape cost but do not cap it: set a spend limit in the Anthropic console too.

## Privacy and operational limits

- Inputs, results and conversations stay in page memory; application code does not persist or log them. Generation and interviews go through Cloudflare to Anthropic, and both providers have their own retention policies, linked from the Privacy page. The visitor's IP address is the rate-limit key.
- A share link contains the description and profiles, compressed but not encrypted.
- Uploaded images are limited to 4 MB, resized to a maximum edge of 1568 pixels and re-encoded. Visible private information remains visible. File names are not sent. Optional URLs are never fetched; queries and fragments are removed and embedded credentials rejected.
- CORS is not authentication. This is a public, anonymous service, and a higher-traffic release may need authenticated quotas or bot verification. See [Cloudflare's rate-limit documentation](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/).
- API errors are sanitised and responses are not cached. AI output is fictional and requires customer research to validate.
- Fonts are hosted locally. The PDF font is Noto Sans, under the SIL Open Font License in `public/fonts/OFL.txt`. It covers Latin, Greek and Cyrillic; other writing systems are not guaranteed in the PDF.
- Build output, dependencies, credentials and local Cloudflare metadata are ignored. Do not commit secrets.

Legacy `about.html` and `clothing.html` links redirect to the current routes.
