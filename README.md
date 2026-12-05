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

## Put it online with Vercel

1. In Supabase, open **SQL Editor**, paste all of `supabase/schema.sql` and run it.
2. Import this repository in Vercel.
3. Under **Settings, Environment Variables**, add `SUPABASE_URL` and `SUPABASE_SECRET_KEY` (or
   `SUPABASE_SERVICE_ROLE_KEY`). Use the secret key, never the public one, and never commit it.
4. Optional: add `SANTA_ANTHROPIC_API_KEY` for the AI buttons.
5. Redeploy.

Anyone who finds the site can create an event, and with an API key set, use the AI buttons at your cost.
Set a spending limit on the key.

## Or use a host with a disk

Any Node or Docker host with HTTPS and a **persistent disk** also works. Point `SANTA_DATA_DIR` at the disk and run a
single instance.

## What stays secret, and what does not

- No screen or request gives the host the pairs before Reveal day, which unlocks on the gift date (India time).
- Links open without a password. The host holds every link, so the host could open someone else's. This is trust based.
- Whoever controls the server or database can read the draw and notes (`data/events.json`, or Supabase).
- Anyone who has a link can use it, so send each one privately.
- Keep the host link safe. It cannot be recovered from the app.
- After the draw, the list and rules are sealed. To change them, create a new event.
