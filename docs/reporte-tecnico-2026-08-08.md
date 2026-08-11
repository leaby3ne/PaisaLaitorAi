# Reporte técnico — Revisión de "Habla Real"

**Fecha:** 8 de agosto de 2026
**Proyecto:** Habla Real — traductor inglés → español colombiano en tres registros (Textbook / Paisa / Nea)
**Commit base del análisis:** `f9fc919` (rama `main`, árbol limpio)
**Versión en inglés:** [technical-report-2026-08-08.md](technical-report-2026-08-08.md)

Este documento traduce las 8 oportunidades de mejora identificadas en la reunión a hallazgos anclados en el código real, cada uno con causa raíz verificada, propuesta técnica, esfuerzo y prioridad. Todas las referencias `archivo:línea` fueron comprobadas contra `f9fc919`.

---

## 1. Resumen ejecutivo

| # | Oportunidad | Área | Esfuerzo | Prioridad |
|---|---|---|---|---|
| 1 | Reducir llamadas a la API + streaming de Gemini | Backend / rendimiento | 0.5–4 días | 🟠 Media-Alta (parcial) |
| 2 | Traducción en tiempo real (as-you-type) | Producto / costos | 2–3 días | ⚪ Decisión de producto |
| 3 | Parametrizar el modelo speech-to-text | Backend / configuración | 1 día | 🟠 Media-Alta |
| 4 | Optimizar experiencia móvil | Frontend / CSS | 1–2 días | 🟠 Media-Alta |
| 5 | No exponer errores técnicos + logging al servidor | Seguridad / UX | 4–6 h | 🔴 Alta |
| 6 | Bug: la caja de input cambia de ancho | Frontend / CSS | 15 min | 🔴 Alta |
| 7 | Bug: las flechas del carrusel no responden | Frontend | 1–2 h | 🔴 Alta |
| 8 | Historial efímero + "starred" (feature futura) | Frontend / datos | 1–2 días | 🟢 Baja |
| 9 | Opciones de monetización | Producto / negocio | — | ⚪ Exploratorio |
| 10 | Instrumentación de costos por request | Backend / observabilidad | 1 día | 🔴 Alta |

> Los puntos 1–8 salieron de la reunión de revisión. El punto 9 se añadió después, como discusión exploratoria de modelo de negocio. El punto 10 **no lo pidió nadie**: apareció al analizar el 9 y resultó ser un prerrequisito que se sostiene por sí solo.

**Cuatro conclusiones que conviene leer antes que el resto:**

1. **Ambos bugs (6 y 7) tienen causa raíz confirmada y son baratos.** El #6 son dos líneas de CSS. El #7 no es una flecha rota: **las flechas no existen** — son pseudo-elementos decorativos con `pointer-events: none`, y no hay lógica de scroll en todo el frontend.

2. **El punto 5 es el único con implicación de seguridad.** Hoy el body crudo de error de los proveedores (incluyendo prefijos de API key) llega literalmente al navegador. Además detectamos, fuera del alcance de la reunión, que **la API key de Gemini viaja en el query string** de cada request.

3. **El punto 1 se debe abordar en orden inverso al enunciado.** Reducir llamadas (barato, sin conflictos, trae el peor caso dentro del presupuesto que fija `AGENTS.md`) va antes que el streaming. Y el **streaming a nivel de token debe descartarse explícitamente** — viola dos restricciones no negociables del proyecto. Existe una alternativa que da la misma sensación de rapidez sin violar ninguna.

4. **Hoy no se mide nada del costo real, y eso bloquea más de lo que parece.** `TranslateLogPayload` no registra tokens ni llamadas, y el código **descarta el `usageMetadata` que Gemini ya devuelve en cada respuesta**. Peor: la ruta de cache hit retorna antes de loguear, así que **el propio hit rate de caché es inmedible**. Sin esto no se puede fijar ningún precio (punto 9), pero tampoco se puede confirmar el ítem bloqueante del punto 1, ni evidenciar B1, ni cuantificar B2/B3. Por eso el punto 10 va en la Ola 1 y **no cuelga de la decisión de monetizar**.

---

## 2. Estado actual del sistema

Arquitectura verificada leyendo el código. El `README.md` está parcialmente desactualizado (describe una estructura de pipeline previa al commit `c02f2ca` y un despliegue solo-Vercel).

**Estructura.** Monorepo informal: `backend/` y `frontend/` son dos proyectos npm independientes; no hay `package.json` raíz (solo un `package-lock.json` stub).

**Backend** — Express 5 ([app.ts:7](../backend/src/app.ts#L7)), Node ≥20, ESM. Cinco endpoints en total:

| Método | Ruta | Archivo |
|---|---|---|
| GET | `/` | [app.ts:17](../backend/src/app.ts#L17) |
| GET | `/health` | [app.ts:24](../backend/src/app.ts#L24) |
| POST | `/api/translate` | [routes/translate.ts](../backend/src/routes/translate.ts) |
| POST | `/api/transcribe` | [routes/transcribe.ts](../backend/src/routes/transcribe.ts) |
| POST | `/api/tts` | [routes/tts.ts](../backend/src/routes/tts.ts) |

**LLM** — Gemini vía `fetch` crudo a `generativelanguage.googleapis.com/v1beta/…:generateContent` ([gemini.ts:54](../backend/src/llm/gemini.ts#L54)). Salida estructurada forzada con `responseSchema`. **Sin streaming.** Modelos: `GEMINI_MODEL ?? 'gemini-2.5-flash'` y `GEMINI_MODEL_FAST ?? 'gemini-3.5-flash-lite'` ([gemini.ts:4,13](../backend/src/llm/gemini.ts#L4-L13)). Nota: el SDK `@google/genai` está declarado como dependencia pero **nunca se importa**.

**Pipeline** ([pipeline/index.ts:8-50](../backend/src/pipeline/index.ts#L8-L50)):

```
caché → retrieveExamples (local, determinista)
      → extractIntentAndGenerateTiers   (1 llamada LLM)
      → validateTiers                   (1 llamada modelo rápido + 0–3 reparaciones en paralelo)
      → log → caché
```

→ **2 llamadas en camino feliz, hasta 5 en el peor caso.**

**STT** — Whisper por `fetch` crudo; `'whisper-1'` **hardcodeado** ([transcribe.ts:26](../backend/src/routes/transcribe.ts#L26)).
**TTS** — ElevenLabs por `fetch` crudo, con caché de audio en memoria.

**Persistencia** — **ninguna.** Dos `Map` en proceso ([cache/index.ts](../backend/src/cache/index.ts)), eviction FIFO, caps 500/300. Sin base de datos, sin sesión, sin usuario, sin auth.

**Frontend** — React 19 + Vite 6. **Sin Tailwind**: un único [styles.css](../frontend/src/styles.css) de 1209 líneas. Sin router, sin state manager, **sin `localStorage`**. Toda la lógica de pantallas vive en [App.tsx](../frontend/src/App.tsx) (483 líneas).

**Calidad** — **sin ESLint, sin Prettier, sin tests, sin CI/CD.** Lo único existente son dos runners de eval que requieren API keys en vivo (`backend/eval/run-eval.ts`, `run-smoke.ts`). `backend/tsconfig.json` tiene `strict: false`; el frontend, `strict: true`.

**Despliegue** — tres targets configurados simultáneamente: Vercel frontend, Vercel backend (`backend/vercel.json`) y Render backend (`render.yaml`). `backend/DEPLOYMENT.md` advierte que el timeout de ~10 s de Vercel Hobby es ajustado para un pipeline de varias llamadas LLM.

---

## 3. Hallazgos detallados

### 1. Reducir llamadas a la API + streaming de la respuesta de Gemini

#### Estado actual

`runTranslationPipeline` gasta **2 llamadas en camino feliz y hasta 5 en el peor caso**. `AGENTS.md` §"Pipeline call budget" fija el objetivo en **2–3**, así que el peor caso hoy está **fuera de presupuesto**.

No hay streaming: [gemini.ts:54](../backend/src/llm/gemini.ts#L54) llama a `:generateContent` (no `:streamGenerateContent`) y espera el `response.json()` completo. El frontend muestra una tarjeta "Generating / Building translated cards" **falsa** durante todo el round trip ([App.tsx:302-324](../frontend/src/App.tsx#L302-L324)).

#### ⚠️ Verificación bloqueante antes de tocar nada

`getFastGeminiModel()` devuelve por defecto `'gemini-3.5-flash-lite'` ([gemini.ts:13](../backend/src/llm/gemini.ts#L13)) — un ID que conviene confirmar contra la tabla oficial de modelos. Si no resuelve, `llmValidationIssues` **se traga la excepción y devuelve `[]`**:

```ts
// backend/src/pipeline/validate.ts:273-275
  } catch {
    return [];
  }
```

Es decir: la validación por LLM podría **ya ser un no-op que igual cuesta un round trip**, nunca producir un `llm:meaning_drift`, y nunca disparar una reparación. Si ese fuera el caso, el "paso de validador" que exige la restricción 1 de `AGENTS.md` sería en producción solo determinista.

**Primer paso, 30 minutos:** loguear el error en `validate.ts:274` en vez de tragarlo, y confirmar el ID del modelo. **Todos los números de abajo dependen de esa respuesta.**

#### Propuesta A — streaming que no viola las restricciones del proyecto

**El streaming a nivel de token queda descartado**, y conviene dejarlo escrito para que no se re-proponga más adelante como "mejora":

- Mostrar tokens parciales **es** servir una muestra cruda del LLM al usuario → choca con la restricción 1 de `AGENTS.md` ("Never let one raw LLM sample become user-facing output").
- `responseSchema` garantiza que la respuesta **completa** es válida; no garantiza nada sobre un prefijo. Renderizar progresivamente obliga a parsear JSON incompleto → choca con la regla de estilo "No free-text parsing of model responses anywhere in the pipeline".
- Rompe además el retry de `generateStructuredGeminiJson`: no se puede reintentar un stream que ya se pintó.
- Y la ganancia es menor de lo que parece: la llamada combinada emite `intent` primero (orden del schema en [intent-and-tiers.ts:33-83](../backend/src/pipeline/intent-and-tiers.ts#L33-L83)), así que los primeros ~120 tokens son campos que el usuario nunca ve.

**En su lugar: streaming de eventos de pipeline, en NDJSON sobre POST.**

- **Nuevo endpoint `POST /api/translate/stream`**, en paralelo al actual. **`POST /api/translate` no se toca** — sigue siendo el contrato de los evals, el de Vercel, y el fallback automático del frontend.
- **NDJSON, no SSE.** `EventSource` solo hace GET (y aquí hay body JSON), y su auto-reconnect **re-ejecutaría el pipeline y re-facturaría 2–5 llamadas a Gemini**. WebSocket queda fuera por stateful.
- Unión discriminada `PipelineEvent` con un invariante que carga el peso del diseño: **`TierResult` aparece en un único tipo de evento, llamado `tier_settled`**. No hay `tier_partial` ni un flag `settled: boolean` — el nombre *es* el candado, y añadir texto provisional exigiría añadir un miembro nuevo a la unión, que es un acto revisable. Refuerzo en runtime con un `guardEmitter` que valida exactly-once y que `done` no se emita con menos de 3 tiers asentados.
- **[gemini.ts](../backend/src/llm/gemini.ts) no cambia para streaming.** Ese es el resultado clave: el archivo que fuerza `responseSchema` y el retry consciente de 429 queda intacto.
- Firma aditiva: `runTranslationPipeline(input, situationId, options = {})`. **Los dos eval runners no requieren ningún cambio.**
- Infra: **Render es el target de streaming**; Vercel mantiene el endpoint buffered (el cap de duración de función no se puede sortear). Headers `X-Accel-Buffering: no` + `Cache-Control: no-transform` + `flushHeaders()`, y heartbeat `ping` cada 15 s contra el idle timeout del proxy. El proxy de Vite **no requiere cambios** (no bufferea), pero conviene verificarlo una vez con `curl -N`.
- **Revelado progresivo por tier**, gratis dentro del mismo diseño: liberar los tiers ya validados mientras los demás se reparan. ⚠️ **Ojo con la dependencia cruzada**: el check de solapamiento léxico paisa↔nea ([validate.ts:194](../backend/src/pipeline/validate.ts#L194)) es cross-tier, así que **nea no se puede liberar temprano si paisa está en reparación**, y viceversa. Textbook sí, siempre.
- En el frontend el cambio es mínimo: una línea en la tarjeta existente, `Building translated cards` → `{progress ?? 'Building translated cards'}`. **`TierCard` no se modifica** — solo recibe `TierResult` ya asentados, así que estructuralmente no puede renderizar texto sin validar.

**Ganancia honesta.** En el camino limpio el usuario **no** ve el texto antes; lo que gana es una narración veraz ("Buscando ejemplos reales" → "Escribiendo tres registros" → "Revisando tono y jerga") en vez de un spinner que miente. La ganancia medible está en el camino de reparación: **los tiers limpios aparecen 2–4 s antes**.

#### Propuesta B — reducción real de llamadas

| Cambio | Camino feliz | Peor caso | `AGENTS.md` |
|---|---|---|---|
| Hoy | 2 | 5 | ❌ fuera de presupuesto en el peor caso |
| **B2** — agrupar las 0–3 reparaciones en **una** llamada con `responseSchema` dinámico | 2 | **3** | ✅ sin conflicto |
| **B3** — single-flight + normalización de clave + seed cache | **0** en repetidas/precargadas | 3 | ✅ sin conflicto |
| **B1** — saltar el validador LLM cuando los checks deterministas salen limpios | **1** | 3 | ⚠️ requiere enmienda |

**B2 — agrupar reparaciones.** Además del ahorro de llamadas, recorta ~65 % de tokens de entrada en esa ruta: `repairTier` envía hoy `JSON.stringify(payload.retrieved)` **completo** ([validate.ts:350](../backend/src/pipeline/validate.ts#L350)), a diferencia de la llamada de generación que proyecta los ejemplos a 7 campos ([intent-and-tiers.ts:230-240](../backend/src/pipeline/intent-and-tiers.ts#L230-L240)). Tres reparaciones = 3× el payload completo. La latencia queda neutra (ya corrían en paralelo).

**B3a — single-flight.** Hoy la caché solo se escribe *después* de completar el pipeline ([index.ts:48](../backend/src/pipeline/index.ts#L48)), así que dos requests idénticas concurrentes ejecutan el pipeline dos veces. Un `Map<string, Promise<…>>` lo elimina. Aplica de inmediato a los eval runners, que usan `Promise.all` sobre todos los casos.

**B3b — normalización de clave.** `makeTranslationCacheKey` hace `input.trim().toLowerCase()`; añadir colapso de espacios y strip de puntuación final es una línea y mejora el hit rate gratis.

**B3c — seed cache.** Precomputar en build las frases de `eval/cases.json` a un `seed.json` cargado al arrancar. **Sobrevive a los cold starts sin añadir infraestructura** — relevante porque `AGENTS.md` prohíbe Redis y cualquier caché distribuida. Para una demo en vivo, cubre exactamente las frases que se van a teclear en escena a **cero llamadas LLM**. Es el ítem de mayor palanca por esfuerzo de todo el reporte.

**B1 — ⚠️ choca con la restricción 1** de `AGENTS.md`: *"Every generation pass goes through the deterministic checks **and the validator step** before rendering."* **No implementar en silencio.** Si se propone, hacerlo como enmienda acotada y defendible: saltar el validador solo si los checks deterministas están limpios **Y** `contextConfidence === 'high'` **Y** `situationId ∉ {casa, perros}` (las dos situaciones que la restricción 4 protege explícitamente). Antes hay que medir `p_clean` sobre `eval/cases.json` — la instrumentación **ya existe**: `deterministicIssues` está en `TranslateLogPayload` ([index.ts:34](../backend/src/pipeline/index.ts#L34)).

**Optimización sin ningún conflicto, disponible hoy.** El prompt del validador envía `JSON.stringify(tiers)` completo ([validate.ts:252](../backend/src/pipeline/validate.ts#L252)), incluyendo `explanation`, `appropriateWhen` y `avoidWhen`. Para veredictos de `meaning_drift` / `risky_for_context` solo importan las traducciones → **~60 % menos tokens de entrada, cero cambio de comportamiento**.

#### Recomendación

**B2 + B3 primero** (traen el peor caso a presupuesto sin tocar ninguna restricción), luego el streaming, y **B1 solo con evidencia de eval y enmienda explícita**.

**Esfuerzo:** B2 ~0.5 día · B3 ~1 día · streaming ~2–3 días. **Prioridad:** Alta para B2/B3, Media para el streaming.

---

### 2. Traducción en tiempo real (estilo Google Translate) + análisis de costos

#### Evaluación honesta: el as-you-type completo no es coherente con este producto

Cuatro razones, todas ancladas en este código y no en principios generales:

1. **La extracción de intent necesita un acto de habla completo.** `"are you still"` no tiene `speechAct`; `"are you still coming?"` sí. Y la restricción 5 de `AGENTS.md` establece que el objeto de situación es un input **duro** a generación y validación, no una pista. Sobre prefijos se generaría contra intent basura, el validador lo marcaría correctamente, y se dispararían reparaciones: **se gastarían más llamadas justo en los prefijos menos útiles.**

2. **La recuperación degenera en prefijos cortos.** `scoreMatch` ([retrieval.ts:66-79](../backend/src/corpus/retrieval.ts#L66-L79)) tokeniza y descarta `ENGLISH_STOPWORDS`. En `"are you still"` las tres son stopwords → score 0 → el ranking colapsa a `relationshipWeight + stakesWeight`, es decir, un pool efectivamente sin filtrar. La restricción 3 ("grounded, not freeform") falla en la práctica, no solo en teoría.

3. **El tier Nea tiene riesgo social real.** Mostrar una línea medio formada, marcada identitariamente y potencialmente cruda mientras el usuario teclea — con su `avoid_when` todavía escribiéndose — es exactamente el modo de fallo que la restricción 1 existe para prevenir.

4. **Google Translate puede hacerlo porque es composicional.** La traducción automática por alineación de palabras degrada con gracia sobre prefijos. Intent + generación de registros anclada en corpus no: degrada en *sinsentido confiado*.

#### Propuesta: preview solo del tier Textbook, etiquetado y detrás de flag

`POST /api/translate/preview` → nuevo `backend/src/pipeline/preview.ts`:

```ts
export async function previewTextbook(
  input: string,
  situationId: SituationId,
  signal?: AbortSignal,
): Promise<{ translation: string } | null>
```

**Una** llamada al modelo rápido. Sin intent, sin retrieval, sin grounding, sin validación LLM. Corre **solo** los checks deterministas de textbook (`TEXTBOOK_INFORMAL_MARKERS` + no vacío) y devuelve `null` en fallo — **mejor no mostrar nada que mostrar algo mal**. Sin botón de TTS ni de copiar, y visualmente distinto de las tarjetas asentadas. Flag `ENABLE_PREVIEW`, **por defecto `false`**.

⚠️ **Conflicto con la restricción 1 de `AGENTS.md`**: es una pasada de generación que llega al usuario sin el paso de validador. El argumento de excepción: es un *preview etiquetado* del tier neutro únicamente, nunca Paisa ni Nea; no toca la restricción 3, porque Textbook es por definición español neutro sin anclaje ([intent-and-tiers.ts:285](../backend/src/pipeline/intent-and-tiers.ts#L285) ya fuerza `usedLexicon: []`). **Hay que exponerlo y aprobarlo explícitamente, no colarlo.**

#### Control de gasto

- **Debounce de 550 ms de inactividad** (no intervalo fijo) — por encima de la mediana entre pulsaciones en prosa (~150–250 ms), así un mecanógrafo fluido produce una request por pausa natural, no una por palabra.
- **Compuerta encima del debounce**: disparar solo si hay `≥3` palabras **Y** (cambió el número de palabras desde el último disparo **O** el texto termina en `.?!`) **Y** `≤200` caracteres. La compuerta por número de palabras es la que mata la secuencia `"comi"→"comin"→"coming"` y es **la mayor palanca de costo de todo el diseño**.
- **`AbortController`**: ⚠️ el abort en el cliente **no** detiene la factura de Gemini. El `signal` debe atravesar `route → previewTextbook → generateStructuredGeminiJson → fetch`. Y —crítico— debe tratarse como **no reintentable** junto al 429 en [gemini.ts:115-131](../backend/src/llm/gemini.ts#L115-L131), o el loop de retry re-dispara la request que se acaba de cancelar.
- **Caché de preview separada** (cap ~200). Si comparte los 500 slots de la caché de traducción, el as-you-type **desaloja todas las traducciones reales en un minuto**.

#### Modelo de costos

Variables a llenar con precios oficiales — **este reporte no los inventa**:

```
R_req    = WPM / W_gate                         requests de preview por minuto de tecleo activo
C_min    = R_req × (1 − H) × (N_in·P_in + N_out·P_out)
C_sesión = T_activo × C_min + C_submit
C_submit = K_llamadas × (N_in_full·P_in + N_out_full·P_out),   K ∈ [2, 5]
```

| Variable | Valor estimado |
|---|---|
| `N_in` / `N_out` (preview) | ≈150–250 / ≈20–40 tokens |
| `N_in_full` / `N_out_full` (llamada combinada) | ≈1500–2500 / ≈250 tokens |
| `H` (caché + coalescing) | 0.3–0.5 realista |
| `P_in` / `P_out` | **consultar** https://ai.google.dev/gemini-api/docs/pricing |

**Órdenes de magnitud** con `WPM=40`, `W_gate=3`, `H=0.4`, ~15 s de tecleo por frase → ~2 llamadas de preview por frase traducida:

- **Conteo de llamadas: ≈2× más por frase traducida** (2 → 4).
- **Costo ponderado por tokens: ≈1.1×**, porque los previews son ~10× más pequeños y corren en el modelo rápido.
- Caso degradado (sin compuerta de palabras, `H=0`, tecleo dubitativo a ~25 req/min): **≈4× llamadas, ≈1.3× costo**.

**⚠️ El riesgo real es de rate limit, no de dinero.** [gemini.ts:101-103](../backend/src/llm/gemini.ts#L101-L103) relanza en 429 **sin backoff, por diseño explícito**. Veinte personas tecleando a la vez a 13 req/min = **260 RPM**, y el 429 llega en plena demo. Mitigación: token bucket por IP en la ruta de preview (~20 req/10 s, sin dependencias nuevas). Límites en https://ai.google.dev/gemini-api/docs/rate-limits.

**Esfuerzo:** ~2–3 días. **Prioridad: Baja.** Es la propuesta con peor relación valor/riesgo y la que más choca con el diseño del producto. Recomendación: documentarla, implementarla detrás de un flag apagado, o descartarla conscientemente.

---

### 3. Parametrizar el modelo speech-to-text

#### Estado actual

`backend/src/routes/transcribe.ts` tiene **el modelo y el proveedor completamente hardcodeados**: el literal `'whisper-1'` en la [línea 26](../backend/src/routes/transcribe.ts#L26) y la URL de OpenAI en la [línea 28](../backend/src/routes/transcribe.ts#L28). **Solo la key es configurable** ([línea 14](../backend/src/routes/transcribe.ts#L14)). No existe ninguna variable `STT_*` en todo el repo. Nota adicional: `multer` ([línea 5](../backend/src/routes/transcribe.ts#L5)) no configura `limits` ni `fileFilter` — se acepta un archivo de cualquier tamaño y tipo.

#### Propuesta — nuevo módulo `backend/src/stt/`

```ts
// backend/src/stt/types.ts
export interface STTProvider {
  readonly id: string;
  isConfigured(): boolean;
  transcribe(request: STTRequest): Promise<STTResult>;
}
```

- **`backend/src/stt/openai-compatible.ts`** — `createOpenAiCompatibleProvider({ id, baseUrl, apiKey, model })`, POST multipart a `${baseUrl}/audio/transcriptions`. **Este único archivo cubre OpenAI, Groq y cualquier servidor whisper local**, porque todos exponen exactamente esa ruta. Ahí se mueve tal cual la lógica de 3 reintentos que hoy vive en `transcribe.ts:22-53`.
- **`backend/src/stt/index.ts`** — `getSttProvider()`, un registry por `STT_PROVIDER` con construcción perezosa y error claro cuando falta configuración.
- La ruta queda en ~25 líneas: multer → validar archivo → `getSttProvider().transcribe(…)` → responder. Más un log estructurado siguiendo la convención existente del repo: `console.log(JSON.stringify({ event: 'stt', provider, model, ms, ok }))`.

**Variables nuevas:** `STT_PROVIDER` (`openai|groq|local|gemini`, **default `openai`** para preservar exactamente el comportamiento actual), `STT_MODEL`, `STT_BASE_URL`, `STT_TIMEOUT_MS`, `GROQ_API_KEY`, `STT_LOCAL_API_KEY`. Actualizar también `backend/.env.example`, `render.yaml` y `backend/DEPLOYMENT.md`.

#### Opciones gratuitas evaluadas

| Opción | Veredicto | Tradeoffs reales |
|---|---|---|
| **Groq `whisper-large-v3-turbo`** | ✅ **Recomendada para demo y pruebas** | Free tier generoso, a menudo sub-segundo (mucho más rápido que `whisper-1`), base URL compatible con OpenAI → **cero código más allá de una entrada en el registry**. Depende de un tercero; el free tier puede limitar. |
| **faster-whisper tras un servidor compatible con OpenAI** (`speaches` o `whisper-asr-webservice` en Docker) | ✅ **Recomendada como opción local/gratis** | **Node nunca toca Python** — solo hace fetch a un endpoint HTTP. El cambio total es `STT_PROVIDER=local` + `STT_BASE_URL`. Requiere Docker y 1–3 GB de modelo; en CPU con `small` va a ~1–3× tiempo real (un clip de 5 s → 3–8 s): sirve para dev, no para demo en vivo sin GPU. ⚠️ **Verificar que la imagen trae `ffmpeg`**: el frontend envía `audio/webm` desde `MediaRecorder` ([App.tsx:145](../frontend/src/App.tsx#L145)) y decodificar Opus lo necesita. |
| **whisper.cpp en proceso** | ❌ No recomendada | Node necesitaría un addon nativo (toolchain de build, y o bloquea el event loop o exige worker thread), o spawnear el binario escribiendo temporales y shelleando a ffmpeg para webm→wav — un sidecar disfrazado con peor ergonomía que la opción anterior. Su `whisper-server` expone `/inference`, no `/v1/audio/transcriptions`, así que necesitaría un override de path. |
| **Web Speech API del navegador** | ⚠️ **Choca con `AGENTS.md`** | §Repo layout dice que el frontend *"should never call Whisper/ElevenLabs/the LLM directly"*. Chrome envía el audio a servidores de Google desde el navegador: la *letra* de la regla habla de keys (Web Speech no usa key), pero el *espíritu* —el servidor es dueño de toda integración con proveedores, en un solo lugar para intercambiar, observar y loguear— se viola, y se pierde el log de transcripción server-side. Solo Chrome/Edge/Safari. **Además es estructuralmente incompatible con la UI actual**: es solo de micrófono en vivo y no procesa un `Blob` grabado — adoptarla implica reescribir todo el flujo `MediaRecorder` de [App.tsx:119-173](../frontend/src/App.tsx#L119-L173). |
| **Gemini como STT** | 🔸 Opción sin credencial nueva | Ya se tiene la key. Requiere extender `GeminiStructuredJsonRequest` para aceptar partes `inlineData` (hoy solo envía `parts: [{ text }]`, [gemini.ts:65-69](../backend/src/llm/gemini.ts#L65-L69)) y un schema `{transcript: string}` para cumplir la regla de salida estructurada. |

**Esfuerzo:** ~1 día. **Prioridad: Media-Alta.** Es **el punto más independiente de todos** — cero riesgo sobre el pipeline, desbloquea desarrollo local gratuito, y por eso es el mejor candidato para empezar.

---

### 4. Optimizar la experiencia en dispositivos móviles

#### Estado actual

La base es mejor de lo esperado: el `<meta viewport>` es correcto ([index.html:5](../frontend/index.html#L5)) y el layout usa `clamp()` intensivamente más `env(safe-area-inset-*)`. Pero **solo existen tres media queries** en toda la aplicación (`styles.css:917`, `:937`, `:1204`), más una de `prefers-reduced-motion`.

Problemas concretos:

| Ubicación | Valor | Riesgo |
|---|---|---|
| `styles.css:1087`, `:20`, `:34`, `:177`, `:918-926` | `100vh` en 5 sitios | Desbordamiento clásico por la barra de URL en navegadores móviles — falta `dvh` |
| `styles.css:424-426` `.situation-card` | `flex: 0 0 calc((100% - 40px)/2)` + `min-width: 148px` | A 320 px gana el `min-width` y las tarjetas desbordan el 2-up previsto |
| `styles.css:426` | `min-height: 124px` fijo | Las etiquetas largas en español se cortan |
| `styles.css:762-770` botón mic | `76×76px` + borde `5px` | ~200 px de ancho fijo en la fila de acciones |
| `styles.css:739-750` | botones `56×56px` fijos | Grid `1fr auto 1fr` — justo a 320 px |
| `styles.css:704` `.reference-wave` | `min-height: 156px` | Consume mucho alto en pantallas cortas |
| `styles.css:277` `.mode-switch` | `min-width: 184px` | Con el título `clamp(1.65rem, 7vw, 3.1rem)` fuerza wrap a ~360 px |
| `styles.css:368-380` pseudo-flechas | `top: 94px`, `left/right: -20px` | Offset mágico que se desalinea en cuanto el encabezado hace wrap (`.mode-header` tiene `flex-wrap: wrap`) — ver punto 7 |
| `styles.css:19` | `body { min-width: 320px }` | Scroll horizontal por debajo de 320 px |

Además, `backdrop-filter: blur(20px)` aparece en 5 sitios (costoso en gama baja) y no hay soporte de modo oscuro (`color-scheme: light`).

#### Propuesta

Trabajo incremental, **no rediseño**:

1. `100vh` → `100dvh` con fallback (5 sitios) — **mayor ganancia por menor esfuerzo**.
2. Auditar en 320 / 360 / 390 / 414 px; ajustar `min-width`/`min-height` de `.situation-card` para pasar a 1-up por debajo de ~360 px.
3. Sustituir alturas fijas por `min-height` con `clamp()` en la zona de grabación.
4. Reducir el `blur` en gama baja o acotarlo con `@media (prefers-reduced-transparency)`.
5. Verificar áreas táctiles ≥44×44 px.

**Esfuerzo:** ~1–2 días. **Prioridad: Media-Alta.**
**Nota de secuencia:** los puntos 6 y 7 tocan exactamente el mismo CSS — conviene agruparlos con este en una sola ola de trabajo.

---

### 5. No exponer errores técnicos al usuario + logging al servidor

#### Estado actual — cadena de fuga confirmada

El mensaje de la captura de la reunión —`Whisper transcription failed (401): { "error": { "message": "Incorrect API key provided: sk-proj-…" } }`— llega al navegador por esta cadena, **sin ninguna sanitización**:

1. [transcribe.ts:55](../backend/src/routes/transcribe.ts#L55) interpola el **body crudo del proveedor** dentro del `Error`:
   ```ts
   throw new Error(`Whisper transcription failed (${lastStatus}): ${lastBody}`);
   ```
   (el 401 no es 5xx, así que `isTransientStatus` corta el reintento en la [línea 50](../backend/src/routes/transcribe.ts#L50))
2. [transcribe.ts:71-73](../backend/src/routes/transcribe.ts#L71-L73) — `next(error)`
3. [app.ts:32-38](../backend/src/app.ts#L32-L38) — **único** middleware de error: devuelve `error.message` **verbatim** y **siempre HTTP 500**, sin importar el status real del upstream
4. [api.ts:17-24](../frontend/src/lib/api.ts#L17-L24) — `parseErrorMessage` devuelve `body.message` tal cual
5. [App.tsx:161](../frontend/src/App.tsx#L161) — `setError(caughtError.message)` → `<ErrorBanner>` ([App.tsx:343](../frontend/src/App.tsx#L343) y [:449](../frontend/src/App.tsx#L449))

`ErrorBanner.tsx` es un componente de 7 líneas que pinta el string sin filtrar.

**La misma fuga existe en los otros dos proveedores**: ElevenLabs (`tts.ts:46-49`) y Gemini (`gemini.ts:79-82`).

#### Impacto

- **Seguridad** — prefijos de API key y detalles de infraestructura del proveedor llegan al cliente.
- **Diagnóstico** — como todo se aplana a HTTP 500, el frontend **no puede distinguir** "key inválida" de "rate limit" de "input inválido". Ninguna lógica de reintento o mensaje diferenciado es posible hoy.
- **UX** — el usuario ve un stack de proveedor.

#### Propuesta — dos mitades independientes

**Mitad A — no filtrar (backend).** Introducir un `AppError` con `{ statusCode, code, publicMessage, cause }`. Las rutas lanzan `AppError` con un `code` estable (`stt_unavailable`, `rate_limited`, `invalid_request`, …) y guardan el body del proveedor en `cause`, **nunca en `publicMessage`**. Reescribir el middleware de `app.ts:32-38` para responder `{ error: code, message: publicMessage, requestId }` con el status correcto (401 / 429 / 502 …), y hacer `console.error` del detalle completo **server-side**. Añadir de paso el handler 404 que hoy no existe.

**Mitad B — mensaje amable + logging desde el frontend.** En `frontend/src/lib/api.ts`, mapear `code` → copy amigable, con fallback **`"Oh! Something went wrong. Try later."`** para códigos desconocidos. Añadir `POST /api/log` que reciba errores del frontend (`{ level, code, message, requestId, userAgent, context }`) y los emita como una línea JSON por stdout, reutilizando el patrón que ya existe en [logging.ts:3-11](../backend/src/logging.ts#L3-L11). Mostrar el `requestId` en pequeño dentro del `ErrorBanner` para poder correlacionar soporte ↔ log.

⚠️ **Punto a confirmar con el equipo.** `AGENTS.md` §"Explicitly out of scope" excluye *"formal observability/analytics infra"*. Un endpoint `/api/log` que solo hace `console.log` estructurado **no** es infraestructura de observabilidad y encaja con lo que ya hace `logging.ts` — pero conviene aprobarlo explícitamente antes de implementarlo.

⚠️ **Hallazgo de seguridad adicional (fuera del alcance de la reunión, pero relacionado).** La API key de Gemini viaja en el **query string** de la URL ([gemini.ts:54](../backend/src/llm/gemini.ts#L54)), no en un header. Cualquier log, proxy o herramienta de red que capture la URL de la request expone la key. **Recomendación: mover a header `x-goog-api-key`.** Son 15 minutos.

**Esfuerzo:** ~4–6 h (A: 2–3 h · B: 2–3 h). **Prioridad: Alta** — es el único punto de la reunión con implicación de seguridad.

---

### 6. Bug — la caja de texto cambia de ancho antes y después de la traducción

#### Causa raíz ✅ confirmada

Existen **dos copias separadas** del bloque de input, en ramas distintas de `AnimatePresence` con `key` distinta, así que React desmonta una y monta la otra — nunca comparten un nodo del DOM:

- **Pre-traducción**: [App.tsx:276-298](../frontend/src/App.tsx#L276-L298) — `class="input-card text-input-card"`, dentro de `.translate-screen`
- **Post-traducción**: [App.tsx:420-442](../frontend/src/App.tsx#L420-L442) — `class="input-card text-input-card compact"`, dentro de `.results-screen`

**El ancho no lo define la tarjeta sino el contenedor de pantalla**, en [styles.css:917-935](../frontend/src/styles.css#L917-L935):

```css
@media (min-width: 900px) {
  .translate-screen { max-width: 760px; }
  .results-screen   { max-width: 860px; }
}
```

El `textarea` es siempre `width: 100%` (`styles.css:308`), así que se infla **exactamente 100 px** al pasar a resultados. También cambia la altura: `min-height: 190px` → `126px` en `.compact` (`styles.css:307-309` y `:327-329`).

**Solo se manifiesta a ≥900 px de viewport.** Por debajo, ambas pantallas son `min(100%, 1120px)` (`styles.css:176`) e idénticas — por eso no se ve en móvil.

#### Propuesta

Homologar a un solo valor: usar `860px` en ambas reglas, o —más limpio— mover el `max-width` a `.screen` y eliminar las dos reglas específicas.

Dos verificaciones antes de cerrar:
- ¿El salto de altura `190px → 126px` es intencional del diseño? Si lo es, dejarlo y documentarlo; si no, homologar también.
- Contribuyente secundario: las transiciones `scale: 0.98 → 1` de ambas ramas ([App.tsx:279-282](../frontend/src/App.tsx#L279-L282) y [:423-426](../frontend/src/App.tsx#L423-L426)) hacen que el intercambio se lea como un "resize" aunque los anchos ya coincidan.

**Esfuerzo:** ~15 min (1–2 líneas de CSS). **Prioridad: Alta** — costo casi nulo, defecto visible.

---

### 7. Bug — la flecha del carrusel de Situation/Context no funciona al hacer clic

#### Causa raíz ✅ confirmada — no es que la flecha esté rota: **las flechas no existen**

Hay dos cosas que *parecen* flechas, y **ninguna de las dos es clickeable**:

**(a) Los chevrons del encabezado** están dentro de un `<span>` no interactivo, sin handler y marcados `aria-hidden` ([App.tsx:329-337](../frontend/src/App.tsx#L329-L337)). Solo animan vía `@keyframes hint-slide`.

**(b) Las pastillas redondas a los lados del carrusel** — las que el usuario está clickeando — son **pseudo-elementos CSS** con `pointer-events: none` explícito ([styles.css:368-394](../frontend/src/styles.css#L368-L394)):

```css
.situation-section::before,
.situation-section::after {
  content: "";
  width: 34px; height: 52px;
  position: absolute; top: 94px;
  pointer-events: none;   /* ← los clics pasan de largo */
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.78);
}
```

Un pseudo-elemento **no es un nodo del DOM**: no puede recibir un evento de clic ni aunque se quitara esa regla.

**(c) No existe lógica de scroll en ninguna parte del frontend.** [SituationChips.tsx:60-82](../frontend/src/components/SituationChips.tsx#L60-L82) renderiza un flex row plano; su único `onClick` selecciona la opción, nunca desplaza. Un grep de `scrollBy|scrollTo|scrollLeft|scrollIntoView` sobre `frontend/src` da **cero resultados**, y no hay ningún `ref` sobre el contenedor scrolleable.

**Por qué pasó desapercibido:** el contenedor **sí** es scrolleable (`overflow-x: auto` + `scroll-snap-type: x mandatory`, `styles.css:396-405`), así que **arrastrar/swipe funciona perfectamente y solo el clic no hace nada** — el flujo táctil nunca lo expone.

#### Propuesta — reemplazar los pseudo-elementos por botones reales

1. Eliminar las reglas `.situation-section::before` / `::after` (`styles.css:368-394`).
2. Añadir dos `<button type="button" class="slider-arrow …">` con `aria-label`, **hermanos** de `.situation-slider` e **hijos** de `.situation-section` (que ya es `position: relative`, `styles.css:334`).
   > ⚠️ **No pueden ir dentro de `.situation-slider`**: tiene un `-webkit-mask-image` que difumina 34 px en cada borde (`styles.css:403-404`) y los haría desaparecer visualmente.
3. Añadir un `ref` al slider en `SituationChips.tsx` y `onClick={() => ref.current?.scrollBy({ left: ±delta, behavior: 'smooth' })}`, con `delta` = ancho de una tarjeta + gap.
4. Deshabilitar/atenuar cada flecha en los extremos, según `scrollLeft` y `scrollWidth - clientWidth`.
5. Reemplazar el posicionamiento mágico `top: 94px` — se desalinea en cuanto el encabezado hace wrap, y `.mode-header` tiene `flex-wrap: wrap` (`styles.css:264`).

**Esfuerzo:** ~1–2 h. **Prioridad: Alta** — funcionalidad rota y visible. **Bonus:** también es un arreglo de accesibilidad, porque hoy el carrusel no es operable por teclado en absoluto.

---

### 8. Feature futura — historial efímero (30–90 días) + marca "starred"

#### Estado actual — no hay nada sobre lo que construir

- **Sin persistencia en backend**: cero drivers de BD. Solo dos `Map` en proceso ([cache/index.ts](../backend/src/cache/index.ts)) con eviction FIFO, que se vacían en cada reinicio, no se comparten entre instancias de Render y son **inútiles en Vercel serverless** (cada cold start es un proceso nuevo).
- **Sin concepto de usuario ni sesión** en ninguna parte: no hay auth, ni cookies, ni user ID en ninguna request.
- **Sin persistencia en frontend**: cero `localStorage` / `sessionStorage` / `IndexedDB` en `frontend/src`.
- El estado `results` guarda **solo el último resultado** y se sobrescribe en cada traducción ([App.tsx:69](../frontend/src/App.tsx#L69)).
- ⚠️ **El modelo de datos actual no alcanza.** `TranslateResponseBody` ([types.ts:24-27](../frontend/src/lib/types.ts#L24-L27)) es solo `{ tiers, lowConfidence }` — **no incluye la frase original, ni la situación, ni timestamp, ni id**. La frase solo vive en el estado `input`, que también se sobrescribe en cada transcripción ([App.tsx:152](../frontend/src/App.tsx#L152)).

#### Propuesta — dos fases

**Fase 1 (local, sin backend).** Historial en `localStorage`, alcance por dispositivo:

- Nuevo tipo `HistoryEntry = { id, input, situationId, tiers, lowConfidence, createdAt, starred }` — nótese que **añade campos que hoy no se guardan en ningún lado**.
- Nuevo `frontend/src/lib/storage.ts` + hook `useTranslationHistory`.
- Punto de inserción: [App.tsx:69](../frontend/src/App.tsx#L69), justo después de `setResults(payload)`.
- Toggle de estrella: [TierCard.tsx:38-52](../frontend/src/components/TierCard.tsx#L38-L52) (la fila de cabecera que ya aloja el botón Play), o a nivel de entrada de historial.
- Purga por antigüedad al arrancar (30–90 días configurable), con las entradas `starred` **exentas del TTL**.

**Fase 2 (servidor, opcional).** Requiere decidir **identidad**: sin cuentas, un `deviceId` anónimo en cookie/localStorage es lo mínimo viable. Requiere además una base de datos real — lo que **choca de frente con `AGENTS.md`**, que declara fuera de alcance "User accounts, auth" y cualquier caché distribuida, y pide explícitamente *"flag it rather than implementing it"*.

#### Recomendación

**Entregar solo la Fase 1.** Da el ~90 % del valor percibido, no necesita backend, no viola ninguna restricción y es reversible. La Fase 2 se documenta como decisión pendiente de **producto**, no de ingeniería.

**Esfuerzo:** Fase 1 ~1–2 días. **Prioridad: Baja** (es explícitamente "feature futura").

> **Excepción que sí conviene adelantar:** el cambio de modelo de datos. Añadir `input` / `situationId` / `createdAt` al registro de resultado es **barato ahora y caro de retrofitear** después. Vale la pena hacerlo aunque el historial se posponga.

---

### 9. Opciones de monetización

> **Estatus: exploratorio.** Esta sección documenta el análisis; **no añade ningún ítem al plan de acción**. Cobrar dinero requiere identidad y cuentas de usuario, que `AGENTS.md` declara explícitamente fuera de alcance — así que todo lo de aquí es roadmap post-hackathon, no trabajo comprometido.

#### 9.1 Los tres ejes de costo son independientes

Este es el hallazgo central, y es el que rompe los dos modelos propuestos. El costo no tiene un solo eje:

| Eje | Dónde | Base de precio | Lo dispara |
|---|---|---|---|
| **Llamadas del pipeline** | [pipeline/index.ts:8-50](../backend/src/pipeline/index.ts#L8-L50) | tokens | traducir |
| **STT** | [routes/transcribe.ts](../backend/src/routes/transcribe.ts) | minuto de audio | entrada por voz |
| **TTS** | [routes/tts.ts](../backend/src/routes/tts.ts) | carácter (`text` ≤600, [tts.ts:9](../backend/src/routes/tts.ts#L9)) | **cada clic en Play, por tier** |

⚠️ **La varianza del pipeline es ~3.7×, no 2.5×.** El conteo de llamadas **no es un proxy de costo** aquí: de las 2 llamadas del camino feliz, una va al modelo **rápido** con prompt corto; las 3 reparaciones extra van todas al modelo **principal**. Y `repairTier` ([validate.ts:340-366](../backend/src/pipeline/validate.ts#L340-L366)) envía `JSON.stringify(payload.retrieved)` **completo, sin proyectar**, más el `allowedLexicon` ordenado entero, el intent, el tier actual, los issues y las notas CSEP — **su prompt es plausiblemente más grande que el de generación**. Añádase que `generateStructuredGeminiJson` reintenta ante fallo de parseo y **la primera respuesta descartada ya se facturó** → multiplicador `ρ = 1 + p_parsefail`.

#### 9.2 Descomposición de costo unitario

Fórmulas con variables nombradas. **Este reporte no inventa precios**: hay que consultarlos en las páginas oficiales de [Gemini](https://ai.google.dev/gemini-api/docs/pricing), [OpenAI](https://openai.com/api/pricing) y [ElevenLabs](https://elevenlabs.io/pricing).

```
C_text  = (1−H)·ρ·(C_gen + C_val + k·C_rep) + C_infra
C_voice = w·d + C_text
C_play  = (1−H_a)·e·n + C_infra
C_user  = S · [ C_text + v·w·d + λ·C_play ]
```

| Variable | Significado |
|---|---|
| `k` | tiers reparados esperados ∈ [0,3] |
| `ρ` | multiplicador de reintentos ∈ [1,2] |
| `H`, `H_a` | hit rate de caché de traducción / de audio |
| `w`, `d` | $/minuto de STT, minutos de audio (**hoy sin tope**) |
| `e`, `n` | $/carácter de TTS, caracteres sintetizados (≤600) |
| `S`, `v`, `λ` | traducciones/mes, % de entrada por voz, **Plays por traducción** |

⚠️ **Precificar con `H = H_a = 0`.** Ambas cachés son `Map` en proceso, FIFO, que mueren al reiniciar y no se comparten entre instancias ([cache/index.ts:3-6](../backend/src/cache/index.ts#L3-L6)). Cualquier `H` real es **upside de margen, nunca un input de precio**.

⚠️ **`e` no es un precio unitario real.** ElevenLabs vende cuotas de plan: el costo marginal es ~0 hasta la cuota y luego salta al overage. Modelar `e_eff = costo_del_plan / caracteres_esperados` y tratar el overage como un escalón, no como una pendiente.

#### 9.3 El ratio texto=1 / audio=2 está invertido respecto al costo real

El ratio propuesto mide la modalidad de **entrada** (micrófono vs teclado) — el eje que el usuario *nota*. No cobra nada por la modalidad de **salida**, que es el eje que *cuesta*:

| Caso | Se cobra | Costo real |
|---|---|---|
| Texto + reproduce los 3 tiers | **1 moneda** | `C_text + 3·C_play` → hasta **1800 caracteres sintetizados**. Es **la peor acción de margen del producto, cobrada al precio piso**. |
| Voz + nunca reproduce | **2 monedas** | `C_text + w·d`; para una grabación de 5 s, `w·d` es despreciable. **Cobrada al doble por la acción más barata.** |

En los dos casos comunes el ratio va en dirección contraria al costo. No es defendible.

**Unidades de cobro corregidas** — tres acciones distintas, en tres rutas distintas, contra tres proveedores distintos, con tres bases de precio distintas:

| Acción | Ruta | Monedas |
|---|---|---|
| Traducción de texto | `POST /api/translate` | **1** |
| Entrada por voz | `+ POST /api/transcribe` | **+1 por cada 30 s empezados** (por duración, no por modalidad) |
| **Reproducir un tier** | `POST /api/tts` | **1 por síntesis** ← la unidad que falta |

Con esto: texto + 3 Plays = **4 monedas**; voz sin Play = **2**. Monótono respecto al costo real.

**Sí, el TTS debe ser su propia unidad de cobro.** Es una acción de usuario separada, en una ruta separada, contra un proveedor separado, con una base de precio separada y **sin relación fija con el número de traducciones**. Meterlo dentro del precio de la traducción hace que el precio no pueda seguir al costo.

*Variante si 1 moneda por Play prueba mal en usuarios:* el **primer** Play gratis por traducción, cobrando tiers 2 y 3. Protege exactamente la peor ruta de margen y encaja con la narrativa del producto — "te damos la traducción y la puedes oír; comparar los tres registros es la función avanzada".

#### 9.4 Principio: cobrar por request, no por llamada upstream

La clave del `audioCache` es `sha256(voiceId::text)` ([cache/index.ts:26](../backend/src/cache/index.ts#L26)) — **no tiene dimensión de usuario**, es global.

Si se reembolsaran los cache hits, el segundo usuario que pida una frase popular viajaría gratis: **los ingresos caerían a medida que la app se vuelve más popular.** Exactamente al revés de lo que debe pasar.

El corolario es la mejor noticia de esta sección: **los cache hits son margen puro.** `H` y `H_a` son **palancas de margen, no de precio** — el margen bruto mejora con cada punto de caché **sin tocar la lista de precios**, lo que convierte una caché persistente compartida en un proyecto de margen financiable por ROI medido.

Consecuencia de diseño: las dos cachés deben quedar **permanentemente fuera de la ruta de facturación**, y conviene dejarlo comentado en el código para que nadie lo "arregle" después convirtiéndolo en una fuga de ingresos.

#### 9.5 Comparación de los dos modelos

**Un punto previo que aplica a ambos:** el usuario no puede ver ni controlar si su frase dispara 0 o 3 reparaciones — una varianza de ~3.7×. **Cualquier modelo que exponga la varianza de costo por llamada al usuario es inviable.** Las dos propuestas la agrupan en unidades por acción, así que la varianza se queda del lado de la casa. Correcto. Pero esto descarta para siempre exponer *tokens* como unidad de cobro.

| | Suscripción con límites | Monedas |
|---|---|---|
| Comprensión / conversión | ✅ La mejor | ➖ La contabilidad mental es fricción |
| Ingresos predecibles | ✅ | ➖ |
| Mapea a los tres ejes de costo | ➖ Parcial | ✅ Honestamente |
| **Si los supuestos de costo fallan** | ❌ Precio fijo contra costo variable, sin mecanismo de ajuste salvo cambiar precios y grandfatherear | ✅ **Recotizar `play` de 1 a 2 monedas es cambiar un valor de configuración** |
| Válvula al llegar al tope | ❌ Cortar (churn) o absorber (margen) | ✅ Top-up |

Contra la suscripción pura: "caracteres" y "minutos" son unidades **opacas para quien está aprendiendo un idioma** — ¿cuántos caracteres es una frase?

Contra las monedas, una objeción específica de *este* producto: alguien en medio de una discusión con el arrendador, o armándose de valor para tirar los perros, **no debería estar contando monedas**.

**Recomendación: híbrido, presentado como suscripción.** Un plan, un precio, que incluye N monedas/mes. Las monedas son el **medidor interno y la unidad de overage**; la UI muestra una barra de saldo, no un contador de monedas, y solo las hace visibles cerca del límite o al recargar.

La objeción de "el híbrido es demasiado complejo" no sobrevive al contacto con el código: una suscripción con límites **ya requiere** identidad durable, un contador persistente por usuario, un decremento atómico y un middleware de aplicación. Eso es el 90 % de la maquinaria de monedas. **El delta es una columna entera y un costo por acción configurable.**

El criterio decisivo es que las monedas ganan la prueba de "los supuestos de costo estaban mal" — y esa prueba es la que más pesa, **porque hoy todas las cifras de 9.2 son suposiciones**.

Conviene mantener además una asignación diaria gratuita por `deviceId`: el gancho del producto es probarlo una vez en una situación real. Ahí es también donde cae toda la presión de abuso (9.6).

#### 9.6 Prerrequisitos técnicos

**Identidad** — hoy **no existe ninguna**: sin auth, sin cookies, sin sesión, sin user id en ninguna request.

| Escalón | Costo de construcción | Habilita | Debilidad |
|---|---|---|---|
| **`deviceId` anónimo** (UUID en localStorage, cabecera `X-Device-Id`) | ~2 h | Free tier, rate limiting por dispositivo, analítica de `S`/`v`/`λ` | Se resetea borrando el storage o en incógnito. **Es un badén y una unidad de analítica — nunca una frontera de derechos.** |
| **Magic link por email** | 1–2 días + mantenimiento de entregabilidad | Identidad durable, saldo entre dispositivos, **capacidad de vender algo**, soporte y reembolsos | La entregabilidad de email es un impuesto permanente |
| **Cuentas completas** | 1–2 semanas + responsabilidad permanente | Poco más que el anterior para una utilidad de traducción | Custodia de contraseñas que no hace falta asumir |

→ **`deviceId` ya** (sirve igual para control de abuso), **magic link en el momento en que se cobre el primer dólar**, y **saltar las cuentas completas indefinidamente**.

**Almacén de cuotas** — los `Map` en proceso fallan en todo lo que hace falta: durabilidad entre reinicios, uso compartido entre instancias, decremento **atómico**, rastro de auditoría para disputas y corrección bajo concurrencia. Propuesta: Postgres con dos tablas.

- `accounts(id, email, plan, coins_remaining, period_start)` — la ruta rápida
- `usage_events(id, account_id, request_id, action, units, cost_estimate_usd, status, created_at)` — la fuente de verdad, desde la que cualquier saldo se puede reconstruir

Explícitamente: **no** poner el saldo en Redis y **no** reutilizar los `Map`. Las cachés de traducción y de audio se quedan exactamente como están.

**Puntos de aplicación** — un middleware `requireQuota(action)` montado por ruta en [app.ts:28-30](../backend/src/app.ts#L28-L30), **fuera del pipeline**: `runTranslationPipeline` sigue siendo agnóstico a facturación y testeable.

**Semántica de débito: reservar / confirmar / reembolsar.** Un débito ingenuo antes de correr el pipeline falla de tres formas:

1. **Cache hits** — se cobra sin gasto upstream. Esto **es correcto** por el principio de 9.4, pero hay que documentarlo deliberadamente para que un refactor futuro no lo "arregle".
2. **Fallos** — si Gemini devuelve 429 ([gemini.ts:101-103](../backend/src/llm/gemini.ts#L101-L103), relanzado sin backoff) o ElevenLabs un 5xx, el usuario no recibió nada y **no debe pagar**. Un pre-débito sin ruta de reembolso roba monedas en silencio justo durante los incidentes que ya molestan al usuario.
3. **Concurrencia** — tres Plays en paralelo, o un doble clic, no pueden leer el mismo saldo y escribir `saldo − 1` cada uno.

La forma correcta: **reservar** con un `UPDATE accounts SET coins_remaining = coins_remaining - :cost WHERE id = :id AND coins_remaining >= :cost` atómico (sin read-modify-write ni locking en aplicación); cero filas → `402`. **Confirmar** en `res.on('finish')` cuando `statusCode < 400`, **sin mover el saldo**. **Reembolsar** enganchándose al middleware de error de [app.ts:32-38](../backend/src/app.ts#L32-L38), que ya es el embudo único de los tres routers. Idempotencia por `Idempotency-Key` con índice único sobre `usage_events` — eso es lo que hace seguro el doble clic en Play.

> **No-goal deliberado:** nunca facturar por el costo *medido* upstream. La medición llega después de hacer el trabajo y haría el precio no determinista. `cost_estimate_usd` se guarda para análisis de margen; al usuario se le cobra el precio fijo en monedas.

**Rate limiting y abuso — el mínimo antes de cobrarle a nadie.** Hoy no hay ninguno, y el CORS de un solo origen ([app.ts:12](../backend/src/app.ts#L12)) es un control de navegador, no de acceso: `curl` lo ignora por completo. **Cualquiera con la URL puede vaciar los saldos de ElevenLabs y OpenAI.** Hace falta: `express-rate-limit` por IP **y** por `deviceId` (más estricto en `/api/tts` y `/api/transcribe`); **tope de tamaño y duración en el `multer` de [transcribe.ts:5](../backend/src/routes/transcribe.ts#L5)**; un **circuit breaker de gasto diario por proveedor** (gratis en cuanto exista el punto 10) que devuelva 503 al pasar un umbral; y un tope de concurrencia por identidad en `/api/translate`. Nótese la asimetría: un rate limiter en memoria se resetea al reiniciar y no abarca instancias — **esa aproximación es aceptable para control de abuso e inaceptable para facturación**.

**Pagos** — workstream propio (Stripe Checkout + Customer Portal + webhooks, que **deben** verificar firma y ser idempotentes). Las preguntas colombianas —penetración de tarjeta, PSE/Nequi/Bancolombia, disponibilidad de Stripe, precio en COP vs USD, IVA y obligaciones de facturación— son ítems de alcance reales, no detalles. **No se diseñan aquí.**

#### 9.7 Qué debe responder el estudio de mercado

Cada pregunta resuelve exactamente una variable de 9.2:

| Pregunta | Resuelve | Por qué pesa |
|---|---|---|
| ¿Cuánto pagaría al mes por **esto**, preguntado contra Google Translate gratis y no en el vacío? Probar 3 puntos de precio | `P_sub` | El lado de ingresos del margen |
| Traducciones/mes de un usuario activo — **y la distribución, no la media** | `S` | Hay que precificar la asignación contra el usuario **p90**: es el que choca contra el tope y se va |
| ¿Qué proporción de traducciones arranca por voz? | `v` | Fija la exposición a STT y valida o mata el ratio 1:2 directamente |
| Duración media de la grabación | `d` | Multiplica con `w`; además fija el tope de subida de 9.6 |
| **Plays por traducción, y en qué tiers.** ¿Comparan los tres registros o solo reproducen el que van a usar? | `λ` | **La variable más importante del modelo** si ElevenLabs domina. Y comparar registros *es* la propuesta de valor, así que `λ→3` es plausible |
| ¿Repiten el mismo tier? | `λ`, `H_a` | Las repeticiones son gratis upstream pero facturables — margen puro |
| ¿Qué tan repetitivo es el input real entre usuarios? | `H`, `H_a` | **Más barato medirlo desde los logs del punto 10 que preguntarlo** |
| ¿Un medidor visible genera ansiedad en el momento real de uso? | Presentación del híbrido | Cualitativo pero decisivo para 9.5 |
| ¿Con qué asignación se siente "ilimitado"? | `N_monedas` | Buscar el **menor** N que >90 % de usuarios nunca alcanza |
| ¿Cuántas traducciones gratis antes de pagar? | Tamaño del free tier | Los usuarios gratis son una línea de costo pura |

#### 9.8 Conflictos con `AGENTS.md`

**Conflicto directo e inevitable:** §"Explicitly out of scope" lista *"User accounts, auth, contributor review queues"*. Cobrar dinero los requiere por definición. La línea siguiente del propio documento pide *"flag it rather than implementing it"* — por eso esta sección entera se etiqueta como roadmap post-hackathon y **no aporta ningún ítem al plan de acción**.

**Conflicto distinto y mucho más débil, que merece una distinción explícita:** §Out of scope también prohíbe *"Redis or any distributed cache (single table / in-memory map is sufficient)"*. Pero **un ledger de cuotas no es una caché**: una caché es una optimización cuya pérdida es invisible; un ledger es un sistema de registro cuya pérdida es un incidente de facturación. El paréntesis de esa misma línea dice *"single table"*, así que una tabla de Postgres está prácticamente avalada por el propio texto. La prohibición apunta a Redis como capa de caché, no a la persistencia en general.

#### 9.9 Riesgos de negocio

1. **ElevenLabs es muy probablemente el ítem dominante, y es justo la acción que nadie propuso cobrar.** 600 caracteres × 3 tiers por traducción es mucha síntesis por dólar de valor percibido.
2. **Sensibilidad de margen al camino de reparación.** Si `k` pasa de 0.3 a 1.5 tras un cambio de prompt o de corpus, el costo unitario casi se dobla **sin que nada lo señale en code review**. → *Mitigación:* añadir costo por caso al runner de `eval/cases.json`, que `AGENTS.md` ya designa como árbitro de cambios de pipeline. Es idiomático aquí, no infraestructura nueva.
3. **Los 429 del free tier, con dos modos de fallo desde una sola causa.** En validación se traga en silencio ([validate.ts:273-275](../backend/src/pipeline/validate.ts#L273-L275)) y degrada la calidad mientras se sigue cobrando; en generación devuelve 500 y es un evento de reembolso. **Una key de pago con backoff es prerrequisito para cobrar.**
4. **El bucle de reintentos duplica factura.** La primera respuesta descartada ya se generó y se facturó.
5. **`/api/transcribe` es una responsabilidad de costo abierta hoy mismo** — precio por minuto, sin tope de tamaño ni de duración. Este riesgo existe **independientemente de cualquier monetización**.
6. **ID de modelo sin verificar.** Si `gemini-3.5-flash-lite` no existe, el costo de la etapa de validación es indefinido y la validación puede estar silenciosamente inactiva en producción. → Es el ítem #0 del plan.
7. **Legal y proveedores:** IVA y facturación en Colombia para suscripciones; términos de ElevenLabs sobre redistribución de audio sintetizado. Señalados, no diseñados.

**Cierre: decisión pendiente de producto.** Ningún ítem de esta sección entra al plan de acción.

---

### 10. Instrumentación de costos por request

> Este punto no salió de la reunión. Apareció al analizar el punto 9 y **se sostiene por sí solo**: es útil aunque la monetización nunca ocurra.

#### Estado actual — tres huecos verificados

1. **`TranslateLogPayload`** ([types.ts:106-117](../backend/src/types.ts#L106-L117)) registra `input`, `intent`, `retrievedIds`, `deterministicIssues` y `repairedTiers` — **ni tokens, ni conteo de llamadas, ni latencia, ni caracteres de TTS, ni tamaño de audio**.
2. **`geminiResponseSchema`** ([gemini.ts:20-36](../backend/src/llm/gemini.ts#L20-L36)) parsea **solo** `candidates`. Gemini ya devuelve `usageMetadata` con los conteos exactos de tokens en cada respuesta y **el código lo descarta**.
3. ⚠️ **La ruta de cache hit nunca loguea.** [pipeline/index.ts:12-15](../backend/src/pipeline/index.ts#L12-L15) retorna antes de llegar a `logTranslateRequest` en la línea 41. **Hoy es literalmente imposible medir el propio hit rate de caché** — es decir, `H`, la variable de la que depende todo el margen.

#### Propuesta

1. Extender `geminiResponseSchema` con `usageMetadata { promptTokenCount, candidatesTokenCount, thoughtsTokenCount?, totalTokenCount }`.
   > ⚠️ **No omitir `thoughtsTokenCount`.** `gemini-2.5-flash` es un modelo de razonamiento y esos tokens **se facturan como salida**; dejarlos fuera subestima el costo de forma sistemática.
2. Registrar por llamada: modelo, tokens, **número de intento** (para medir `ρ`, hoy invisible), ok/fallo, latencia y etiqueta de etapa (`generate` | `validate` | `repair:<tier>`).
3. Para no re-enhebrar todas las firmas, usar **`AsyncLocalStorage`** con un `CostLedger` por request: atraviesa limpiamente el fan-out `Promise.all` de reparaciones ([validate.ts:452](../backend/src/pipeline/validate.ts#L452)) y mantiene el diff pequeño.
4. Extender `TranslateLogPayload` con `requestId`, `cacheHit`, `llmCalls`, `billedAttempts`, tokens por etapa, `latencyMs` y `estimatedCostUsd`, calculado desde **una sola constante `PRICES`** — un único archivo que tocar cuando un proveedor recotiza.
5. **Mover `logTranslateRequest` para que también dispare en la ruta de cache hit.**
6. `/api/tts`: loguear `{requestId, tier, voiceId, chars: text.length, cacheHit}` — todo ya está en alcance en [tts.ts:66-74](../backend/src/routes/tts.ts#L66-L74), son ~5 líneas.
7. `/api/transcribe`: loguear `{bytes, mimetype, attempts}`.
   > La duración no se conoce server-side. Se puede enviar desde `transcribeAudio` ([api.ts:40](../frontend/src/lib/api.ts#L40)), pero **la duración reportada por el cliente sirve para telemetría, no para facturar**: es falsificable.
8. **Propagar un `requestId` a las llamadas de `/api/tts`.** Sin esa correlación, `λ` —la variable más importante del modelo— es directamente inmedible.

#### Por qué se sostiene sin monetización

Desbloquea cuatro cosas que este mismo reporte ya identificó:

- Confirma el **ítem bloqueante #0**: si `GEMINI_MODEL_FAST` resuelve, o si la validación por LLM es un no-op silencioso.
- Da el `p_clean` que **B1** necesita como evidencia antes de proponer una enmienda a `AGENTS.md`.
- Cuantifica el ahorro real de **B2** y **B3**, hoy estimados de cabeza.
- Dos semanas de logs reales dan `k`, `H` y `λ` — y, sobre todo, **si el costo dominante es ElevenLabs o Gemini**, que es el dato que determina todo el esquema de precios del punto 9.

**Esfuerzo:** ~1 día. **Prioridad: Alta.**

✅ **Sin conflicto con `AGENTS.md`.** §Out of scope excluye "formal observability/analytics infra", pero esa misma línea dice que *"a plain log of `{intent, retrieved_examples, validator_verdict}` per request is enough for now"*. Esto **añade campos a esa misma línea de log** y no introduce ninguna infraestructura: se mantiene en `console.log` de líneas JSON. **Si alguien propone Datadog, OTel o un pipeline de métricas, ese sí es el conflicto** y debe volver a discusión.

---

## 4. Plan de acción priorizado

| # | Trabajo | Punto | Depende de | Esfuerzo | Prioridad |
|---|---|---|---|---|---|
| **0** | Verificar que `GEMINI_MODEL_FAST` resuelve; loguear el error tragado en `validate.ts:274` | (bloq. de 1) | — | 30 min | 🔴 Bloqueante |
| **0b** | Instrumentar costo por request (tokens, llamadas, chars TTS, bytes STT) + loguear la ruta de cache hit | 10 | — | 1 día | 🔴 Alta |
| **1** | Homologar ancho de la caja de input | 6 | — | 15 min | 🔴 Alta |
| **2** | Flechas reales del carrusel (botones + scroll + a11y) | 7 | — | 1–2 h | 🔴 Alta |
| **3** | `AppError` + middleware + mensajes amables + `/api/log` | 5 | — | 4–6 h | 🔴 Alta |
| **4** | Mover la key de Gemini del query string a header | (anexo) | — | 15 min | 🔴 Alta |
| **5** | Abstracción de proveedor STT | 3 | — | 1 día | 🟠 Media-Alta |
| **6** | Agrupar reparaciones en una sola llamada (B2) | 1 | 0 | 0.5 día | 🟠 Media-Alta |
| **7** | Single-flight + normalización de clave + seed cache (B3) | 1 | — | 1 día | 🟠 Media-Alta |
| **8** | Pasada de responsividad móvil | 4 | 1, 2 | 1–2 días | 🟠 Media-Alta |
| **9** | Streaming de eventos NDJSON | 1 | 6, 7 | 2–3 días | 🟡 Media |
| **10** | Historial local + starred (Fase 1) | 8 | — | 1–2 días | 🟢 Baja |
| **11** | Validador condicional (B1) | 1 | 0, 9 | 0.5 día | ⚪ Requiere enmienda |
| **12** | Preview as-you-type | 2 | 7, 9 | 2–3 días | ⚪ Decisión de producto |

### Olas de trabajo

- **Ola 1 — ≤2 días: #0, #0b, #1, #2, #4.** Arreglos de alto valor y bajo costo, sin dependencias. Los ítems 1 y 2 tocan el mismo CSS: hacerlos juntos. **#0b va pegado a #0 porque el mismo cambio confirma el ítem bloqueante**: instrumentar la llamada a Gemini y dejar de tragarse el error de validación son la misma línea de trabajo, y a partir de ahí todas las estimaciones de #6, #7 y #11 dejan de ser de cabeza.
- **Ola 2 — ~1 semana: #3, #5, #6, #7.** Todos independientes entre sí y paralelizables entre personas.
- **Ola 3: #8, #9.** El streaming va **después** de #6 y #7, porque estos acortan justamente la cola de latencia que el streaming intenta disimular.
- **Backlog con decisión pendiente: #10, #11, #12.**

**Camino crítico hacia una app visiblemente más rápida: #0 → #6 → #7 → #9.**

---

## 5. Riesgos y restricciones

### Conflictos con `AGENTS.md` que este reporte expone deliberadamente

| # | Propuesta | Conflicto | Resolución sugerida |
|---|---|---|---|
| 1 | **B1 validador condicional** | Directo con la restricción 1 ("every generation pass goes through … the validator step") | Enmienda acotada + evidencia de eval. No implementar en silencio. |
| 2 | **Preview as-you-type** | Restricción 1 — generación que llega al usuario sin validador | Mitigado por: solo Textbook, etiquetado, sin TTS ni copiar. Requiere aprobación explícita. |
| 3 | **As-you-type en principio** | Tensión con la restricción 5 (el contexto conduce la generación) — los prefijos no llevan intent coherente | Es el argumento central para limitarlo a Textbook. |
| 4 | **Web Speech API** | §Repo layout — el frontend no debe llamar proveedores directamente | **Descartar.** |
| 5 | **Streaming a nivel de token** | Restricción 1 + regla de salida estructurada | **Rechazado.** Queda escrito aquí para que no se re-proponga como "mejora". |
| 6 | **`/api/log`** | §Out of scope excluye "formal observability infra" | Un endpoint que solo hace `console.log` estructurado encaja con `logging.ts`. Confirmar con el equipo. |
| 7 | **Historial Fase 2** | §Out of scope excluye cuentas de usuario y auth | Por eso se recomienda solo Fase 1. |
| 8 | **Seed cache en vez de Redis** | *Ninguno* — se eligió **específicamente** para no violar §Out of scope | Nota afirmativa: es cumplimiento, no deriva. |
| 9 | **`PipelineEvent` duplicado a mano** en `frontend/src/lib/types.ts` | *Ninguno* — §Style prohíbe deliberadamente un paquete compartido | Mantener sincronizado a mano, como el resto del contrato. |
| 10 | **B2 agrupar reparaciones** | *Ninguno* | Nota: una sola muestra ahora cubre varios tiers, así que una mala muestra puede degradar varios a la vez. El re-check determinista post-reparación (`validate.ts:513-517`) ya lo cubre. |
| 11 | **Monetización — identidad y cuentas de usuario** (punto 9) | Directo e inevitable con §Out of scope: "User accounts, auth" | Por eso el estatus es **exploratorio** y ningún ítem del punto 9 entra al plan de acción. Se señala, no se implementa. |
| 12 | **Monetización — almacén de cuotas** (punto 9) | *Mucho más débil de lo que parece* | §Out of scope prohíbe "Redis or any distributed cache", pero **un ledger de cuotas no es una caché**, y el paréntesis de esa misma línea dice "single table". Distinción explicada en 9.8. |
| 13 | **Instrumentación de costos** (punto 10) | *Ninguno* | Añade campos a la línea de log que `logging.ts` ya emite, sin infraestructura nueva. El conflicto real aparecería si alguien propusiera Datadog/OTel. |

### Restricciones de infraestructura

- **Vercel no puede sostener el streaming.** El cap de duración de función no se puede sortear, y `DEPLOYMENT.md` ya advierte que el pipeline roza los ~10 s de Hobby. → **Recomendación: Render como target único de producción**, degradando `backend/vercel.json` a fallback documentado.
- **La caché en memoria hace trabajo real en Render y es inútil en Vercel serverless.** Esto refuerza la recomendación anterior y es la razón por la que el seed cache (B3c) importa.

---

## 6. Anexo — deuda técnica detectada fuera del alcance de la reunión

Hallazgos reales del análisis, no discutidos en la reunión, listados para decisión posterior:

1. **Código muerto.** `frontend/src/components/MicButton.tsx` no se importa en ningún sitio — el markup del micrófono está inline y **duplicado** en `App.tsx`. En backend, `pipeline/intent.ts` y `pipeline/generate.ts` quedaron huérfanos tras el commit `c02f2ca` y nadie los importa.
2. **Dependencias declaradas y nunca usadas.** `@google/genai` está en `backend/package.json` pero **no se importa en ninguna parte** — todas las llamadas son `fetch` crudo. Igual con `lottie-react` en el frontend.
3. **Validación LLM potencialmente muda.** `llmValidationIssues` captura **cualquier** excepción y devuelve `[]` ([validate.ts:273-275](../backend/src/pipeline/validate.ts#L273-L275)). Si `GEMINI_MODEL_FAST` apuntara a un ID inexistente, la validación por LLM quedaría **silenciosamente desactivada sin ninguna señal**. → Es el ítem #0 del plan.
4. **Variables de entorno no documentadas.** `GEMINI_MODEL_FAST`, `USE_LLM_INTENT`, `USE_LLM_VALIDATION`, `ELEVENLABS_VOICE_ID_TEXTBOOK/_PAISA/_NEA` y `ELEVENLABS_MODEL_ID` se leen en código pero **no están en `backend/.env.example`**.
5. **Upload sin límites.** `multer` en `transcribe.ts:5` no configura `limits` ni `fileFilter`.
6. **Sin ESLint, sin Prettier, sin tests, sin CI.** Los dos runners de eval requieren API keys en vivo; no existe ninguna prueba hermética ni offline.
7. **Asimetría de `strict`.** `backend/tsconfig.json` tiene `strict: false`; el frontend, `strict: true`.
8. **`backend/api/index.ts` está fuera del `include` del tsconfig** — no se typechequea en el build.
9. **`dotenv/config` no se importa en `app.ts`**, solo en `index.ts`, `api/index.ts` y los evals. Cualquier código que importe `app.ts` directamente no carga `.env`.
10. **Tres targets de despliegue configurados a la vez**, y el `README.md` describe solo el plan Vercel.
11. **Sin timeouts ni `AbortController`** en ninguna llamada, ni en frontend ni en backend.

---

*Reporte generado el 8 de agosto de 2026 sobre el commit `f9fc919`. Todas las referencias a archivos y líneas fueron verificadas contra ese commit y pueden desplazarse con cambios posteriores.*
