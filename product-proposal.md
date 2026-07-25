# Habla Real — Product Proposal & Architecture

*Working name — a naturalness-tiered Colombian Spanish translator*

## 1. Product thesis

Translators give you correct Spanish. They don't tell you what a real person in Medellín would actually say, in this specific situation, to this specific person. That's the gap.

The product isn't "translate to slang" — it's **context-aware register selection with an explanation of the social judgment behind it.** The "why locals say it this way" box is the actual product. The three cards are the delivery mechanism.

## 2. Why not a simpler approach

Before specifying the pipeline, it's worth being explicit about why the two obvious shortcuts don't work here, and what that implies for everything downstream:

- **Pattern-matching (regex/rule tables) won't work.** Register and slang are context-dependent, not pattern-matchable — the same English sentence maps to different Spanish depending on who it's said to and why, which a rules engine can't capture without combinatorially many rules.
- **A single free-form LLM call isn't reliable enough on its own.** Without grounding and a check-before-serve step, a model will force slang into sentences that don't need it, blur the line between Paisa and Nea, and drift in tone (too formal, too vulgar, wrong social read).
- **Context changes the speech act, not just the vocabulary.** "Turn the music down" to a barista and to a 2am neighbor are different acts entirely — you cannot infer this from the English sentence alone.
- **Nea carries real social risk.** It's not "Paisa + more slang" — it's identity-marked, informal-with-strangers-inappropriate language. Treated carelessly, it produces caricature instead of authenticity.
- **No single stochastic LLM sample should become the user-facing output directly.** Some form of check-before-serve is required, even if lightweight.

Everything below is designed around addressing these five constraints directly, without over-building beyond what a hackathon-scoped build needs.

## 3. Core pipeline (hackathon scope)

```text
Text or voice input (Whisper STT)
        ↓
Situation capture (explicit or inferred)
        ↓
Intent + context extraction  (1 LLM call, structured output)
        ↓
Retrieval from curated phrase bank (tag/intent filter → optional embedding rank)
        ↓
Single structured 3-tier generation call, grounded in retrieved examples
        ↓
Lightweight validator (deterministic checks + 1 targeted LLM check)
        ↓
Repair failed tier only (if needed) — else degrade to plain natural Spanish
        ↓
Textbook / Paisa / Nea cards + warnings
        ↓
TTS generated on demand (ElevenLabs), cached
```

This keeps the common case to 2–3 LLM calls (intent extraction, generation, optional repair), rather than a parallel multi-call design or a 6–10-candidates-per-register scoring system — both are more expensive with no demonstrated accuracy gain at this stage, so they're deferred. See §11.

## 4. Situation capture (the context fix)

Two inputs, not one:

- **What do you want to say?** — free text or Whisper transcript
- **Situation** — a small chip set, optional but nudged. Chips are named for relatable moments, not abstract social axes — each still resolves under the hood to a `{relationship, stakes, tone}` object that drives retrieval/generation/validation:

  | Chip | Underlying tag |
  |---|---|
  | **Problemas en casa** | domestic friction — neighbors, roommates, landlord; medium stakes, assertive-but-polite |
  | **Con un parcero** | friends — plans, roasting, catching up; low stakes, playful |
  | **Resolviendo vueltas** | everyday errands/transactions — tienda, delivery, market, moto; low-medium stakes, transactional |
  | **Tirar los perros** | flirting/dating; low stakes, playful — needs its own Nea guardrail (see §7) so it reads charming, not crude |
  | **Otros** | free text fallback — full intent extraction handles it |

If the user skips it, the intent-extraction step infers relationship/stakes from the text and flags its own confidence. Low-confidence inferences should visibly hedge (e.g., a small "assuming this is casual — tap to adjust" affordance) rather than silently guessing.

Each chip doubles as a natural content hook (e.g. "how to actually handle *problemas en casa* like a Paisa") — worth keeping in mind when picking which demo cases to rehearse.

## 5. Intent extraction — structured output

```json
{
  "literal_meaning": "asking neighbor to lower music",
  "speech_act": "request, second occurrence",
  "relationship": "neighbor, ongoing friction",
  "desired_tone": "firm, not hostile",
  "risk": "could read as aggressive if pushed too far in Nea register",
  "context_confidence": "medium"
}
```

This object — not the raw English sentence — drives retrieval and is passed into generation as a hard constraint, not a suggestion.

## 6. Phrase bank (the corpus fix)

Curated JSON for the hackathon (30–60 entries), tagged by **situation, not just topic**:

```json
{
  "id": "noise_neighbor_repeat_01",
  "english_intent": "ask neighbor to lower music, not first time",
  "relationship": "neighbor_conflict",
  "stakes": "medium-high",
  "textbook": "¿Podrías bajar el volumen de la música, por favor?",
  "paisa": "Vecino, ¿le bajamos un poco a la música? Ya es tarde.",
  "nea": "Parce, bájele que ya es la tercera vez, ¿sí o qué?",
  "notes": {
    "register_warning": "Nea version reads as confrontational — appropriate given repeated grievance, not for a first ask"
  }
}
```

Retrieval: filter by `relationship`/`stakes` tags first, rank by semantic similarity within that filtered set second. No vector DB needed at this corpus size — in-memory or a simple JSON scan is genuinely the better system here, not just a shortcut.

## 7. Generation — one call, three tiers, shared intent

Single structured call, conditioned on the intent object + top 3–5 retrieved examples. Explicit instruction: **do not force a regional expression into every sentence** — if no verified localism naturally fits, return natural plain Spanish and say so in the explanation. This is the single highest-leverage prompt rule for avoiding forced, unnatural regionalism insertion — the most common failure mode of naive slang-injection prompting.

Register definitions to bake into the system prompt:

- **Textbook** — neutral, grammatically complete, courseware Spanish.
- **Paisa** — natural informal Medellín speech, fine among friends, colleagues, most strangers.
- **Nea / Street** — highly informal, identity-marked, socially risky with strangers or in formal settings. Always carries a usage note when returned.

Output schema per tier: `translation`, `explanation`, `used_lexicon` (terms drawn from retrieved examples, for auditability), `appropriate_when` / `avoid_when` for Paisa and Nea.

## 8. Validation (right-sized, not the full policy engine)

**Deterministic checks (cheap, keep these regardless of scope):**
- Paisa and Nea outputs are not near-duplicates (basic lexical overlap threshold)
- Every term in `used_lexicon` actually appears in the translation
- Blocked-term list, scoped to identity-based slurs with no in-scope handling — hard reject, regenerate. General profanity and vulgarity are *not* on this list and are expected in Nea when that's how a real person would actually talk; sanding that down for the sake of politeness would make the app less true to the register it claims to represent.
- A small set of reclaimed-slur-origin terms that are common as in-group address/insult slang (`marica`, `perra`) are gated rather than blocked: allowed when they genuinely fit, but every occurrence requires a specific `avoid_when` naming the term's origin and actual narrow safe-usage window — a generic warning fails this check and triggers repair.

Deliberately not a check: a slang-density ratio ("too much slang = caricature"). Short, punchy Nea exclamations are naturally almost all slang by word count — that's correct output, not a defect a ratio can distinguish from actual caricature. Naturalness is a judgment call left to the LLM validator below.

**One targeted LLM check (not a vague self-critique):**
```json
{
  "meaning_preserved": true,
  "register_appropriate_for_context": true,
  "sounds_constructed_not_conversational": false,
  "issues": []
}
```
Regenerate only the tier that fails, using the retrieved evidence as grounding. If a tier fails twice, fall back to a safe plain-Spanish version rather than serving a forced or caricatured line — "safer plain-local over flashy wrong."

## 9. Voice

- **Whisper** for input transcription (voice input mode).
- **ElevenLabs** for output, generated on demand per Listen tap, cached by `hash(text + voice_id)`.
- For your rehearsed demo phrases, consider real native-speaker recordings alongside TTS — stronger proof of authenticity than TTS attempting a Medellín accent for arbitrary input. TTS covers live, unscripted input; recordings cover your best fixed examples.

## 10. Stack

- **Frontend:** React + TypeScript + Vite, built with Claude Design — situation chips, mic input, three cards, Listen buttons, inline warnings on Nea. Vite is a frontend build tool only; it has no server/API-route layer, so the pipeline lives in a separate backend service (below), called over plain HTTP.
- **Backend:** a small standalone Node/TypeScript API service (Express) running the pipeline — intent extraction, retrieval, generation, validation, TTS/STT calls. Keep it thin and single-purpose rather than reaching for a full framework; a handful of route handlers is enough for the hackathon scope. Don't introduce Python just for orchestration — same language on both sides keeps prompt/schema types shareable.
- **Generation model:** Google Gemini (`gemini-2.5-flash` by default, via `@google/genai`) for intent extraction, generation, and validation — structured JSON output via `responseJsonSchema`, derived from and re-validated against the same Zod schema server-side, so a malformed response fails loudly rather than reaching the client.
- **Corpus:** JSON file, tag-filtered + optionally embedded for ranking, lives with the backend
- **Cache:** a single DB table or in-memory map keyed on `hash(input + situation + prompt_version)` — no Redis needed at this scale
- **No accounts, no review queue, no vector DB infra** for the hackathon build

## 11. Explicitly out of scope for the hackathon

- Multi-candidate generation (6–10 per tier) + scoring/selection layer
- Full policy/evaluator system with soft-score weighting
- Formal observability/logging infrastructure (a plain log of intent + retrieval + validator verdict per request is enough for now)
- pgvector / hosted vector DB (revisit once corpus exceeds ~150–200 entries)
- User accounts, contributor review queue, spaced repetition

These are the right *next* investments once the core pipeline is proven — not before.

## 12. What actually proves the product works

Build a **20-case evaluation set** before polishing UI further — this matters more than any single feature:
- Mix of contexts: café, market haggling, neighbor conflict, work, party invite, asking a stranger for directions, complaining to a friend, formal request
- For each: does meaning survive, is Paisa genuinely natural (not textbook+1 word), is Nea appropriately marked rather than caricatured, does the explanation match the actual output, would a native speaker reject anything

Run this by hand, ideally with a native Paisa speaker's eyes on it. This is the single best use of any time saved by AI-assisted coding — not more infrastructure.

## 13. Build plan

See [`BUILD_PLAN.md`](./BUILD_PLAN.md) for the detailed execution plan — phase-by-phase task breakdown for a three-team parallel build (UI, translation core, and platform/deployment), the frozen API contract, the full feature and endpoint inventory, the file-purpose map, and checkpoints for verifying the app actually works end-to-end at each stage rather than discovering integration gaps at the end.

## 14. Post-hackathon roadmap

- Multi-candidate generation + scoring, once eval data shows single-pass generation fails often enough to justify the cost/latency
- Contributor flagging → curated corpus growth (natural fit with your Spanish-learning content audience)
- Vector DB once corpus scales past what tag-filtering can handle well
- Personalization: saved phrases, spaced repetition on your own "Nea" vocabulary
- Additional regions (Rolo/Bogotá, Costeño) — same pipeline, new corpus
