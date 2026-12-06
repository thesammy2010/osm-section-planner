# Section planner

Plan Beavers, Cubs and Scouts numbers term by term from your [Online Scout Manager](https://www.onlinescoutmanager.co.uk) data:
who's moving up, how full each section will be, and how many young people you can invite from the waiting list.

Leaders sign in with their own OSM account and only see sections they already have access to in OSM.
Nothing is stored on the server.

Not affiliated with Online Scout Manager or The Scout Association.


See [docs/assumptions.md](docs/assumptions.md) for everything the projection assumes.

## How the projection works

| Section | Age range | Default capacity |
|---|---|---|
| Beavers | 5½ – 8 | 9 |
| Cubs | 8 – 10½ | 24 |
| Scouts | 10½ – 14 | 24 |

- Sections run on school terms. A young person's **last term** in a section is the term in which they reach
  its transition age. If the birthday falls in a holiday, the last term is the one before it.
  They move up at the start of the next term.
- Someone registered in two sections (kept in the lower one for badges) is counted **only in the higher section**.
- Anyone already past their section's transition age is counted in the next section up, and listed.
- **Leavers:** set an average number per term for each section (0.5 = one every other term), or override single terms in the table.
  Leavers are taken from the oldest in the section, and their space is offered to the waitlist.
- **Waitlist:** free spaces each term go to children old enough for that section, in the order they joined the list.
  Invited children then move up like everyone else.
- Bars are split by boys / girls (from OSM's Gender field), with waitlist invites in a lighter shade.

Age ranges and default capacities are in `src/lib/types.ts`. Capacities and leavers can be changed in the page and are saved in the browser.
Term dates are approximate English school terms (`src/lib/terms.ts`).

## Setup

1. In OSM: Settings → My Account Details → Developer Tools → create an application.
   Add redirect URLs for each place it runs, e.g. `http://localhost:5173/auth/callback` and `https://<your-domain>/auth/callback`.
2. `cp .env.example .env` and fill it in. `SESSION_SECRET` is any random string of 32+ characters (`openssl rand -base64 48`).
3. Run:
   ```sh
   npm install
   npm run dev     # http://localhost:5173
   npm test
   ```

With `OSM_DEV_CLIENT_CREDENTIALS=true` in `.env`, the sign-in screen on `localhost` also offers
"Continue with app credentials", which uses the OSM app's own credentials instead of a user sign-in.
It's ignored on any other hostname.

## Deploying (Cloudflare Workers)

```sh
npx wrangler secret put OSM_CLIENT_ID
npx wrangler secret put OSM_CLIENT_SECRET
npx wrangler secret put SESSION_SECRET
npm run deploy
```

One Worker serves the built React app (Workers Static Assets) and handles `/auth/*` and `/osm/*` (`worker/index.ts`):

- **Sign-in:** OAuth2 authorization code flow against OSM. Tokens are kept in an AES-GCM encrypted, HttpOnly session cookie
  and refreshed automatically, so there is no server-side storage.
- **Proxy:** only two read-only OSM endpoints are allowed. The members response has every member's contact details;
  the Worker strips them before anything reaches the browser, and keeps only name, date of birth, gender, dates and patrol.

The custom domain is not set in `wrangler.jsonc`. For thesammy2010 it's a Worker route managed in Terraform.

## OSM API notes

- `GET /oauth/resource` returns the user's sections and their terms. Sections typed `beavers`/`cubs`/`scouts`/`waiting` are used.
- `POST /ext/members/contact/grid/?action=getMembers` (`section_id`, `term_id`) returns members with `date_of_birth`.
  Waiting lists have no terms, so they use `term_id=-1`. The waitlist order uses `started` (date added to the list).
- Gender is the core field at `custom_data[7][34]`.
- Leaders (`patrol_id -2`) and Young Leaders (`-3`) are excluded.
- A young person in more than one section has the same `member_id` in each.
- The OSM app needs a redirect URL set, even for client credentials, or token requests return `invalid_client`.

## Share a snapshot without hosting

```sh
npm run snapshot               # data/section-planner-<date>.html, with names
npm run snapshot -- --no-names # numbers only, names replaced with "Cub 3" etc.
```

This writes one self-contained HTML file with the data built in, using the app's client credentials from `.env`.
Anyone can open it in a browser, and change capacity and leavers.
**The file with names contains children's names and dates of birth. Share it with leaders only, privately.**
`data/`, `.env` and `*.csv` are git-ignored.

## License

MIT
