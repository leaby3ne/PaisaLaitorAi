# Things I learned while building Habla Real

Kept here so Future Me can quickly revisit important lessons from building the project.

---

## Webhooks vs. synchronous requests — and why this project doesn't use webhooks

### What happened

While working on Habla Real, someone asked: "does this project use webhooks?" It doesn't. Every external call the backend makes — to Gemini (translation), Whisper (speech-to-text), and ElevenLabs (text-to-speech) — is a normal request that the backend sends and then waits for, in the same function, before replying to the user.

### Why it happened

It's an easy assumption to make: "we call three different AI APIs" can sound like it needs some kind of event-driven callback system, especially after seeing webhooks used elsewhere (Stripe confirming a payment, GitHub notifying about a push). But a webhook solves one specific problem — *"let me know later, whenever you're done"* — and this app doesn't have that problem, because every one of its external calls finishes in a few seconds. The backend is fine just sitting there and waiting (`await`) for the answer, with the user's browser tab still open and waiting on the other end the whole time.

### How we fixed it

There was nothing to fix — it was a question about the architecture, not a bug. But it was worth writing down the real distinction between the three common patterns for talking to a slow or external service, since this choice comes up in almost every project:

1. **Synchronous request/response** *(what this project uses)* — call the other service and wait for the result inline, then respond to your own caller. Simplest to write and reason about. Breaks down once the other side is slow (many seconds to minutes), because something in the middle — a browser, a load balancer, a serverless function's timeout — may give up waiting before it finishes.

2. **Polling** — kick off a slow job, immediately hand the caller a "job ID," and let them repeatedly ask *"is it done yet?"* (e.g. `GET /jobs/:id`) until it is. Simple to build on both ends since you control both ends, but wastes requests checking on nothing, and there's always a small delay between "actually finished" and "caller happens to check again."

3. **Webhooks** — kick off a slow job on *someone else's* server, and give them a URL on your server to call when it's done. They `POST` to that URL whenever the job finishes, so nobody has to poll. The cost: your server now has to expose a public endpoint for strangers' servers to hit, verify the caller is genuinely who it claims to be (usually via a signature check), and handle the fact that webhook deliveries can arrive late, out of order, or more than once — so the handler needs to be safe to run twice (this property is called **idempotent**).

### Takeaway

Reach for a webhook only when *both* of these are true: the slow work happens on infrastructure you don't control, and it's genuinely too slow to make someone wait on a normal response. If your own server is the one making the outbound call and the answer comes back in a few seconds — like every call in this project — synchronous request/response isn't a shortcut that needs to be "upgraded" to something fancier later; it's just the correct tool. Adding webhook plumbing here would be pure complexity with no payoff. If this pipeline ever became slow enough that users were watching a spinner for 30+ seconds, the next step would be *polling*, not webhooks — because we control both the frontend and backend, whereas webhooks specifically matter when the *other* service is the one deciding when to notify you, which isn't the situation this app is in.
