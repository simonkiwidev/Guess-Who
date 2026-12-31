# Guess Who

A private phone web app for the owner and friends. The owner is not a developer and works
from a phone: explain things in plain words. Live at guess-who.kiwidev.workers.dev.

## Rules
- **Free plans only.** If something would need a paid plan, stop and say so.
- **Tech:** plain HTML, CSS and JavaScript, no framework or build step. Cloudflare Worker named exactly `guess-who`. No Firebase. Keep the site unlisted (`public/_headers`).
- **Look:** vintage sports trading cards in navy, cream, muted red and antique gold. All colours, fonts and spacing are variables in `public/css/theme.css`. No purple gradients, neon, glassy panels or generic rounded app cards. Pop-ups look like printed card stock. All text is real text, never part of an image.
- **Colour blindness:** the owner is colour blind. Never show anything by colour alone. Use shape, pattern, words and strong light/dark contrast.
- **Animation:** the card turn is one clean 3D turn of about 300ms: no bounce, wobble or flicker. Animate only transform and opacity. Reduced motion swaps instantly. No animation is better than a sloppy one.
- **Layout:** everything fits one phone screen with no scrolling, with browser toolbars showing. Names at least 11px. Only the Packs shelf may scroll. Never stretch art out of proportion.
- **Art:** never edit or publish `art-source/`. Never draw replacement art; ask the owner. `tools/cut-art.py` cuts it into `public/`.

## Where things are
- `public/` is every file visitors can open; nothing outside it is published.
- `public/packs/<id>/pack.json` holds a pack: id, name, characters (id, name, image, optional thumb, facts). The game reads everything from it. Packs may have 12, 16 or 24 characters.
- Built-in packs on the shelf are listed as `BUILT_IN` in `public/js/pack.js`: The Originals and Ted Lasso. Both are open to everyone, with no passcode (the owner decided this). To add one: sheets in `art-source/`, names in `tools/cut-art.py`, a `pack.json`, then list it.
- `public/js/game.js` rules, `main.js` screen, `press.js` tap and hold, `dialogs.js` pop-ups, `storage.js` saving, `pack.js` loading.
- `worker/` is the server: `index.js` passcode and routes, `room.js` one linked game (deals secrets, judges guesses), `door.js` counts wrong passcodes. Rooms close after a day without play.
- `public/js/rooms.js` joins and leaves rooms, `link.js` keeps the connection alive, `qr.js` draws the code.
- Not in the same room (`apart`): `public/js/ask.js` asks and answers, `voice.js` records. One question at a time, taking turns; Yes or No passes the turn, a breach makes the same player ask again. The room keeps all of it. Voice notes are WAV because iPhones and Androids record in different formats; they are deleted once replaced or at a new game.
- Photo packs: `public/maker.html`, `js/maker.js`, `js/crop.js` make them; `worker/packs.js` keeps them (ids start `p-`) in free Durable Object storage. Not R2: it asks for a payment card. A room takes its own copy of the pack, so edits never upset a game.
- Photos are of real people. Making and listing packs needs the passcode; photo addresses are long random ones, given out only by a pack or its room. Never commit real photos.
- A phone must never be sent the other player's secret before the game ends.
- Anyone can play, start a room or join one with no passcode (the owner asked for this). Only photo packs need it: making, listing, editing, or starting a room with one. Rooms started and wrong tries are limited per address.
- The passcode is the Cloudflare secret `PASSCODE`. The repo is public: never commit it. `npm run dev` uses a practice one.
- Publishing: Cloudflare publishes `main`. Push a commit to `main` on its own first: pushing it to another branch at the same moment can leave `main` unbuilt. Preview builds of other branches fail if they add a Durable Object migration.
- For a few seconds during a publish some files can be missing. `public/js/boot.js` reloads a page that did not start; keep it small and free of imports.
- Test: `npm run dev`, then `npm test` in a second terminal. It needs Playwright and saves pictures in `screenshots/`. Look at them.

## Stages
1. **Done:** one phone each, not linked; players talk.
2. **Done:** link two phones by QR code or room code, using Cloudflare only (free Durable Objects), no passcode to play.
3. **Done:** pack maker with photos.
4. **Done:** play when not in the same room, with written or voice questions and breach of rules. (Superfan mode was dropped by the owner.)

`public/art/card-back-square.webp` is cut and ready but not used yet.
