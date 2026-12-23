# Prism

**Describe what you sell. Get three customers who disagree with each other, then interview them.**

**[Try it live](https://arshamchabok.github.io/prism/)**: every tool has a finished example that opens without an AI request.

![Prism in use](docs/demo.gif)

*A recording of the real interface using the built-in example. The AI replies in it are scripted.*

![Prism home screen](docs/home.png)

Prism is a React app for rehearsing customer research. From one short description it writes three deliberately different fictional customers, each with three interview questions designed to prove the profile wrong. Five tools cover general products, fashion, B2B software, restaurants and fitness. The profiles are hypotheses to test with real people, not research.

| Three profiles | Side by side |
| --- | --- |
| ![Three generated profiles](docs/results.png) | ![Profiles compared in a table](docs/compare.png) |

![Interviewing one of the profiles](docs/interview.png)

- **Streaming results:** each profile appears as soon as it is written.
- **Interviews:** ask a profile up to eight questions and it answers in character.
- **Group interview:** put one question to all three, then let them respond to each other.
- **Reality check:** paste notes from a real interview and see which of a profile's claims they support, contradict or never touch.
- **Inputs that change the answer:** Fashion and Plate look at a photo, Deploy opens and reads the page you link to, and Fitness writes for a goal. The results show what was read, and interviews know it too.
- **Share links:** the whole result travels inside the URL, with no database.
- **Take it with you:** compare view, copy as Markdown, PDF export, edit and re-run.

## Engineering worth a look

- **Profiles stream before the JSON is complete.** A small incremental scanner ([`shared/sse.js`](shared/sse.js)) picks each finished object out of the model's still-open array, so the Worker can validate and forward one person at a time. A bad profile ends the stream, and the upstream request is cancelled both then and when the visitor leaves.
- **One validator, both sides.** [`shared/personas.js`](shared/personas.js) checks model output in the Worker and again in the browser, and the structured-output JSON schema is built from the same field lists ([`shared/schema.js`](shared/schema.js)).
- **The browser cannot steer the model.** It names a tool and sends bounded data. The Worker owns the model, prompt, token ceiling and tuning, and rejects any other key.
- **Share links are treated as hostile input.** [`src/utils/shareLink.js`](src/utils/shareLink.js) compresses a result with `CompressionStream`; decoding caps the encoded length, caps the inflated size while reading (zip bombs), and runs the profiles through the same validator.
- **Interview history is data, not turns.** Earlier answers are held by the browser, so they arrive as JSON inside one user message rather than being replayed as assistant turns that a visitor could forge.
- **Quotes are checked, not trusted.** The reality check only marks a claim supported or contradicted if its quote is found in the pasted notes ([`shared/check.js`](shared/check.js)); otherwise it becomes untested. That proves the words are there, not that the verdict is right.
- **Three voices, three requests.** In a group interview each person is a separate model call that sees only its own full profile, so nobody writes anyone else's lines.
- **Spending caps per day, per month and per visitor.** A Durable Object reserves the most a request could cost before calling Anthropic, then corrects it to the billed usage ([`shared/budget.js`](shared/budget.js)). If the ledger is missing or broken, no AI request is made.
- **The AI is evaluated, not just mocked.** An [eval suite](#evaluating-the-ai) scores replies against the prompts' own rules and tries to talk the model out of its role.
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
    Limits[Origin check, rate limits, spending caps] --> Generate["POST /"]
    Limits --> Interview["POST /interview and /panel"]
    Limits --> Check["POST /check"]
    Limits <--> Ledger[("Durable Object: spending totals")]
    Generate --> V2[Scanner and validator]
    Check --> Quotes[Quote verifier]
  end
  UI -- "tool + description or image" --> Limits
  UI -- "profiles + history + question" --> Limits
  UI -- "profile + interview notes" --> Limits
  Check --> Sonnet
  Quotes -- findings --> UI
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
| Rate limits instead of sign-in | Anyone can try it | Approximate, per Cloudflare location |
| Shared daily and monthly caps, plus a share per visitor | Bounds what a public demo can cost, and one address cannot spend it all | When a shared cap is used up, AI features stop for everyone; people behind one address share its allowance |
| Verify quotes in code | A model cannot put words in a customer's mouth | A right verdict with a paraphrased quote is shown as untested |
| Hash routing | Deep links work on GitHub Pages with no server rewrites | `#` in every URL |

## Testing

```sh
npm test               # unit and Worker tests (node:test)
npm run build
npm run test:e2e       # Playwright, with axe accessibility checks
npm run worker:check
npm audit
```

Unit tests cover validation, the event reader at every possible chunk split, the item scanner, Worker limits and failure paths, share-link abuse cases, the built-in examples, quote verification, the spending cap and every eval scorer. Browser tests cover all five tools, streaming, interviews, share links, errors and cancellation, image validation, mobile layouts, keyboard navigation, PDF downloads and WCAG 2.1 AA checks with axe. AI responses are mocked, so tests send nothing to Anthropic. Pushing `main` publishes only after unit tests, the build and browser tests pass.

Browser tests use installed Microsoft Edge on Windows and Playwright Chromium elsewhere (`npx playwright install --with-deps chromium` on Linux).

## Evaluating the AI

Unit tests prove the code handles a reply. The eval suite in [`evals/`](evals) asks whether the replies are any good, and whether a visitor can talk the model out of its role.

- **The prompt's rules, checked by code** ([`evals/scorers.js`](evals/scorers.js)): schema, word limits, age spread, vocabulary overlap between the three people, concrete details, banned marketing and hedging words, archetype order, and open rather than yes/no interview questions.
- **Fixed cases** ([`evals/cases.js`](evals/cases.js)): descriptions across all five tools, including thin, vague, non-English and hostile ones.
- **Prompt attacks on interviews:** instruction overrides, a fake developer message, forged history, requests for code or essays, prompt extraction, and instructions planted in a shared profile or in another participant's answer.
- **Group interview and reality check:** replies that stay in their own voice and react to each other, verbatim quotes, expected verdicts on notes written to support, contradict or miss the profile, and names kept out of everything but quotes.
- **A model as judge only where code cannot decide,** against a written rubric, with its reason stored next to the verdict.

Requests are built by the Worker's own functions, so the evals exercise the real prompts and models. Each result records the models, a hash of the prompts and the date.

```sh
npm run evals                                # free: scores the built-in samples and estimates a live run
npm run evals -- --live --max-usd 5          # calls the API; asks for your key at a hidden prompt
```

Options: `--only generation`, `interview`, `panel` or `check`, `--no-judge`, and `--judge-model <id>`. Before each call the runner checks that even the most expensive possible reply stays within `--max-usd`, and stops if not. Results are written to `evals/results/` as JSON and Markdown.

### Choosing between models and prompts

Pass or fail checks mostly tie, so a second mode asks which of two replies is better.

```sh
node evals/run.js --compare                            # free: checks the candidates and estimates the cost
node evals/run.js --compare --live --max-usd <limit>   # the estimate prints the limit to use
```

[`evals/candidates.js`](evals/candidates.js) lists setups to try against the live one: model, thinking, effort, output cap and prompt, all built by the Worker's own functions. Every candidate answers the same cases, streamed, so the report shows time to the first profile and to the finish beside tokens (thinking included) and cost. A judge then compares each candidate's reply with the live reply without knowing which is which, in random order, and may call it a tie. A candidate is only called better or worse when the wins and losses are too lopsided to be chance, which at this number of cases takes nearly a clean sweep.

Each reply is saved as it arrives, so running the command again continues a stopped run without paying twice. `evals/results/compare.md` holds the table and the judge's reasons, and `compare-outputs.md` every reply side by side. A live run uses `ANTHROPIC_API_KEY` if it is set, and otherwise asks for the key at a hidden prompt and does not save it. Prefer the prompt: setting the variable by hand in PowerShell saves the key to its history file.

Live runs call Anthropic directly, so the Worker's caps do not cover them.

No live results are published here yet. The concrete-detail and vocabulary-overlap checks are rough proxies, and a judge's verdict is one model's opinion: read the replies before trusting a score.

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

**The API Worker is deployed separately: deploy it whenever `worker.js`, `spend-ledger.js`, `wrangler.toml` or `shared/` changes.** Interviews, group interviews and reality checks need the current Worker; against an older one the site says they are not available yet, and generation still works. Log in with `npx wrangler login`, set the secret with `npx wrangler secret put ANTHROPIC_API_KEY`, then run:

```sh
npm run worker:check
npm run worker:deploy
```

`wrangler.toml` includes the eight rate-limiter bindings, the spend ledger and three limits in US dollars: `DAILY_BUDGET_USD` (2.00 per UTC day), `MONTHLY_BUDGET_USD` (20.00 per UTC month) and `VISITOR_DAILY_USD` (0.40 per visitor per day). `0` in any of them switches AI off. `preview_urls = false` matters: without it every old version stays reachable at its own address, holding the API key and only the limits it was written with. Each endpoint refuses to run if its bindings, the ledger or the API key are missing. The first deploy with the ledger creates its Durable Object, and Cloudflare does not allow rolling back to a version from before it. Production accepts only `https://arshamchabok.github.io`; other frontend hosts need a comma-separated `ALLOWED_ORIGINS` Worker variable. Local origins belong in `.dev.vars`.

## API and model cost

| Endpoint | Request | Reply | Model and output cap | Per minute (IP, overall) |
| --- | --- | --- | --- | --- |
| `POST /` | `{ tool, messages: [one user message] }` | JSON, or a stream of profiles | `claude-sonnet-5`, 3,400 to 4,400 tokens | 5, 30 |
| `POST /interview` | `{ tool, persona, description, history, question }` | Stream | `claude-haiku-5-5`, 320 tokens | 10, 60 |
| `POST /panel` | `{ tool, personas, description, history, question, answers? }` | Stream | `claude-haiku-5-5`, three calls of 240 tokens | 6, 30 |
| `POST /check` | `{ tool, persona, notes }` | JSON | `claude-sonnet-5`, 1,800 tokens | 4, 20 |

Input is capped too. Interviews allow 8 questions and group interviews 5 (counted from the history sent, so starting over resets them), with 300 characters per question and 6,000 per profile. Reality check notes are 20 to 6,000 characters.

Cost is controlled by disabling thinking, capping output, and holding generation to a JSON schema so a paid reply is less likely to be lost to broken JSON. The generation system prompt carries a `cache_control` breakpoint, which only takes effect on prompts long enough to be cached. If Anthropic rejects an optional tuning field, the Worker retries once without it. The caps bound what goes through this Worker; set a spend limit in the Anthropic console as well.

## Privacy and operational limits

- Inputs, results, conversations and pasted notes stay in page memory; application code does not persist or log them. The spend ledger stores the day's and month's totals, and the day's spending per visitor under a hash salted with a random value that is replaced daily; it stores no address. Generation, interviews and reality checks go through Cloudflare to Anthropic, and both providers have their own retention policies, linked from the Privacy page. The visitor's IP address is the rate-limit key and the input to that hash.
- Reality check notes may describe a real person. Remove names and contact details, and have permission to share them. The model is told not to repeat names outside quotes, which is not a guarantee.
- A share link contains the description and profiles, compressed but not encrypted.
- Photos up to 30 MB are resized on the visitor's device to a maximum edge of 1568 pixels and re-encoded, and at most 4 MB is accepted by the Worker. Visible private information remains visible. File names are not sent. For Deploy, the Worker opens the one linked page ([`shared/page.js`](shared/page.js)): public hostnames only, every redirect checked again, six seconds and 1 MB at most, before any AI cost. Queries and fragments are removed and embedded credentials rejected. Its text reaches the model as data. A page that cannot be read is an error, never a guess.
- CORS is not authentication. This is a public, anonymous service, and a higher-traffic release may need authenticated quotas or bot verification. See [Cloudflare's rate-limit documentation](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/).
- API errors are sanitised and responses are not cached. AI output is fictional and requires customer research to validate.
- Fonts are hosted locally. The PDF font is Noto Sans, under the SIL Open Font License in `public/fonts/OFL.txt`. It covers Latin, Greek and Cyrillic; other writing systems are not guaranteed in the PDF.
- Build output, dependencies, credentials and local Cloudflare metadata are ignored. Do not commit secrets.

Legacy `about.html` and `clothing.html` links redirect to the current routes.
