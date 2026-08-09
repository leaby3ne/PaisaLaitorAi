# Technical Report — "Habla Real" Review

**Date:** August 8, 2026
**Project:** Habla Real — English → Colombian Spanish translator across three registers (Textbook / Paisa / Nea)
**Analysis baseline:** commit `f9fc919` (branch `main`, clean tree)
**Spanish version:** [reporte-tecnico-2026-08-08.md](reporte-tecnico-2026-08-08.md)

This document turns the 8 improvement opportunities identified in the meeting into findings anchored in the actual code, each with a verified root cause, a technical proposal, an effort estimate, and a priority. Every `file:line` reference was checked against `f9fc919`.

---

## 1. Executive summary

| # | Opportunity | Area | Effort | Priority |
|---|---|---|---|---|
| 1 | Reduce API calls + stream Gemini responses | Backend / performance | 0.5–4 days | 🟠 Medium-High (partial) |
| 2 | Real-time (as-you-type) translation | Product / cost | 2–3 days | ⚪ Product decision |
| 3 | Parametrize the speech-to-text model | Backend / configuration | 1 day | 🟠 Medium-High |
| 4 | Optimize the mobile experience | Frontend / CSS | 1–2 days | 🟠 Medium-High |
| 5 | Stop exposing technical errors + log to the server | Security / UX | 4–6 h | 🔴 High |
| 6 | Bug: input box changes width | Frontend / CSS | 15 min | 🔴 High |
| 7 | Bug: carousel arrows don't respond to clicks | Frontend | 1–2 h | 🔴 High |
| 8 | Ephemeral history + "starred" (future feature) | Frontend / data | 1–2 days | 🟢 Low |
| 9 | Monetization options | Product / business | — | ⚪ Exploratory |
| 10 | Per-request cost instrumentation | Backend / observability | 1 day | 🔴 High |

> Items 1–8 came out of the review meeting. Item 9 was added afterwards, as an exploratory business-model discussion. Item 10 **nobody asked for**: it surfaced while analyzing item 9 and turned out to be a prerequisite that stands on its own.

**Four takeaways worth reading before the rest:**

1. **Both bugs (6 and 7) have a confirmed root cause and are cheap to fix.** #6 is two lines of CSS. #7 is not a broken arrow: **the arrows don't exist** — they are decorative pseudo-elements with `pointer-events: none`, and there is no scroll logic anywhere in the frontend.

2. **Item 5 is the only one with a security implication.** Today the providers' raw error bodies (including API key prefixes) reach the browser verbatim. We also found, outside the meeting's scope, that **the Gemini API key travels in the query string** of every request.

3. **Item 1 should be tackled in the reverse of the order stated.** Reducing calls (cheap, no conflicts, brings the worst case back inside the budget `AGENTS.md` sets) comes before streaming. And **token-level streaming must be explicitly ruled out** — it violates two non-negotiable project constraints. There is an alternative that delivers the same sense of speed without violating any of them.

4. **Nothing about real cost is measured today, and that blocks more than it appears to.** `TranslateLogPayload` records no tokens and no call counts, and the code **throws away the `usageMetadata` Gemini already returns on every response**. Worse: the cache-hit path returns before logging, so **the cache hit rate itself is unmeasurable**. Without this you cannot set any price (item 9) — but you also cannot confirm item 1's blocking check, evidence B1, or quantify B2/B3. That is why item 10 sits in Wave 1 and **does not hang off the decision to monetize**.

---

## 2. Current state of the system

Architecture verified by reading the code. `README.md` is partially out of date (it describes a pipeline layout predating commit `c02f2ca` and a Vercel-only deployment).

**Structure.** Informal monorepo: `backend/` and `frontend/` are two independent npm projects; there is no root `package.json` (only a stub `package-lock.json`).

**Backend** — Express 5 ([app.ts:7](../backend/src/app.ts#L7)), Node ≥20, ESM. Five endpoints in total:

| Method | Path | File |
|---|---|---|
| GET | `/` | [app.ts:17](../backend/src/app.ts#L17) |
| GET | `/health` | [app.ts:24](../backend/src/app.ts#L24) |
| POST | `/api/translate` | [routes/translate.ts](../backend/src/routes/translate.ts) |
| POST | `/api/transcribe` | [routes/transcribe.ts](../backend/src/routes/transcribe.ts) |
| POST | `/api/tts` | [routes/tts.ts](../backend/src/routes/tts.ts) |

**LLM** — Gemini via raw `fetch` to `generativelanguage.googleapis.com/v1beta/…:generateContent` ([gemini.ts:54](../backend/src/llm/gemini.ts#L54)). Structured output forced with `responseSchema`. **No streaming.** Models: `GEMINI_MODEL ?? 'gemini-2.5-flash'` and `GEMINI_MODEL_FAST ?? 'gemini-3.5-flash-lite'` ([gemini.ts:4,13](../backend/src/llm/gemini.ts#L4-L13)). Note: the `@google/genai` SDK is a declared dependency but is **never imported**.

**Pipeline** ([pipeline/index.ts:8-50](../backend/src/pipeline/index.ts#L8-L50)):

```
cache → retrieveExamples (local, deterministic)
      → extractIntentAndGenerateTiers   (1 LLM call)
      → validateTiers                   (1 fast-model call + 0–3 parallel repairs)
      → log → cache
```

→ **2 calls on the happy path, up to 5 in the worst case.**

**STT** — Whisper via raw `fetch`; `'whisper-1'` is **hardcoded** ([transcribe.ts:26](../backend/src/routes/transcribe.ts#L26)).
**TTS** — ElevenLabs via raw `fetch`, with an in-memory audio cache.

**Persistence** — **none.** Two in-process `Map`s ([cache/index.ts](../backend/src/cache/index.ts)), FIFO eviction, caps 500/300. No database, no session, no user, no auth.

**Frontend** — React 19 + Vite 6. **No Tailwind**: a single 1209-line [styles.css](../frontend/src/styles.css). No router, no state manager, **no `localStorage`**. All screen logic lives in [App.tsx](../frontend/src/App.tsx) (483 lines).

**Quality** — **no ESLint, no Prettier, no tests, no CI/CD.** The only things that exist are two eval runners requiring live API keys (`backend/eval/run-eval.ts`, `run-smoke.ts`). `backend/tsconfig.json` has `strict: false`; the frontend has `strict: true`.

**Deployment** — three targets configured simultaneously: Vercel frontend, Vercel backend (`backend/vercel.json`), and Render backend (`render.yaml`). `backend/DEPLOYMENT.md` warns that Vercel Hobby's ~10 s timeout is tight for a multi-LLM-call pipeline.

---

## 3. Detailed findings

### 1. Reduce API calls + stream the Gemini response

#### Current state

`runTranslationPipeline` spends **2 calls on the happy path and up to 5 in the worst case**. `AGENTS.md` §"Pipeline call budget" targets **2–3**, so the worst case is currently **over budget**.

There is no streaming: [gemini.ts:54](../backend/src/llm/gemini.ts#L54) calls `:generateContent` (not `:streamGenerateContent`) and awaits the full `response.json()`. The frontend shows a **fake** "Generating / Building translated cards" card for the entire round trip ([App.tsx:302-324](../frontend/src/App.tsx#L302-L324)).

#### ⚠️ Blocking check before touching anything

`getFastGeminiModel()` defaults to `'gemini-3.5-flash-lite'` ([gemini.ts:13](../backend/src/llm/gemini.ts#L13)) — an id worth confirming against the official model table. If it does not resolve, `llmValidationIssues` **swallows the exception and returns `[]`**:

```ts
// backend/src/pipeline/validate.ts:273-275
  } catch {
    return [];
  }
```

In other words: the LLM validation pass may **already be a no-op that still costs a round trip**, never producing an `llm:meaning_drift`, and never triggering a repair. If so, the "validator step" required by `AGENTS.md` constraint 1 is deterministic-only in production.

**First step, 30 minutes:** log the error at `validate.ts:274` instead of swallowing it, and confirm the model id. **Every number below depends on that answer.**

#### Proposal A — streaming that does not violate the project's constraints

**Token-level streaming is ruled out**, and it's worth writing down so it isn't re-proposed later as an "improvement":

- Showing partial tokens **is** serving a raw LLM sample to the user → conflicts with `AGENTS.md` constraint 1 ("Never let one raw LLM sample become user-facing output").
- `responseSchema` guarantees the **complete** response is valid; it guarantees nothing about a prefix. Rendering progressively requires parsing incomplete JSON → conflicts with the style rule "No free-text parsing of model responses anywhere in the pipeline".
- It also breaks `generateStructuredGeminiJson`'s retry: you cannot retry a stream you have already painted.
- And the gain is smaller than it looks: the combined call emits `intent` first (schema order at [intent-and-tiers.ts:33-83](../backend/src/pipeline/intent-and-tiers.ts#L33-L83)), so the first ~120 tokens are fields the user never sees.

**Instead: stream pipeline events, as NDJSON over POST.**

- **New endpoint `POST /api/translate/stream`**, alongside the existing one. **`POST /api/translate` is not touched** — it remains the contract for the evals, for Vercel, and as the frontend's automatic fallback.
- **NDJSON, not SSE.** `EventSource` only does GET (and there is a JSON body here), and its auto-reconnect would **re-run the pipeline and re-bill 2–5 Gemini calls**. WebSocket is out for being stateful.
- A `PipelineEvent` discriminated union with an invariant that carries the design's weight: **`TierResult` appears in exactly one event type, named `tier_settled`**. There is no `tier_partial` and no `settled: boolean` flag — the name *is* the lock, and adding provisional text would require adding a new union member, which is a reviewable act. Reinforced at runtime by a `guardEmitter` enforcing exactly-once and that `done` is never emitted with fewer than 3 settled tiers.
- **[gemini.ts](../backend/src/llm/gemini.ts) does not change for streaming.** That is the key result: the file enforcing `responseSchema` and the 429-aware retry stays intact.
- Additive signature: `runTranslationPipeline(input, situationId, options = {})`. **Neither eval runner requires any change.**
- Infrastructure: **Render is the streaming target**; Vercel keeps the buffered endpoint (the function duration cap cannot be worked around). Headers `X-Accel-Buffering: no` + `Cache-Control: no-transform` + `flushHeaders()`, plus a `ping` heartbeat every 15 s against the proxy's idle timeout. The Vite proxy **needs no changes** (it does not buffer), but verify once with `curl -N`.
- **Progressive per-tier reveal**, free within the same design: release already-validated tiers while the others are being repaired. ⚠️ **Watch the cross-tier dependency**: the paisa↔nea lexical overlap check ([validate.ts:194](../backend/src/pipeline/validate.ts#L194)) is cross-tier, so **nea cannot be released early while paisa is under repair**, and vice versa. Textbook always can.
- On the frontend the change is minimal: one line in the existing card, `Building translated cards` → `{progress ?? 'Building translated cards'}`. **`TierCard` is not modified** — it only ever receives settled `TierResult`s, so it structurally cannot render unvalidated text.

**The honest gain.** On the clean path the user does **not** see the text sooner; what they gain is a truthful narration ("Finding real examples" → "Writing three registers" → "Checking tone and slang") instead of a spinner that lies. The measurable win is on the repair path: **clean tiers land 2–4 s earlier**.

#### Proposal B — actually reducing calls

| Change | Happy path | Worst case | `AGENTS.md` |
|---|---|---|---|
| Today | 2 | 5 | ❌ over budget in the worst case |
| **B2** — batch the 0–3 repairs into **one** call with a dynamic `responseSchema` | 2 | **3** | ✅ no conflict |
| **B3** — single-flight + key normalization + seed cache | **0** on repeats/seeded | 3 | ✅ no conflict |
| **B1** — skip the LLM validator when deterministic checks come back clean | **1** | 3 | ⚠️ requires an amendment |

**B2 — batch repairs.** Beyond the call savings, it cuts ~65 % of input tokens on that path: `repairTier` currently sends the **full** `JSON.stringify(payload.retrieved)` ([validate.ts:350](../backend/src/pipeline/validate.ts#L350)), unlike the generation call which projects examples down to 7 fields ([intent-and-tiers.ts:230-240](../backend/src/pipeline/intent-and-tiers.ts#L230-L240)). Three repairs = 3× the full payload. Latency is roughly neutral (they already ran in parallel).

**B3a — single-flight.** Today the cache is only written *after* the pipeline completes ([index.ts:48](../backend/src/pipeline/index.ts#L48)), so two identical concurrent requests run the pipeline twice. A `Map<string, Promise<…>>` eliminates that. It applies immediately to the eval runners, which use `Promise.all` over all cases.

**B3b — key normalization.** `makeTranslationCacheKey` does `input.trim().toLowerCase()`; adding whitespace collapsing and trailing-punctuation stripping is one line and improves hit rate for free.

**B3c — seed cache.** Precompute the phrases in `eval/cases.json` at build time into a `seed.json` loaded at startup. **It survives cold starts without adding infrastructure** — which matters because `AGENTS.md` forbids Redis and any distributed cache. For a live demo it covers exactly the phrases that will be typed on stage at **zero LLM calls**. It is the highest-leverage item per unit of effort in this whole report.

**B1 — ⚠️ conflicts with constraint 1** of `AGENTS.md`: *"Every generation pass goes through the deterministic checks **and the validator step** before rendering."* **Do not implement it silently.** If proposed, do it as a bounded, defensible amendment: skip the validator only when deterministic checks are clean **AND** `contextConfidence === 'high'` **AND** `situationId ∉ {casa, perros}` (the two situations constraint 4 explicitly guardrails). Before that, measure `p_clean` over `eval/cases.json` — the instrumentation **already exists**: `deterministicIssues` is in `TranslateLogPayload` ([index.ts:34](../backend/src/pipeline/index.ts#L34)).

**A conflict-free optimization available today.** The validator prompt sends the full `JSON.stringify(tiers)` ([validate.ts:252](../backend/src/pipeline/validate.ts#L252)), including `explanation`, `appropriateWhen`, and `avoidWhen`. For `meaning_drift` / `risky_for_context` verdicts only the translations matter → **~60 % fewer input tokens, zero behavior change**.

#### Recommendation

**B2 + B3 first** (they bring the worst case into budget without touching any constraint), then streaming, and **B1 only with eval evidence and an explicit amendment**.

**Effort:** B2 ~0.5 day · B3 ~1 day · streaming ~2–3 days. **Priority:** High for B2/B3, Medium for streaming.

---

### 2. Real-time (Google-Translate-style) translation + cost analysis

#### Honest assessment: full as-you-type is not coherent for this product

Four reasons, all grounded in this codebase rather than in general principles:

1. **Intent extraction needs a complete speech act.** `"are you still"` has no `speechAct`; `"are you still coming?"` does. And `AGENTS.md` constraint 5 establishes that the situation object is a **hard** input to generation and validation, not a hint. On prefixes you would generate against garbage intent, the validator would correctly flag it, and repairs would fire: **you would burn the most calls on the least useful prefixes.**

2. **Retrieval degenerates on short prefixes.** `scoreMatch` ([retrieval.ts:66-79](../backend/src/corpus/retrieval.ts#L66-L79)) tokenizes and drops `ENGLISH_STOPWORDS`. In `"are you still"` all three are stopwords → score 0 → the ranking collapses to `relationshipWeight + stakesWeight`, i.e. an effectively unfiltered pool. Constraint 3 ("grounded, not freeform") fails in practice, not just in theory.

3. **The Nea tier carries real social risk.** Flashing a half-formed, identity-marked, potentially crude line at someone mid-keystroke — with its `avoid_when` guidance still being written — is precisely the failure mode constraint 1 exists to prevent.

4. **Google Translate can do this because it is compositional.** Word-alignment machine translation degrades gracefully on prefixes. Intent extraction plus corpus-grounded register generation does not: it degrades into confident nonsense.

#### Proposal: a labeled, flag-gated Textbook-only preview

`POST /api/translate/preview` → new `backend/src/pipeline/preview.ts`:

```ts
export async function previewTextbook(
  input: string,
  situationId: SituationId,
  signal?: AbortSignal,
): Promise<{ translation: string } | null>
```

**One** fast-model call. No intent, no retrieval, no grounding, no LLM validation. It runs **only** the deterministic textbook checks (`TEXTBOOK_INFORMAL_MARKERS` + non-empty) and returns `null` on failure — **better to show nothing than to show something wrong**. No TTS button, no copy affordance, and visually distinct from the settled cards. Flag `ENABLE_PREVIEW`, **default `false`**.

⚠️ **Conflicts with `AGENTS.md` constraint 1**: this is a generation pass reaching the user without the validator step. The carve-out argument: it is a *labeled preview* of the neutral tier only, never Paisa or Nea; it does not touch constraint 3, because Textbook is by definition ungrounded neutral Spanish ([intent-and-tiers.ts:285](../backend/src/pipeline/intent-and-tiers.ts#L285) already forces `usedLexicon: []`). **This must be surfaced and approved explicitly, not slipped in.**

#### Cost control

- **550 ms inactivity debounce** (not a fixed interval) — above the median inter-keystroke gap for prose (~150–250 ms), so a fluent typist produces one request per natural pause rather than one per word.
- **A gate on top of the debounce**: fire only if there are `≥3` words **AND** (word count changed since the last fire **OR** the text ends in `.?!`) **AND** `≤200` characters. The word-count gate is what kills the `"comi"→"comin"→"coming"` sequence and is **the single biggest cost lever in the design**.
- **`AbortController`**: ⚠️ aborting on the client does **not** stop the Gemini bill. The `signal` must thread through `route → previewTextbook → generateStructuredGeminiJson → fetch`. And — critically — it must be treated as **non-retryable** alongside 429 at [gemini.ts:115-131](../backend/src/llm/gemini.ts#L115-L131), or the retry loop re-fires the request you just cancelled.
- **A separate preview cache** (cap ~200). If it shares the translation cache's 500 slots, as-you-type will **evict every real translation within a minute**.

#### Cost model

Variables to fill in with official pricing — **this report does not invent them**:

```
R_req     = WPM / W_gate                            preview requests per minute of active typing
C_min     = R_req × (1 − H) × (N_in·P_in + N_out·P_out)
C_session = T_active × C_min + C_submit
C_submit  = K_calls × (N_in_full·P_in + N_out_full·P_out),   K ∈ [2, 5]
```

| Variable | Estimated value |
|---|---|
| `N_in` / `N_out` (preview) | ≈150–250 / ≈20–40 tokens |
| `N_in_full` / `N_out_full` (combined call) | ≈1500–2500 / ≈250 tokens |
| `H` (cache + coalescing hit rate) | 0.3–0.5 realistically |
| `P_in` / `P_out` | **look up at** https://ai.google.dev/gemini-api/docs/pricing |

**Orders of magnitude** with `WPM=40`, `W_gate=3`, `H=0.4`, ~15 s of typing per phrase → ~2 preview calls per translated phrase:

- **Call count: ≈2× more per translated phrase** (2 → 4).
- **Token-weighted cost: ≈1.1×**, because previews are ~10× smaller and run on the fast model.
- Degraded case (no word gate, `H=0`, hesitant typist at ~25 req/min): **≈4× calls, ≈1.3× cost**.

**⚠️ The real risk is rate limits, not money.** [gemini.ts:101-103](../backend/src/llm/gemini.ts#L101-L103) rethrows on 429 **with no backoff, by explicit design**. Twenty people typing simultaneously at 13 req/min = **260 RPM**, and the 429 arrives mid-demo. Mitigation: a per-IP token bucket on the preview route (~20 req / 10 s, no new dependencies). Limits at https://ai.google.dev/gemini-api/docs/rate-limits.

**Effort:** ~2–3 days. **Priority: Low.** It is the proposal with the worst value/risk ratio and the one that clashes most with the product's design. Recommendation: document it, implement it behind a disabled flag, or consciously drop it.

---

### 3. Parametrize the speech-to-text model

#### Current state

`backend/src/routes/transcribe.ts` has **the model and the provider fully hardcoded**: the literal `'whisper-1'` at [line 26](../backend/src/routes/transcribe.ts#L26) and the OpenAI URL at [line 28](../backend/src/routes/transcribe.ts#L28). **Only the key is configurable** ([line 14](../backend/src/routes/transcribe.ts#L14)). No `STT_*` variable exists anywhere in the repo. Additional note: `multer` ([line 5](../backend/src/routes/transcribe.ts#L5)) configures neither `limits` nor `fileFilter` — a file of any size and type is accepted.

#### Proposal — new `backend/src/stt/` module

```ts
// backend/src/stt/types.ts
export interface STTProvider {
  readonly id: string;
  isConfigured(): boolean;
  transcribe(request: STTRequest): Promise<STTResult>;
}
```

- **`backend/src/stt/openai-compatible.ts`** — `createOpenAiCompatibleProvider({ id, baseUrl, apiKey, model })`, POSTing multipart to `${baseUrl}/audio/transcriptions`. **This single file covers OpenAI, Groq, and every local whisper server**, because they all expose exactly that route. The 3-attempt retry logic currently living in `transcribe.ts:22-53` moves here unchanged.
- **`backend/src/stt/index.ts`** — `getSttProvider()`, a registry keyed on `STT_PROVIDER` with lazy construction and a clear error when unconfigured.
- The route shrinks to ~25 lines: multer → validate file present → `getSttProvider().transcribe(…)` → respond. Plus a structured log following the repo's existing convention: `console.log(JSON.stringify({ event: 'stt', provider, model, ms, ok }))`.

**New variables:** `STT_PROVIDER` (`openai|groq|local|gemini`, **default `openai`** to preserve today's behavior exactly), `STT_MODEL`, `STT_BASE_URL`, `STT_TIMEOUT_MS`, `GROQ_API_KEY`, `STT_LOCAL_API_KEY`. Also update `backend/.env.example`, `render.yaml`, and `backend/DEPLOYMENT.md`.

#### Free options evaluated

| Option | Verdict | Real tradeoffs |
|---|---|---|
| **Groq `whisper-large-v3-turbo`** | ✅ **Recommended for demo and testing** | Generous free tier, often sub-second (much faster than `whisper-1`), OpenAI-compatible base URL → **zero code beyond one registry entry**. Third-party dependency; the free tier can rate-limit. |
| **faster-whisper behind an OpenAI-compatible server** (`speaches` or `whisper-asr-webservice` in Docker) | ✅ **Recommended as the free/local option** | **Node never touches Python** — it just fetches an HTTP endpoint. The total change is `STT_PROVIDER=local` + `STT_BASE_URL`. Requires Docker and a 1–3 GB model; on CPU with `small` expect ~1–3× realtime (a 5 s clip → 3–8 s): fine for dev, too slow for a live demo without a GPU. ⚠️ **Verify the image ships `ffmpeg`**: the frontend sends `audio/webm` from `MediaRecorder` ([App.tsx:145](../frontend/src/App.tsx#L145)) and decoding Opus needs it. |
| **whisper.cpp in-process** | ❌ Not recommended | Node would need a native addon (build toolchain, and it either blocks the event loop or requires a worker thread), or spawning the binary while writing temp files and shelling out to ffmpeg for webm→wav — a sidecar in disguise with worse ergonomics than the option above. Its `whisper-server` exposes `/inference`, not `/v1/audio/transcriptions`, so it would need a path override. |
| **Browser Web Speech API** | ⚠️ **Conflicts with `AGENTS.md`** | §Repo layout states the frontend *"should never call Whisper/ElevenLabs/the LLM directly"*. Chrome ships audio to Google's servers from the browser: the *letter* of the rule is about keys (Web Speech needs none), but the *spirit* — the server owns all provider integration, in one place to swap, observe, and log — is violated, and the server-side transcript log is lost. Chrome/Edge/Safari only. **It is also structurally incompatible with the current UI**: it is live-mic-only and cannot process a recorded `Blob` — adopting it means rewriting the entire `MediaRecorder` flow at [App.tsx:119-173](../frontend/src/App.tsx#L119-L173). |
| **Gemini as STT** | 🔸 No-new-credential option | The key is already on hand. Requires extending `GeminiStructuredJsonRequest` to accept `inlineData` parts (it currently only sends `parts: [{ text }]`, [gemini.ts:65-69](../backend/src/llm/gemini.ts#L65-L69)) and a `{transcript: string}` schema to satisfy the structured-output rule. |

**Effort:** ~1 day. **Priority: Medium-High.** This is **the most independent item of all** — zero risk to the pipeline, it unblocks free local development, and it is therefore the best candidate to start with.

---

### 4. Optimize the mobile experience

#### Current state

The baseline is better than expected: the `<meta viewport>` is correct ([index.html:5](../frontend/index.html#L5)) and the layout uses `clamp()` heavily plus `env(safe-area-inset-*)`. But **only three media queries exist** in the entire app (`styles.css:917`, `:937`, `:1204`), plus one for `prefers-reduced-motion`.

Concrete problems:

| Location | Value | Risk |
|---|---|---|
| `styles.css:1087`, `:20`, `:34`, `:177`, `:918-926` | `100vh` in 5 places | Classic mobile URL-bar overflow — `dvh` is missing |
| `styles.css:424-426` `.situation-card` | `flex: 0 0 calc((100% - 40px)/2)` + `min-width: 148px` | At 320 px the `min-width` wins and the cards overflow the intended 2-up |
| `styles.css:426` | fixed `min-height: 124px` | Long Spanish labels get clipped |
| `styles.css:762-770` mic button | `76×76px` + `5px` border | ~200 px of fixed width in the actions row |
| `styles.css:739-750` | fixed `56×56px` buttons | `1fr auto 1fr` grid — tight at 320 px |
| `styles.css:704` `.reference-wave` | `min-height: 156px` | Eats vertical space on short phones |
| `styles.css:277` `.mode-switch` | `min-width: 184px` | With the `clamp(1.65rem, 7vw, 3.1rem)` heading it forces a wrap at ~360 px |
| `styles.css:368-380` pseudo-arrows | `top: 94px`, `left/right: -20px` | Magic offset that misaligns the moment the heading wraps (`.mode-header` has `flex-wrap: wrap`) — see item 7 |
| `styles.css:19` | `body { min-width: 320px }` | Horizontal scroll below 320 px |

Additionally, `backdrop-filter: blur(20px)` appears in 5 places (expensive on low-end devices), and there is no dark-mode support (`color-scheme: light`).

#### Proposal

Incremental work, **not a redesign**:

1. `100vh` → `100dvh` with a fallback (5 places) — **biggest win for the least effort**.
2. Audit at 320 / 360 / 390 / 414 px; adjust `.situation-card`'s `min-width`/`min-height` to go 1-up below ~360 px.
3. Replace fixed heights with `min-height` + `clamp()` in the recording area.
4. Reduce the `blur` on low-end devices or scope it with `@media (prefers-reduced-transparency)`.
5. Verify touch targets are ≥44×44 px.

**Effort:** ~1–2 days. **Priority: Medium-High.**
**Sequencing note:** items 6 and 7 touch exactly the same CSS — group them with this one into a single work wave.

---

### 5. Stop exposing technical errors to users + log from the frontend

#### Current state — leak chain confirmed

The message from the meeting's screenshot — `Whisper transcription failed (401): { "error": { "message": "Incorrect API key provided: sk-proj-…" } }` — reaches the browser through this chain, **with no sanitization at any point**:

1. [transcribe.ts:55](../backend/src/routes/transcribe.ts#L55) interpolates the provider's **raw body** into the `Error`:
   ```ts
   throw new Error(`Whisper transcription failed (${lastStatus}): ${lastBody}`);
   ```
   (401 is not 5xx, so `isTransientStatus` breaks the retry at [line 50](../backend/src/routes/transcribe.ts#L50))
2. [transcribe.ts:71-73](../backend/src/routes/transcribe.ts#L71-L73) — `next(error)`
3. [app.ts:32-38](../backend/src/app.ts#L32-L38) — the **only** error middleware: returns `error.message` **verbatim** and **always HTTP 500**, regardless of the real upstream status
4. [api.ts:17-24](../frontend/src/lib/api.ts#L17-L24) — `parseErrorMessage` returns `body.message` as-is
5. [App.tsx:161](../frontend/src/App.tsx#L161) — `setError(caughtError.message)` → `<ErrorBanner>` ([App.tsx:343](../frontend/src/App.tsx#L343) and [:449](../frontend/src/App.tsx#L449))

`ErrorBanner.tsx` is a 7-line component that paints the string unfiltered.

**The same leak exists for the other two providers**: ElevenLabs (`tts.ts:46-49`) and Gemini (`gemini.ts:79-82`).

#### Impact

- **Security** — API key prefixes and provider infrastructure details reach the client.
- **Diagnosis** — because everything flattens to HTTP 500, the frontend **cannot distinguish** "invalid key" from "rate limited" from "invalid input". No retry logic or differentiated messaging is possible today.
- **UX** — the user sees a provider stack trace.

#### Proposal — two independent halves

**Half A — stop leaking (backend).** Introduce an `AppError` carrying `{ statusCode, code, publicMessage, cause }`. Routes throw `AppError` with a stable `code` (`stt_unavailable`, `rate_limited`, `invalid_request`, …) and store the provider body in `cause`, **never in `publicMessage`**. Rewrite the middleware at `app.ts:32-38` to respond `{ error: code, message: publicMessage, requestId }` with the correct status (401 / 429 / 502 …), and `console.error` the full detail **server-side**. Add the 404 handler that does not exist today while you're there.

**Half B — friendly message + frontend logging.** In `frontend/src/lib/api.ts`, map `code` → friendly copy, with the fallback **`"Oh! Something went wrong. Try later."`** for unknown codes. Add `POST /api/log` receiving frontend errors (`{ level, code, message, requestId, userAgent, context }`) and emitting them as one JSON line to stdout, reusing the pattern already in [logging.ts:3-11](../backend/src/logging.ts#L3-L11). Show the `requestId` in small type inside the `ErrorBanner` so support tickets can be correlated with logs.

⚠️ **To confirm with the team.** `AGENTS.md` §"Explicitly out of scope" excludes *"formal observability/analytics infra"*. An `/api/log` endpoint that only does a structured `console.log` is **not** observability infrastructure and matches what `logging.ts` already does — but it should be approved explicitly before implementation.

⚠️ **Additional security finding (outside the meeting's scope, but related).** The Gemini API key travels in the URL's **query string** ([gemini.ts:54](../backend/src/llm/gemini.ts#L54)), not in a header. Any log, proxy, or network tool capturing the request URL exposes the key. **Recommendation: move to the `x-goog-api-key` header.** It's 15 minutes.

**Effort:** ~4–6 h (A: 2–3 h · B: 2–3 h). **Priority: High** — the only meeting item with a security implication.

---

### 6. Bug — the input box changes width before and after translation

#### Root cause ✅ confirmed

There are **two separate copies** of the input block, in different `AnimatePresence` branches with different `key`s, so React unmounts one and mounts the other — they never share a DOM node:

- **Pre-translation**: [App.tsx:276-298](../frontend/src/App.tsx#L276-L298) — `class="input-card text-input-card"`, inside `.translate-screen`
- **Post-translation**: [App.tsx:420-442](../frontend/src/App.tsx#L420-L442) — `class="input-card text-input-card compact"`, inside `.results-screen`

**The width is not set by the card but by the screen container**, at [styles.css:917-935](../frontend/src/styles.css#L917-L935):

```css
@media (min-width: 900px) {
  .translate-screen { max-width: 760px; }
  .results-screen   { max-width: 860px; }
}
```

The `textarea` is always `width: 100%` (`styles.css:308`), so it inflates by **exactly 100 px** when moving to results. The height changes too: `min-height: 190px` → `126px` under `.compact` (`styles.css:307-309` and `:327-329`).

**It only manifests at viewports ≥900 px.** Below that, both screens are `min(100%, 1120px)` (`styles.css:176`) and identical — which is why it isn't visible on mobile.

#### Proposal

Homologate to a single value: use `860px` in both rules, or — cleaner — move the `max-width` up to `.screen` and delete the two specific rules.

Two checks before closing it out:
- Is the `190px → 126px` height jump intentional in the design? If so, keep it and document it; if not, homologate that too.
- Secondary contributor: the `scale: 0.98 → 1` transitions on both branches ([App.tsx:279-282](../frontend/src/App.tsx#L279-L282) and [:423-426](../frontend/src/App.tsx#L423-L426)) make the swap read as a "resize" even once the widths match.

**Effort:** ~15 min (1–2 lines of CSS). **Priority: High** — near-zero cost, visible defect.

---

### 7. Bug — the Situation/Context carousel arrow does nothing on click

#### Root cause ✅ confirmed — the arrow isn't broken: **the arrows don't exist**

Two things *look* like arrows, and **neither is clickable**:

**(a) The heading chevrons** sit inside a non-interactive `<span>`, with no handler and marked `aria-hidden` ([App.tsx:329-337](../frontend/src/App.tsx#L329-L337)). They only animate via `@keyframes hint-slide`.

**(b) The round pills flanking the carousel** — the ones the user is clicking — are **CSS pseudo-elements** with an explicit `pointer-events: none` ([styles.css:368-394](../frontend/src/styles.css#L368-L394)):

```css
.situation-section::before,
.situation-section::after {
  content: "";
  width: 34px; height: 52px;
  position: absolute; top: 94px;
  pointer-events: none;   /* ← clicks pass straight through */
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.78);
}
```

A pseudo-element **is not a DOM node**: it cannot receive a click event even if that rule were removed.

**(c) No scroll logic exists anywhere in the frontend.** [SituationChips.tsx:60-82](../frontend/src/components/SituationChips.tsx#L60-L82) renders a plain flex row; its only `onClick` selects the option, never scrolls. A grep for `scrollBy|scrollTo|scrollLeft|scrollIntoView` across `frontend/src` returns **zero results**, and there is no `ref` on the scrollable container.

**Why it went unnoticed:** the container **is** scrollable (`overflow-x: auto` + `scroll-snap-type: x mandatory`, `styles.css:396-405`), so **drag/swipe works perfectly and only clicking does nothing** — the touch flow never exposes it.

#### Proposal — replace the pseudo-elements with real buttons

1. Delete the `.situation-section::before` / `::after` rules (`styles.css:368-394`).
2. Add two `<button type="button" class="slider-arrow …">` with `aria-label`, as **siblings** of `.situation-slider` and **children** of `.situation-section` (which is already `position: relative`, `styles.css:334`).
   > ⚠️ **They cannot go inside `.situation-slider`**: it has a `-webkit-mask-image` fading 34 px at each edge (`styles.css:403-404`), which would make them visually disappear.
3. Add a `ref` to the slider in `SituationChips.tsx` and `onClick={() => ref.current?.scrollBy({ left: ±delta, behavior: 'smooth' })}`, with `delta` = one card width + gap.
4. Disable/dim each arrow at the extremes, based on `scrollLeft` and `scrollWidth - clientWidth`.
5. Replace the magic `top: 94px` positioning — it misaligns the moment the heading wraps, and `.mode-header` has `flex-wrap: wrap` (`styles.css:264`).

**Effort:** ~1–2 h. **Priority: High** — broken, visible functionality. **Bonus:** it is also an accessibility fix, since the carousel is currently not keyboard-operable at all.

---

### 8. Future feature — ephemeral history (30–90 days) + "starred" flag

#### Current state — there is nothing to build on

- **No backend persistence**: zero DB drivers. Only two in-process `Map`s ([cache/index.ts](../backend/src/cache/index.ts)) with FIFO eviction, wiped on every restart, not shared across Render instances, and **useless on Vercel serverless** (every cold start is a fresh process).
- **No user or session concept** anywhere: no auth, no cookies, no user ID on any request.
- **No frontend persistence**: zero `localStorage` / `sessionStorage` / `IndexedDB` in `frontend/src`.
- The `results` state holds **only the most recent result** and is overwritten on every translation ([App.tsx:69](../frontend/src/App.tsx#L69)).
- ⚠️ **The current data model is not sufficient.** `TranslateResponseBody` ([types.ts:24-27](../frontend/src/lib/types.ts#L24-L27)) is just `{ tiers, lowConfidence }` — it **does not include the original phrase, the situation, a timestamp, or an id**. The phrase only lives in the `input` state, which is also overwritten on every transcription ([App.tsx:152](../frontend/src/App.tsx#L152)).

#### Proposal — two phases

**Phase 1 (local, no backend).** History in `localStorage`, per-device scope:

- New type `HistoryEntry = { id, input, situationId, tiers, lowConfidence, createdAt, starred }` — note that it **adds fields nothing currently stores**.
- New `frontend/src/lib/storage.ts` + a `useTranslationHistory` hook.
- Insertion point: [App.tsx:69](../frontend/src/App.tsx#L69), right after `setResults(payload)`.
- Star toggle: [TierCard.tsx:38-52](../frontend/src/components/TierCard.tsx#L38-L52) (the header row that already holds the Play button), or at the history-entry level.
- Age-based purge at startup (30–90 days, configurable), with `starred` entries **exempt from the TTL**.

**Phase 2 (server-side, optional).** Requires deciding **identity**: without accounts, an anonymous `deviceId` in a cookie/localStorage is the minimum viable approach. It also requires a real database — which **collides head-on with `AGENTS.md`**, which declares "User accounts, auth" and any distributed cache out of scope, and explicitly asks to *"flag it rather than implementing it"*.

#### Recommendation

**Ship Phase 1 only.** It delivers ~90 % of the perceived value, needs no backend, violates no constraint, and is reversible. Phase 2 gets documented as a pending **product** decision, not an engineering one.

**Effort:** Phase 1 ~1–2 days. **Priority: Low** (it is explicitly a "future feature").

> **One exception worth doing early:** the data-model change. Adding `input` / `situationId` / `createdAt` to the result record is **cheap now and expensive to retrofit** later. It's worth doing even if the history feature is postponed.

---

### 9. Monetization options

> **Status: exploratory.** This section documents the analysis; it **adds no items to the action plan**. Charging money requires identity and user accounts, which `AGENTS.md` explicitly places out of scope — so everything here is post-hackathon roadmap, not committed work.

#### 9.1 The three cost axes are independent

This is the central finding, and it is what breaks both proposed models. Cost does not have a single axis:

| Axis | Where | Pricing basis | Triggered by |
|---|---|---|---|
| **Pipeline calls** | [pipeline/index.ts:8-50](../backend/src/pipeline/index.ts#L8-L50) | tokens | translating |
| **STT** | [routes/transcribe.ts](../backend/src/routes/transcribe.ts) | minute of audio | voice input |
| **TTS** | [routes/tts.ts](../backend/src/routes/tts.ts) | character (`text` ≤600, [tts.ts:9](../backend/src/routes/tts.ts#L9)) | **every Play press, per tier** |

⚠️ **Pipeline variance is ~3.7×, not 2.5×.** Call count is **not a cost proxy** here: of the two happy-path calls, one runs on the **fast** model with a short prompt; the three extra repair calls all run on the **main** model. And `repairTier` ([validate.ts:340-366](../backend/src/pipeline/validate.ts#L340-L366)) sends the **full, unprojected** `JSON.stringify(payload.retrieved)`, plus the entire sorted `allowedLexicon`, the intent, the current tier, the issues, and CSEP notes — **its prompt is plausibly larger than the generation prompt**. Add that `generateStructuredGeminiJson` retries on parse failure and **the discarded first response was already generated and billed** → multiplier `ρ = 1 + p_parsefail`.

#### 9.2 Unit-economics decomposition

Formulas with named variables. **This report does not invent prices**: look them up on the official [Gemini](https://ai.google.dev/gemini-api/docs/pricing), [OpenAI](https://openai.com/api/pricing), and [ElevenLabs](https://elevenlabs.io/pricing) pages.

```
C_text  = (1−H)·ρ·(C_gen + C_val + k·C_rep) + C_infra
C_voice = w·d + C_text
C_play  = (1−H_a)·e·n + C_infra
C_user  = S · [ C_text + v·w·d + λ·C_play ]
```

| Variable | Meaning |
|---|---|
| `k` | expected tiers repaired ∈ [0,3] |
| `ρ` | retry multiplier ∈ [1,2] |
| `H`, `H_a` | translation / audio cache hit rate |
| `w`, `d` | $/minute of STT, minutes of audio (**uncapped today**) |
| `e`, `n` | $/character of TTS, characters synthesized (≤600) |
| `S`, `v`, `λ` | translations/month, voice-input share, **plays per translation** |

⚠️ **Price at `H = H_a = 0`.** Both caches are in-process `Map`s, FIFO, wiped on restart and not shared across instances ([cache/index.ts:3-6](../backend/src/cache/index.ts#L3-L6)). Any realized `H` is **margin upside, never a pricing input**.

⚠️ **`e` is not a true unit price.** ElevenLabs sells plan quotas: marginal cost is ~0 until the quota, then it steps to overage. Model `e_eff = plan_cost / expected_chars` and treat overage as a cliff, not a slope.

#### 9.3 The text=1 / audio=2 ratio is inverted relative to real cost

The proposed ratio meters the **input** modality (mic vs keyboard) — the axis the user *notices*. It charges nothing for the **output** modality, which is the axis that *costs money*:

| Case | Charged | Real cost |
|---|---|---|
| Text in, plays all 3 tiers | **1 coin** | `C_text + 3·C_play` → up to **1800 synthesized characters**. This is **the worst-margin action in the product, billed at the floor price**. |
| Voice in, never presses Play | **2 coins** | `C_text + w·d`; for a 5-second clip, `w·d` is negligible. **Charged double for the cheaper action.** |

In both common cases the ratio runs opposite to cost. It is not defensible.

**Corrected billing units** — three distinct actions, on three distinct routes, against three distinct vendors, on three distinct pricing bases:

| Action | Route | Coins |
|---|---|---|
| Text translation | `POST /api/translate` | **1** |
| Voice input | `+ POST /api/transcribe` | **+1 per started 30 s** (duration-based, not modality-based) |
| **Play a tier** | `POST /api/tts` | **1 per synthesis** ← the missing unit |

With this: text + 3 plays = **4 coins**; voice with no play = **2**. Monotone in real cost.

**Yes, TTS must be its own billable unit.** It is a separate user action, on a separate route, against a separate vendor, on a separate pricing basis, with **no fixed relationship to translation count**. Folding it into the translation price means the price cannot track the cost.

*Softening option if 1 coin per play tests badly with users:* make the **first** play per translation free and charge for tiers 2 and 3. It protects exactly the worst-margin path and matches the product story — "you get the translation and you get to hear it; comparing all three registers is the power-user feature".

#### 9.4 Principle: charge on request, not on upstream call

The `audioCache` key is `sha256(voiceId::text)` ([cache/index.ts:26](../backend/src/cache/index.ts#L26)) — it has **no user dimension**; it is global.

If cache hits were refunded, the second user to request a popular phrase would ride free: **revenue would fall as the app grew more popular.** Exactly backwards.

The corollary is the best news in this section: **cache hits are pure margin.** `H` and `H_a` are **margin levers, not price levers** — gross margin improves with every cache point **without touching the price sheet**, which turns a shared persistent cache into a margin project you can fund on measured ROI.

Design consequence: both caches must stay **permanently outside the billing path**, and that should be commented in the code so nobody later "fixes" it into a revenue leak.

#### 9.5 Comparing the two models

**A point that applies to both, and settles one thing:** the user cannot see or control whether their phrase triggers 0 or 3 repairs — a ~3.7× swing. **Any model that exposes per-call cost variance to the user is unshippable.** Both proposals pool it into per-action units, so variance stays a house problem. Good. But this permanently rules out ever exposing *tokens* as the billing unit.

| | Subscription with limits | Coins |
|---|---|---|
| Comprehension / conversion | ✅ Best | ➖ Mental accounting is friction |
| Predictable revenue | ✅ | ➖ |
| Maps to the three cost axes | ➖ Partially | ✅ Honestly |
| **If cost assumptions are wrong** | ❌ Fixed price against variable cost, with no adjustment short of a price change and grandfathering | ✅ **Repricing `play` from 1 to 2 coins is one config value** |
| Valve at the limit | ❌ Cut them off (churn) or absorb it (margin) | ✅ Top-up |

Against the pure subscription: "characters" and "minutes" are **opaque units to a language learner** — how many characters is a sentence?

Against coins, an objection specific to *this* product: someone mid-argument with a landlord, or working up the nerve to flirt, **should not be counting coins**.

**Recommendation: hybrid, presented as a subscription.** One plan, one price, including N coins/month. Coins are the **internal meter and the overage unit**; the UI shows a battery/allowance, not a coin balance, surfacing coins only near the limit or at top-up.

The "hybrid is too complex" objection does not survive contact with the code: a subscription with limits **already requires** durable identity, a persistent per-user counter, an atomic decrement, and enforcement middleware. That is 90 % of the coin machinery. **The delta is one integer column and a configurable per-action cost.**

The decisive criterion is that coins win the "our cost assumptions were wrong" test — and that test matters most **because right now every figure in 9.2 is a guess**.

Keep a small free daily grant per `deviceId` as well: the product's hook is trying it once in a real situation. That is also where all abuse pressure lands (9.6).

#### 9.6 Technical prerequisites

**Identity** — there is **none** today: no auth, no cookies, no session, no user id on any request.

| Rung | Build cost | Unlocks | Weakness |
|---|---|---|---|
| **Anonymous `deviceId`** (UUID in localStorage, `X-Device-Id` header) | ~2 h | Free tier, per-device rate limiting, `S`/`v`/`λ` analytics | Reset by clearing storage or going incognito. **A speed bump and an analytics unit — never an entitlement boundary.** |
| **Email magic link** | 1–2 days + deliverability upkeep | Durable identity, cross-device balance, **the ability to sell anything**, support and refunds | Email deliverability is a permanent tax |
| **Full accounts** | 1–2 weeks + permanent liability | Little beyond the previous rung for a translation utility | Password-storage liability you don't need |

→ **`deviceId` now** (you need it for abuse control anyway), **magic link at the moment the first dollar is charged**, and **skip full accounts indefinitely**.

**Quota store** — the in-process `Map`s fail every requirement: durability across restarts, sharing across instances, **atomic** decrement, an audit trail for disputes, and correctness under concurrency. Proposal: Postgres, two tables.

- `accounts(id, email, plan, coins_remaining, period_start)` — the fast path
- `usage_events(id, account_id, request_id, action, units, cost_estimate_usd, status, created_at)` — the source of truth, from which any balance can be rebuilt

Explicitly: **do not** put the balance in Redis, and **do not** reuse the `Map`s. The translation and audio caches stay exactly as they are.

**Enforcement points** — a `requireQuota(action)` middleware mounted per-route at [app.ts:28-30](../backend/src/app.ts#L28-L30), **outside the pipeline**: `runTranslationPipeline` stays billing-agnostic and testable.

**Debit semantics: reserve / commit / refund.** A naive pre-debit before running the pipeline is wrong in three ways:

1. **Cache hits** — you charge with no upstream spend. This **is correct** per the 9.4 principle, but it must be documented deliberately so a future refactor doesn't "fix" it.
2. **Failures** — if Gemini 429s ([gemini.ts:101-103](../backend/src/llm/gemini.ts#L101-L103), rethrown with no backoff) or ElevenLabs 5xxs, the user got nothing and **must not be charged**. A pre-debit with no refund path silently steals coins during exactly the incidents that already anger users.
3. **Concurrency** — three parallel Play presses, or a double-click, must not each read the same balance and each write `balance − 1`.

The correct shape: **reserve** with an atomic `UPDATE accounts SET coins_remaining = coins_remaining - :cost WHERE id = :id AND coins_remaining >= :cost` (no read-modify-write, no app-level locking); zero rows → `402`. **Commit** on `res.on('finish')` when `statusCode < 400`, **without moving the balance**. **Refund** by hooking the error middleware at [app.ts:32-38](../backend/src/app.ts#L32-L38), which is already the single funnel for all three routers. Idempotency via an `Idempotency-Key` with a unique index on `usage_events` — that is what makes the double-click-Play case safe.

> **Deliberate non-goal:** never bill by *measured* upstream cost. The measurement arrives after the work is done and would make the price nondeterministic. Store `cost_estimate_usd` for margin analysis; charge the fixed coin price.

**Rate limiting and abuse — the minimum bar before charging anyone.** There is none today, and the single-origin CORS ([app.ts:12](../backend/src/app.ts#L12)) is a browser-only control, not access control: `curl` ignores it entirely. **Anyone with the URL can drain the ElevenLabs and OpenAI balances.** You need: `express-rate-limit` per IP **and** per `deviceId` (strictest on `/api/tts` and `/api/transcribe`); **size and duration caps on the `multer` at [transcribe.ts:5](../backend/src/routes/transcribe.ts#L5)**; a **daily per-vendor spend circuit breaker** (free once item 10 lands) returning 503 past a threshold; and a per-identity concurrency cap on `/api/translate`. Note the asymmetry: an in-memory rate limiter resets on restart and doesn't span instances — **that approximation is acceptable for abuse control and unacceptable for billing**.

**Payments** — its own workstream (Stripe Checkout + Customer Portal + webhooks, which **must** be signature-verified and idempotent). The Colombia-specific questions — card penetration, PSE/Nequi/Bancolombia, Stripe availability, COP vs USD pricing, IVA and invoicing obligations — are real scoping items, not details. **Not designed here.**

#### 9.7 What the market study must answer

Each question resolves exactly one variable from 9.2:

| Question | Resolves | Why it's load-bearing |
|---|---|---|
| What would they pay per month for **this**, asked against free Google Translate rather than in a vacuum? Test 3 price points | `P_sub` | The revenue side of margin |
| Translations/month for an engaged user — **and the distribution, not the mean** | `S` | Price the allowance against the **p90** user: they are the one who hits the wall and churns |
| What share of translations start from voice? | `v` | Sets STT exposure; validates or kills the 1:2 ratio directly |
| Average recorded utterance length | `d` | Multiplies with `w`; also sets the upload cap from 9.6 |
| **Plays per translation, and which tiers.** Do users compare all three registers, or play only the one they'll use? | `λ` | **The single most important variable** if ElevenLabs dominates. And comparing registers *is* the value proposition, so `λ→3` is plausible |
| Do users replay the same tier? | `λ`, `H_a` | Replays are free upstream but billable — pure margin |
| How repetitive is real input across users? | `H`, `H_a` | **Cheaper to measure from item 10's logs than to ask** |
| Does a visible meter create anxiety in the real use moment? | Hybrid presentation | Qualitative but decisive for 9.5 |
| At what allowance does it feel "unlimited"? | `N_coins` | Target the **smallest** N that >90 % of users never hit |
| How many free translations before someone will pay? | Free-tier size | Free users are a pure cost line |

#### 9.8 `AGENTS.md` conflicts

**Direct and unavoidable:** §"Explicitly out of scope" lists *"User accounts, auth, contributor review queues"*. Charging money requires them by definition. The very next line of that document asks to *"flag it rather than implementing it"* — which is why this entire section is labeled post-hackathon roadmap and **contributes no items to the action plan**.

**A different and much weaker conflict, worth an explicit distinction:** §Out of scope also forbids *"Redis or any distributed cache (single table / in-memory map is sufficient)"*. But **a quota ledger is not a cache**: a cache is an optimization whose loss is invisible; a ledger is a system of record whose loss is a billing incident. That same line's parenthetical says *"single table"*, so a Postgres table is arguably endorsed by the text itself. The prohibition targets Redis-as-cache-layer, not persistence in general.

#### 9.9 Business risks

1. **ElevenLabs is very likely the dominant line item, and it is exactly the action nobody proposed charging for.** 600 characters × 3 tiers per translation is a lot of synthesis per dollar of perceived value.
2. **Margin sensitivity to the repair path.** If `k` drifts from 0.3 to 1.5 after a prompt or corpus change, unit cost roughly doubles **with nothing flagging it in code review**. → *Mitigation:* add cost-per-case to the `eval/cases.json` runner, which `AGENTS.md` already designates as the arbiter of pipeline changes. Idiomatic here, not new infrastructure.
3. **Free-tier 429s, two failure modes from one cause.** On validation it is swallowed silently ([validate.ts:273-275](../backend/src/pipeline/validate.ts#L273-L275)) and degrades quality while you keep charging; on generation it 500s and is a refund event. **A paid key plus backoff is a prerequisite to charging.**
4. **The retry loop double-bills.** The discarded first response was already generated and billed.
5. **`/api/transcribe` is an open cost liability today** — per-minute pricing, no size cap, no duration cap. This risk exists **independently of any monetization**.
6. **Unverified model id.** If `gemini-3.5-flash-lite` doesn't exist, the validation stage's cost is undefined and validation may be silently inactive in production. → This is plan item #0.
7. **Legal and vendor:** Colombian IVA and invoicing for subscriptions; ElevenLabs terms on redistributing synthesized audio. Flagged, not designed.

**Closing: pending product decision.** No item from this section enters the action plan.

---

### 10. Per-request cost instrumentation

> This item did not come out of the meeting. It surfaced while analyzing item 9 and **stands on its own**: it is useful even if monetization never ships.

#### Current state — three verified gaps

1. **`TranslateLogPayload`** ([types.ts:106-117](../backend/src/types.ts#L106-L117)) records `input`, `intent`, `retrievedIds`, `deterministicIssues`, and `repairedTiers` — **no tokens, no call counts, no latency, no TTS characters, no audio size**.
2. **`geminiResponseSchema`** ([gemini.ts:20-36](../backend/src/llm/gemini.ts#L20-L36)) parses **only** `candidates`. Gemini already returns `usageMetadata` with exact token counts on every response and **the code throws it away**.
3. ⚠️ **The cache-hit path never logs.** [pipeline/index.ts:12-15](../backend/src/pipeline/index.ts#L12-L15) returns before reaching `logTranslateRequest` at line 41. **It is literally impossible today to measure your own cache hit rate** — i.e. `H`, the variable all margin depends on.

#### Proposal

1. Extend `geminiResponseSchema` with `usageMetadata { promptTokenCount, candidatesTokenCount, thoughtsTokenCount?, totalTokenCount }`.
   > ⚠️ **Do not omit `thoughtsTokenCount`.** `gemini-2.5-flash` is a thinking model and those tokens **bill as output**; leaving them out systematically underestimates cost.
2. Record per call: model id, tokens, **attempt number** (to measure `ρ`, currently invisible), ok/failed, latency, and a stage tag (`generate` | `validate` | `repair:<tier>`).
3. To avoid rethreading every signature, use **`AsyncLocalStorage`** with a per-request `CostLedger`: it cleanly survives the parallel repair fan-out ([validate.ts:452](../backend/src/pipeline/validate.ts#L452)) and keeps the diff small.
4. Extend `TranslateLogPayload` with `requestId`, `cacheHit`, `llmCalls`, `billedAttempts`, per-stage token counts, `latencyMs`, and `estimatedCostUsd` computed from **a single `PRICES` constant** — one file to update when a vendor reprices.
5. **Move `logTranslateRequest` so it also fires on the cache-hit path.**
6. `/api/tts`: log `{requestId, tier, voiceId, chars: text.length, cacheHit}` — everything is already in scope at [tts.ts:66-74](../backend/src/routes/tts.ts#L66-L74), about 5 lines.
7. `/api/transcribe`: log `{bytes, mimetype, attempts}`.
   > Duration isn't known server-side. It can be sent from `transcribeAudio` ([api.ts:40](../frontend/src/lib/api.ts#L40)), but **client-reported duration is fine for telemetry and not for billing**: it's spoofable.
8. **Propagate a `requestId` to `/api/tts` calls.** Without that correlation, `λ` — the most important variable in the model — is simply unmeasurable.

#### Why it stands without monetization

It unblocks four things this same report already identified:

- Confirms the **blocking item #0**: whether `GEMINI_MODEL_FAST` resolves, or whether LLM validation is a silent no-op.
- Produces the `p_clean` that **B1** needs as evidence before proposing an `AGENTS.md` amendment.
- Quantifies the real savings from **B2** and **B3**, currently estimated by hand.
- Two weeks of real logs give `k`, `H`, and `λ` — and above all **whether ElevenLabs or Gemini dominates cost**, which is the single fact that determines item 9's entire pricing schedule.

**Effort:** ~1 day. **Priority: High.**

✅ **No `AGENTS.md` conflict.** §Out of scope excludes "formal observability/analytics infra", but that same line says *"a plain log of `{intent, retrieved_examples, validator_verdict}` per request is enough for now"*. This **adds fields to that very log line** and introduces no infrastructure: it stays as `console.log` JSON lines. **If anyone proposes Datadog, OTel, or a metrics pipeline, that is the actual conflict** and should go back to discussion.

---

## 4. Prioritized action plan

| # | Work | Item | Depends on | Effort | Priority |
|---|---|---|---|---|---|
| **0** | Verify `GEMINI_MODEL_FAST` resolves; log the swallowed error at `validate.ts:274` | (blocks 1) | — | 30 min | 🔴 Blocking |
| **0b** | Instrument per-request cost (tokens, calls, TTS chars, STT bytes) + log the cache-hit path | 10 | — | 1 day | 🔴 High |
| **1** | Homologate the input box width | 6 | — | 15 min | 🔴 High |
| **2** | Real carousel arrows (buttons + scroll + a11y) | 7 | — | 1–2 h | 🔴 High |
| **3** | `AppError` + middleware + friendly messages + `/api/log` | 5 | — | 4–6 h | 🔴 High |
| **4** | Move the Gemini key from the query string to a header | (annex) | — | 15 min | 🔴 High |
| **5** | STT provider abstraction | 3 | — | 1 day | 🟠 Medium-High |
| **6** | Batch repairs into one call (B2) | 1 | 0 | 0.5 day | 🟠 Medium-High |
| **7** | Single-flight + key normalization + seed cache (B3) | 1 | — | 1 day | 🟠 Medium-High |
| **8** | Mobile responsiveness pass | 4 | 1, 2 | 1–2 days | 🟠 Medium-High |
| **9** | NDJSON event streaming | 1 | 6, 7 | 2–3 days | 🟡 Medium |
| **10** | Local history + starred (Phase 1) | 8 | — | 1–2 days | 🟢 Low |
| **11** | Conditional validator (B1) | 1 | 0, 9 | 0.5 day | ⚪ Requires amendment |
| **12** | As-you-type preview | 2 | 7, 9 | 2–3 days | ⚪ Product decision |

### Work waves

- **Wave 1 — ≤2 days: #0, #0b, #1, #2, #4.** High-value, low-cost fixes with no dependencies. Items 1 and 2 touch the same CSS: do them together. **#0b sits next to #0 because the same change confirms the blocking item**: instrumenting the Gemini call and no longer swallowing the validation error are one line of work, and from then on every estimate in #6, #7, and #11 stops being guesswork.
- **Wave 2 — ~1 week: #3, #5, #6, #7.** All independent of each other and parallelizable across people.
- **Wave 3: #8, #9.** Streaming comes **after** #6 and #7, because those shorten precisely the latency tail streaming is trying to mask.
- **Backlog pending decision: #10, #11, #12.**

**Critical path to a visibly faster app: #0 → #6 → #7 → #9.**

---

## 5. Risks and constraints

### `AGENTS.md` conflicts this report deliberately surfaces

| # | Proposal | Conflict | Suggested resolution |
|---|---|---|---|
| 1 | **B1 conditional validator** | Direct, with constraint 1 ("every generation pass goes through … the validator step") | Bounded amendment + eval evidence. Do not implement silently. |
| 2 | **As-you-type preview** | Constraint 1 — generation reaching the user without a validator | Mitigated by: Textbook only, labeled, no TTS or copy affordance. Requires explicit approval. |
| 3 | **As-you-type in principle** | Tension with constraint 5 (context drives generation) — prefixes carry no coherent intent | This is the core argument for limiting it to Textbook. |
| 4 | **Web Speech API** | §Repo layout — the frontend must not call providers directly | **Drop it.** |
| 5 | **Token-level streaming** | Constraint 1 + the structured-output rule | **Rejected.** Written down here so it isn't re-proposed as an "improvement". |
| 6 | **`/api/log`** | §Out of scope excludes "formal observability infra" | An endpoint that only does a structured `console.log` matches `logging.ts`. Confirm with the team. |
| 7 | **History Phase 2** | §Out of scope excludes user accounts and auth | This is why only Phase 1 is recommended. |
| 8 | **Seed cache instead of Redis** | *None* — chosen **specifically** to avoid violating §Out of scope | Affirmative note: this is compliance, not drift. |
| 9 | **`PipelineEvent` hand-duplicated** into `frontend/src/lib/types.ts` | *None* — §Style deliberately forbids a shared package | Keep it in sync by hand, like the rest of the contract. |
| 10 | **B2 batched repairs** | *None* | Note: one sample now covers multiple tiers, so a bad sample can degrade several at once. The existing post-repair deterministic re-check (`validate.ts:513-517`) already gates this. |
| 11 | **Monetization — identity and user accounts** (item 9) | Direct and unavoidable, with §Out of scope: "User accounts, auth" | This is why the status is **exploratory** and no item from item 9 enters the action plan. Flagged, not implemented. |
| 12 | **Monetization — quota store** (item 9) | *Much weaker than it looks* | §Out of scope forbids "Redis or any distributed cache", but **a quota ledger is not a cache**, and that same line's parenthetical says "single table". Distinction explained in 9.8. |
| 13 | **Cost instrumentation** (item 10) | *None* | Adds fields to the log line `logging.ts` already emits, with no new infrastructure. The real conflict would be a proposal for Datadog/OTel. |

### Infrastructure constraints

- **Vercel cannot sustain streaming.** The function duration cap cannot be worked around, and `DEPLOYMENT.md` already warns the pipeline brushes against Hobby's ~10 s. → **Recommendation: Render as the single production target**, demoting `backend/vercel.json` to a documented fallback.
- **The in-memory cache does real work on Render and is useless on Vercel serverless.** This reinforces the recommendation above and is why the seed cache (B3c) matters.

---

## 6. Annex — technical debt found outside the meeting's scope

Real findings from the analysis, not discussed in the meeting, listed for later decision:

1. **Dead code.** `frontend/src/components/MicButton.tsx` is imported nowhere — the mic markup is inline and **duplicated** in `App.tsx`. On the backend, `pipeline/intent.ts` and `pipeline/generate.ts` were orphaned by commit `c02f2ca` and nothing imports them.
2. **Declared, never-used dependencies.** `@google/genai` is in `backend/package.json` but is **imported nowhere** — every call is raw `fetch`. Same for `lottie-react` on the frontend.
3. **Potentially mute LLM validation.** `llmValidationIssues` catches **any** exception and returns `[]` ([validate.ts:273-275](../backend/src/pipeline/validate.ts#L273-L275)). If `GEMINI_MODEL_FAST` pointed at a non-existent id, LLM validation would be **silently disabled with no signal at all**. → This is plan item #0.
4. **Undocumented environment variables.** `GEMINI_MODEL_FAST`, `USE_LLM_INTENT`, `USE_LLM_VALIDATION`, `ELEVENLABS_VOICE_ID_TEXTBOOK/_PAISA/_NEA`, and `ELEVENLABS_MODEL_ID` are read in code but **absent from `backend/.env.example`**.
5. **Unbounded upload.** `multer` at `transcribe.ts:5` configures neither `limits` nor `fileFilter`.
6. **No ESLint, no Prettier, no tests, no CI.** Both eval runners require live API keys; there is no hermetic or offline test.
7. **`strict` asymmetry.** `backend/tsconfig.json` has `strict: false`; the frontend has `strict: true`.
8. **`backend/api/index.ts` is outside the tsconfig `include`** — it is not typechecked at build time.
9. **`dotenv/config` is not imported in `app.ts`**, only in `index.ts`, `api/index.ts`, and the evals. Any code importing `app.ts` directly gets no `.env` loading.
10. **Three deployment targets configured simultaneously**, while `README.md` describes only the Vercel plan.
11. **No timeouts and no `AbortController`** on any call, frontend or backend.

---

*Report generated on August 8, 2026 against commit `f9fc919`. All file and line references were verified against that commit and may shift with subsequent changes.*
