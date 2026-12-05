# Secret Santa

A private draw, a secret link for each person, anonymous notes and a reveal day.
Needs Node 20 or newer. No packages to install.

## Run it

    npm start            # http://localhost:3000
    npm test

## Switch on the AI buttons

"Help me word this" and "Gift ideas" use Claude. They need an Anthropic API key, which is billed by usage:

    SANTA_ANTHROPIC_API_KEY=your-key npm start

Optional: `SANTA_AI_MODEL` (default `claude-haiku-5-5`). Without a key, the two buttons are hidden.
Only the hint draft, or the wishlist and budget, are sent. Names from the list are not added.

## Put it online

Private links only work for others once the app runs on a public HTTPS address. Use any Node or Docker host that
gives you a **persistent disk**, and point `SANTA_DATA_DIR` at it. Without one, a restart loses the draw.
Run a single instance.

## What stays secret, and what does not

- No screen or request gives the host the pairs before Reveal day, which unlocks on the gift date (India time).
- Links open without a password. The host holds every link, so the host could open someone else's. This is trust based.
- Whoever runs the server can read `data/events.json`, which holds the draw and notes.
- Anyone who has a link can use it, so send each one privately.
- Keep the host link safe. It cannot be recovered from the app.
- After the draw, the list and rules are sealed. To change them, create a new event.
