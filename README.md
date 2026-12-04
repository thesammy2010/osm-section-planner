# Section planner (POC)

Projects Beavers / Cubs / Scouts numbers term by term and shows how many young
people can be invited from the waiting list.

## Rules

| Section | Age range | Default capacity |
|---|---|---|
| Beavers | 5½ – 8 | 9 |
| Cubs | 8 – 10½ | 24 |
| Scouts | 10½ – 14 | 24 |

- We run on school terms. A young person's **last term** in a section is the term in which they reach
  its transition age. If the birthday falls in a holiday, the last term is the one before it.
  They move up at the start of the next term.
- Someone registered in two sections (kept in the lower one for badges) is counted **only in the higher section**.
- Waitlist: free spaces each term go to children who are old enough for that section, in waiting-list join order.
  Invited children then move up like everyone else, so you can see the knock-on effect on Cubs and Scouts.
- It assumes nobody drops out.

Section ranges and capacities are in `src/lib/types.ts`. Capacities can also be changed in the UI.
Term dates are approximate English school terms (`src/lib/terms.ts`).

## Run

```sh
npm install
npm run dev     # http://localhost:5173
npm test
```

The page opens with demo data. You can also upload a CSV (see `examples/members.example.csv`) or load from OSM.

## OSM API

1. In OSM: Settings → My Account Details → Developer Tools → create an application.
2. `cp .env.example .env` and fill in `OSM_CLIENT_ID` / `OSM_CLIENT_SECRET`.
3. `npm run dev` and click **Load from OSM**.

The Vite dev server proxies `/osm/*` to OSM (`vite.config.ts`). It gets an OAuth2 client-credentials token
on the server, so the secret never reaches the browser, and it logs the rate-limit headers.
All OSM-specific mapping is in `src/lib/osm.ts`:

- `GET /oauth/resource` returns sections and their terms. Sections typed `beavers`/`cubs`/`scouts`/`waiting` are used.
- `POST /ext/members/contact/grid/?action=getMembers` (`section_id`, `term_id`) returns members with `date_of_birth`.
  Waiting lists have no terms, so they use `term_id=-1`. The waitlist order uses `started` (date added to the list).
- Leaders (`patrol_id -2`) and Young Leaders (`-3`) are excluded.
- A young person in more than one section has the same `member_id` in each.
- The proxy strips `custom_data` (contact details) from member responses, so they never reach the browser.
- The OSM app needs a redirect URL set, even for client credentials, or the token request returns `invalid_client`.

Member data stays local. `.env`, `data/` and `*.csv` are git-ignored.
