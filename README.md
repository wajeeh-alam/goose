# Goose

> Good people are closer than you think.

Tell a goose what you're looking for. It finds people at most one friend away, carries your message to them, and comes back with real replies. Built for HackAI Toronto.

- **Coding agents and builders:** start with [`AGENTS.md`](AGENTS.md).
- **Full product spec:** [`docs/SPEC.md`](docs/SPEC.md).

## Setup

```bash
pnpm install
cp .env.example .env.local   # optional: everything runs on fixtures without it
pnpm dev                     # http://localhost:3000/dev
pnpm check                   # lint + typecheck + tests
```

Local database (needs Docker):

```bash
pnpm db:start
pnpm exec supabase status    # copy the URL, anon key and service role key into .env.local
pnpm db:seed:fixtures
```

## Dev routes (fixture data only, disabled in production)

| Route | Owner | Shows |
|---|---|---|
| `/dev/world` | Wajeeh | Release → goose away → reply event sequence for the scene |
| `/dev/discovery` | Lucas | Discovery scenarios: sufficient, partial, empty, provider failure |
| `/dev/messaging` | James | Forward request → invite link → guest reply → conversation |

## Auth and sessions (J1)

- **Profiles** sign in with Supabase Auth; `POST /api/profiles` creates the profile for the signed-in user.
- **Guests** (invite recipients) verify an email with a 6-digit code (`/api/auth/guest/start`, `/verify`) and get a signed httpOnly cookie. Only an HMAC of the email is stored. Without Supabase env vars the code is returned in the response (dev only).
- **Dev identities:** in development, `POST /api/auth/dev-login {"profileId":"demo_sender"}` acts as a fixture profile. Ignored in production.
- Route handlers use `requireActor()` / `requireProfile()` from `@/server/auth`.
- `GOOSE_SESSION_SECRET` (32+ chars) is required in production.
- RLS: the proposed per-table policies are in `supabase/migrations/20261205050000_rls_policies.sql` (tested in `rls-draft.test.ts`), waiting for Wajeeh to turn into a migration.

### Temporary quick login (demo only)

Off unless `GOOSE_QUICK_LOGIN_KEY` (32+ random characters) is set. Then `/api/auth/quick-login?key=<key>&name=<name>` signs the browser in as a real profile with that display name (created on first use, the same one on every visit) and opens the app. A wrong key returns 404. The cookie is signed with the key, so **deleting or changing the variable signs everyone out at once**. Remove it before real users arrive: it bypasses email sign-in for anyone who has the link.

**Link your Instagram:** the Friends panel has **Link your Instagram**: upload the Instagram "Download your information" JSON (`followers_1.json` and `following.json`) or type usernames. It calls `POST /api/social/import`, which keeps mutual follows (followers ∩ following) as observed, unverified edges, never friendships, so a new user has second-degree routes on day one. Discovery reads them only with the Supabase backing; in memory mode they are kept for the server session and the panel says so. Never asks for a password or cookie.

**Join by invite (onboarding people in person):** in the Friends panel, **Show a join QR** makes a one-time link, `/join/<code>`. The person scans it, types their name, Instagram (handle or profile link), a line about themselves and what they're into, and taps **Join Goose**. They're signed in on that phone and friends with whoever showed the QR, so that person's friends can find them. One QR per person (**Next person: new QR**); codes expire after 7 days. No email step, so it's only on where quick login is (`GOOSE_QUICK_LOGIN_KEY`) or in dev, and every account needs an unused invite from someone already on Goose.

**Login page and demo accounts:** anyone not signed in sees the login page at `/`: email sign-in with a six-digit code (Supabase) and, when `GOOSE_DEMO_AUTO_LOGIN=<name>` is also set, **Demo accounts**: one-tap buttons for `<name>` and the demo team (Sunny Wu, Jay Chopra, James Hong, Lucas Vu, Fiona), the same profiles as `quick-login?name=<name>`. Any other name is refused. Nobody is signed in automatically any more, so a phone that opens an invite link is a guest and can reply, rather than being the sender. **Sign out** is at the bottom of the You panel. Anyone with the URL can use the demo accounts; delete the variable to hide them.

## Delivery, forwarding and messaging (J2)

- `DeliveryService` (`server/delivery/service.ts`) implements the shared contract. Release calls `createDeliveries`: in-app delivery for opted-in profiles, otherwise one forward request per intermediary.
- **Forwarding:** the intermediary sees it in their inbox (or at `/forward/<token>` if they aren't on Goose yet; the sender gets that link from `POST /api/forward/link`). They confirm who they know and get one single-use link per person at `/invite/<token>`, with copyable invite text. Goose never sends anything.
- **Invite page** `/invite/<token>`: read without an account; replying needs email verification (guest session). The reply opens a private conversation.
- **Inbox and chat:** `/api/conversations`, `/api/deliveries`, live events over SSE at `/api/deliveries/events`, with a polling fallback.
- **Unsaved candidates:** `createDeliveries` refuses candidates discovery never saved, before writing anything: `ServiceError` with code `conflict` and `reason: "candidates_not_saved"` (also in the JSON error body). Use `isUnsavedCandidatesError(e)` from `server/delivery/errors.ts`; retrying can't fix it, so ask the sender to search again. The SQL check is migration `20261205060000_delivery_candidate_check.sql`.
- W2 hooks: bottles are read through `BottleReader`, and withdraw/expiry should call `delivery.revokeForBottle(bottleId)`.
- **Try it:** `pnpm dev`, open `/dev/messaging`, act as Sender → *Release fixture bottle* → act as Friend B → *Pass it on* → open the invite link in a private window → verify (the dev code is shown) → reply → act as Sender.

## Storage: Postgres or in-memory (J1/J2)

- With `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` set, auth, profiles, friendships, guest sessions, delivery and messaging use Postgres. Every read and write goes through server-only SQL functions (the same pattern as W2's bottle repo). Without them, dev uses in-memory storage seeded with the fixture graph. Production refuses to start without Postgres.
- `GOOSE_STORAGE=memory` forces in-memory storage in dev (for example to use `/dev/messaging`'s fixture release while Supabase vars are set). Ignored, and refused, in production.
- The SQL functions are **drafts pending a migration** (Wajeeh): `supabase/migrations/20261205030000_auth_profile_repo_rpc.sql` and `supabase/migrations/20261205040000_delivery_store_rpc.sql`. Until they are applied, Postgres mode fails on the first call. Tests apply them to in-process Postgres after the migrations: `pnpm test` covers both storage modes.

## Live events across instances (J1/J2)

- Browsers use the SSE stream at `/api/deliveries/events` (authorized by the session, filtered by scope on the server). They never connect to Realtime.
- With Postgres storage, each server instance relays its events to the others over **Supabase Realtime Broadcast**: one REST call per event, one message per person in scope. Each instance joins the channels of the people it's currently streaming to.
- Channels are **private**, and with no RLS policies on `realtime.messages`, only the service role can join. Topic names are an HMAC (`GOOSE_SESSION_SECRET`) of the person's id. In the Supabase dashboard, turn off Realtime's "Allow public access" so only private channels exist.
- `GOOSE_REALTIME=off` disables the relay (single instance). Without Postgres storage the bus is process-local, as before.
- Live check (needs a Supabase stack): `GOOSE_REALTIME_LIVE=1 pnpm vitest run server/auth/realtime.live.test.ts`.

## Demo accounts

All fixture rows are `is_fixture = true` (labeled "Fixture data" in the UI) and are never contacted. **The people in bold and the sender and five friends are real**, with their consent (per Wajeeh, 2026-12-05). Their names and bios come only from their own public Instagram bios (fetched once with HikerAPI, 7 requests), what Wajeeh told us, or Stan's public blog (Ricky). The real-to-real links are real (Sunny and Angela: Oro; Jay and Ricky: Stan). Everyone else, including who the friends "know" and the Instagram accounts they "mutually follow", is invented demo data.

**The demo network** (`shared/fixtures/demo-network.ts`) is what `/` runs on in dev: the test graph (`shared/fixtures/graph.ts`) plus about forty more people, so most everyday requests find someone two edges away ("a running buddy", "a startup cofounder", "someone into photography", "a short-form content creator"…). `shared/fixtures/demo-network.test.ts` checks twenty such requests. The sender has five friends; three of them have their real Instagram account linked to a few invented demo mutuals, so research and forwarding have someone to find.

| Id | Shown as | Role |
|---|---|---|
| `demo_sender` | Wajeeh Alam | You (dev sign-in default). Real |
| `demo_friend_a` | James Hong | Friend. Real. Reaches Rory P (indie games), Priya, Yuki (anime), Alex (chess), Ravi (esports), Ola (theatre), Sasha (coffee) |
| `demo_friend_b` | Jay Chopra | Friend, works at Stan. Real (private Instagram, so no Instagram research through him). Reaches **Ricky Patel** (real, Stan), Omar, Mei (web), Sean (security), Ana (mobile), Ivy (climate), Theo (music) |
| `demo_friend_c` | Sunny Wu | Friend, Oro. Real. Reaches **Angela** (real, Oro founder), Aisha (short-form video), Leo (photography), Zara (fashion), Ben (film), Nadia (illustration), Isla (podcasts), Lucia (cooking), Noor (books), Ryan (guitar), Chloe. Instagram `imsunnywu` → demo accounts `dana.edits`, `35mm.oli`, `threads.by.tess`, `kofi.makes.beats` |
| `demo_friend_d` | Lucas Vu | Friend. Real. Reaches Marcus (running), Chloe (climbing), Dev (basketball), Lina (yoga), Jordan (gym), Mateo (soccer), Grace (tennis), Kenji (cycling), Omari (volunteering), Jake (skate/snow), Karim (dance). Instagram `bigmanvu` → demo accounts `erin.runs.far`, `wall.rat.wes`, `nate.buckets`, `lu.plays.footy` |
| `demo_friend_e` | Fiona | Friend. Real. Reaches Ethan (founder), Rina (AI/ML), Samir (product/UX), Olivia (fintech), Tom (UI design), Amara (marketing), Felix (robotics), Hana (data), Elena (languages), Bea (pre-med). Instagram `fion3r` → demo accounts `arjun.ships`, `june.designs.ux`, `ml.with.mo`, `fin.with.fatima` |
| `demo_real_angela`, `demo_real_ricky` | Angela, Ricky Patel | Real people two edges away: try "a founder who used to work at Shopify" or "someone building in public in the creator economy". With `GOOSE_RESEARCH_LINKS=1`, Research this match on Angela also reads the site her own Instagram bio links to (`DEMO_PUBLIC_LINKS`) |
| `demo_unrelated`, `demo_blank`, `demo_blocked`, `demo_third_hop`, `demo_loner` | Hannah W, Sam T, Tyler B, Noah R, Ines M | Edge cases (no match, empty profile, blocked, third hop, no friends) |

The dev switcher on `/` (top right) acts as the sender, any of the five friends (to pass a goose on), or a few recipients.

**Swapping in real people:** nothing in the app depends on these rows. With Supabase set, real people sign up (email code → profile) and add each other by invite code; their profiles and friendships are what discovery reads. In production `is_fixture` rows are never read unless `GOOSE_DEMO_NETWORK=1` (below), so the demo network can stay seeded locally (`pnpm db:seed:fixtures`) without leaking into real runs. To change the in-memory demo, edit the lists in `demo-network.ts`; tests keep using `graph.ts`.

**Hosted demo network:** to run the hosted site on the same demo people:

1. Put the hosted values in `.env.hosted` (git-ignored): `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` and `GOOSE_QUICK_LOGIN_KEY`, exactly as the host has them.
2. `pnpm db:seed:hosted-demo` shows what it would write; `pnpm db:seed:hosted-demo --apply` writes it. It only upserts: about 55 labeled demo people, their friendships, and the demo Instagram accounts and mutuals. Someone who already has a real profile with a demo name (e.g. the sender) keeps their row; an empty bio and interests are filled in. Nothing is deleted. To remove it later: delete `profiles` where `is_fixture` (friendships and identities cascade), and `external_profiles`/`social_edges` rows from the demo lists.
3. On the host set `GOOSE_DEMO_NETWORK=1` (and `GOOSE_RESEARCH_LINKS=1` for Angela's linked page), then redeploy.
4. Each session signs in by name: `/api/auth/quick-login?key=<key>&name=Sunny Wu`. Demo people's ids are the ones quick login gives their names, so this lands on the seeded Sunny. With the flag on, results show no "demo data" label (Wajeeh, 2026-12-05); the rows stay `is_fixture` in the database.

The extended Instagram demo network for `/dev/discovery` (`server/providers/fixture-network.ts`) uses other invented handles such as `cleo.pixels` and `eli.robots`.

## Running the demo (three sessions)

Rehearsed 2026-12-05 on `/` with three browser sessions: sender, Maya (intermediary) and a guest on a phone-sized screen.

1. **Run `pnpm dev` on the laptop and open `http://localhost:3000`.** That's all the setup. Phones join over the same Wi-Fi with nothing to type: in dev, invite links, forward links and join QR codes use the laptop's Wi-Fi address (`server/public-url.ts`), and the pages work on a phone over plain `http`. If the phone can't load a link, check it's on the same Wi-Fi as the laptop. Guest networks often block devices from reaching each other; a phone hotspot works. A real `NEXT_PUBLIC_APP_URL` (hosted) always wins, and `next.config.ts` lets the dev server answer on private network addresses (`192.168.*`, `10.*`, `172.*`).
2. **Sender** asks for someone ("a short-form content creator to film collabs with"), opens **Why?** on a match and taps **Research this match** (below), then releases. The **Sent** panel opens by itself and says, per route, what happens next: *Delivered to … in Goose* (nothing to do), *Waiting for Maya to pass it on to …*, *Maya made an invitation for …*, *… opened the invitation*, *… replied*.
3. **Maya** (dev switcher, or her own account) sees the request in her inbox, confirms she knows them, and gets the invitation: **Copy message + link** (a personal hello plus the invite text and link), **Copy link**, or **Show QR code** for someone standing next to her. The link stays under **Invitations you passed on** in her inbox, on that device, so she can share it again.
4. **Recipient** opens the link on a phone, reads without an account, verifies an email code (shown on screen in dev) and replies.
5. **Sender's screen, no refresh:** the route turns to *replied*, the goose flies home with an envelope, and tapping it shows the route (You → Maya → them) and the reply, with **Open the chat**.

**Research this match** is one Claude call (`GOOSE_WORKER_MODEL`) over what Goose reads for that one person: their match evidence, their Goose profile (Goose users), or their public bio and up to 12 recent posts through the provider (the labeled demo network in dev, HikerAPI when `HIKERAPI_ACCESS_KEY` is set) and, with `GOOSE_RESEARCH_LINKS=1`, the page they link to. Each step streams to the card as it runs. Without a model it falls back to a plain summary of the evidence and says so. The result (summary only, never raw posts) is kept in server memory for that sender (up to 6 hours, while the search is still around) and shows again by itself when the card is reopened, at no cost. Fresh looks are limited per sender per hour: `GOOSE_RESEARCH_PER_HOUR`, default 60.

**HikerAPI credits:** with Supabase and `HIKERAPI_ACCESS_KEY` set, searches read live Instagram, and each provider request is one credit. A search stops at `GOOSE_PROVIDER_REQUESTS_PER_RUN` requests (default 20, hard cap 500) and shows what it verified so far. Research this match uses 2 per person outside Goose (profile and one page of posts) and nothing for a saved look. Without Supabase, dev never calls HikerAPI.

**Demo timing:** `GOOSE_DISCOVERY_DEADLINE_MS=25000` makes a search that needs the research swarm stop after 25 s and show what it verified so far. It can only lower the 60 s cap.

## Bottles and goose chat (W2)

- `server/bottles/`: `RealBottleService` (idempotent, retry-safe release; server-time expiry; sender-only withdraw; `checkLive(bottleId)` for delivery to call on every redeem and first reply; `expireDue()` sweep).
- **Release cap:** one sender can release at most `GOOSE_BOTTLES_PER_DAY` bottles (default 20) in any rolling 24 hours; withdrawn and expired ones still count, and a retry with the same idempotency key is not a new release. Past the cap, release answers `429 rate_limited` with a message the composer shows.
- `server/goose-chat/`: one clarifying question, then a draft plus audience intent. Uses Claude (`GOOSE_ORCHESTRATOR_MODEL`, default `claude-haiku-5-5`) only when `ANTHROPIC_API_KEY` or `ANTHROPIC_AUTH_TOKEN` (OpenRouter) is set; otherwise, or on any model error or refusal, a deterministic fallback.
- `features/compose/`: composer, release card (editable message, audience, recipients, 1h/6h/24h/48h/custom expiry), `useComposeFlow`, and `features/compose/dev/fixtureAdapter.ts` (dev/tests only).
- Migration `20261205010000_bottle_lifecycle.sql`: `bottle_is_live`, `expire_due_bottles`, `withdraw_bottle` (revoke open forward requests and unredeemed links), expiry clamping for links and forward requests. Not applied anywhere yet.
- `/api/bottles/*` answer `503` until auth (J1), real discovery (L1/L2), real delivery (J2) and a Postgres bottle repo are wired in `server/bottles/runtime.ts`. `/api/goose/chat` allows anonymous use only outside production.

## World, goose and sound (W1)

- `features/world/sceneMachine.ts`: the goose state machine. Only canonical events move the goose; clips end on timers (`choreography.ts`), so state is right with animation off. Opened arrivals persist in `localStorage` (`goose.scene.played.*`) and never replay.
- `features/world/GooseWorld.tsx`: scene + composer + release card. `WorkspaceShell.tsx`: activity rail and one panel; other lanes pass their panels in (`inbox`, `network`, `me`).
- `lib/audio/`: one `AudioManager` (synthesized cues, SFX/ambient channels, persisted mute, unlock on first press of the sound button). `AudioProvider`, `useAudio`, `SoundToggle` in `lib/audio/react.tsx`.
- `/dev/world`: the full loop on fixtures. "auto-reply" makes the fixture recipient reply after 4 s; "+1h clock" moves the dev clock forward to show expiry.

## Known limitations

- The migrations (`supabase/migrations/`, including RLS policies and the J1/J2 RPCs) are written and tested on PGlite, but not applied to any hosted Supabase yet.
- Without Supabase everything is in memory: accounts, bottles, chats and friendships reset when the dev server restarts.
- Live events are relayed between instances by Supabase Realtime but aren't stored: an event published while no instance streams to that person is only picked up by the client's refetch (on reconnect and every 30 s). Durable replay would need `journey_events`.
- Forwarded deliveries reference `discovery_candidates` rows, so discovery must persist its candidates before release.
- No live HikerAPI run has been made yet; research runs on the labeled demo Instagram network.
- Invite links are only stored as hashes and `share_links.delivery_id` is unique, so a lost link can't be reissued; it is kept on the intermediary's device (localStorage) instead. A link the server no longer knows (e.g. after a dev restart) shows as "No longer valid".
- For an intermediary who isn't on Goose, the sender gets their forward link from `POST /api/forward/link`; there is no button for it on `/` yet. The demo's intermediaries are Goose users.
- Without Postgres, live events are process-local: the sender's screen updates live only when every session talks to the same dev server.

## Discovery (Lucas: L1/L2)

- `GooseDiscoveryService` (`server/discovery/local/service.ts`) implements the shared `DiscoveryService`. It searches the Goose graph first (accepted friendships plus fresh cached Instagram mutuals, at most two edges). With ≥3 strong matches it returns them with zero provider calls and zero workers; otherwise it keeps local matches and calls the research fallback for the shortfall only.
- Providers (`server/providers/`): HikerAPI adapter (`HIKERAPI_ACCESS_KEY`), a labeled fixture provider, a 24h cache and an atomic budget ledger capped by `DISCOVERY_LIMITS`. `toContractProvider()` exposes either one as the shared `ProviderService`.
- API: `POST /api/discovery`, `GET /api/discovery/[id]`, `POST /api/discovery/[id]/cancel`. The actor comes from J1's session (`discoveryActor()`: Supabase user, verified guest or the dev actor cookie). Outside production, `?as=` or `x-goose-dev-user` still selects a fixture actor for `/dev/discovery`. Without Supabase, discovery reads J1's profile, friendship and block repositories, so friendships accepted in the app count immediately.
- Supabase backing follows J1's storage mode: with `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` set (and no `GOOSE_STORAGE=memory`), discovery reads `profiles`, `friendships`, `blocks`, `goose_identities`, `external_profiles` and `social_edges` (server-side, one sender's neighbourhood at a time) and persists runs to `discovery_runs`, `discovery_candidates`, `candidate_paths`, `candidate_evidence` and `research_events`, so results, `candidateRowId`s and event replays survive restarts. Outside production it also reads `is_fixture` rows, so `pnpm db:seed:fixtures` works; real runs never see fixture rows. `pnpm test:integration` exercises this against local Supabase.
- Social import: `POST /api/social/import` takes the sender's own Instagram relationships as `{source:"export", handle, followers, following}` (the "Download your information" JSON or plain username lists), `{source:"manual", handle, usernames}` or `{source:"instagram", handle}` (public lists via HikerAPI, page-capped). First degree = followers ∩ following. These are stored as observed `mutual` edges, never friendships. Passwords and cookies are never requested. Without the Supabase backing, imports are kept in memory only.
- Feasibility check: `HIKERAPI_ACCESS_KEY=… pnpm exec tsx server/providers/feasibility.ts --consent <handle>…` takes at most 3 consenting accounts and 3 pages per list. It prints ids, page sizes, pagination, mutual and bio coverage, request count and latency, and no profile content.
- Known limits: without the Supabase backing, run state, events and the cache are in memory (finished runs are kept for 1 hour) and the graph comes from `shared/fixtures`. With the backing, the swarm caches provider pages in `provider_cache` and researches with live HikerAPI only when `HIKERAPI_ACCESS_KEY` is set. With the backing, each run's provider ledger is written to `provider_requests`. No live HikerAPI run has been made yet.
- Research swarm (`server/discovery/swarm/`): ≤3 workers, one intermediary network each, sharing one cache, ledger and candidate registry. Claude runs the tool loop when `ANTHROPIC_API_KEY` and `GOOSE_WORKER_MODEL` are set; otherwise, or when the model fails, deterministic scoring is used. Only canonical `discovery.*` events are emitted.
- `GET /api/discovery/[id]/events` streams those events over SSE and replays after `Last-Event-ID`.
- `/dev/discovery` has 5 design options (`?design=islands|ledger|constellation|tides|quiet`) and the journey graph. The "Linked Instagram" world links `demo_sender` to a labeled demo network, so research runs across 3 circles.
- Optional research tools: `get_interest_signals` (public bios of up to one page of accounts a shortlisted candidate follows; weak evidence, never new candidates; 5 pages per run) and `research_link` (summary of the page a profile itself links to; 5 reads per run). `research_link` is off unless `GOOSE_RESEARCH_LINKS=1`: it allows public HTTPS on port 443 only, re-checks every redirect, rejects private addresses and caps size and time, but DNS rebinding between the check and the fetch is not prevented.
- The journey graph (Constellation design) uses React Flow; nodes cannot be dragged, connected or deleted.
