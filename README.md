# Beauty Shelf admin

The console for running Beauty Shelf: review products people send in, edit the catalogue, and look after accounts. It's a Next.js app next to the mobile app and uses the same Supabase project.

| Page | What it does |
|---|---|
| Review | Products people sent in. See it standing on a shelf, pick its photo, add shop links, then add it to the catalogue, link it to something already there, or reject it with a reason. |
| Products | Search, add and edit catalogue products, images, shades and sizes. Archive what shouldn't appear in search. |
| Brands | Add, rename, and delete brands with no products. |
| People | Find accounts, see totals, suspend, restore, delete, give or remove admin access. |
| Activity | A record of every change made here. |

## How access works

- The console holds **no service-role key**, only the public URL and key the app ships with. People sign in with their normal Beauty Shelf email and password.
- Admins are rows in `public.admins`. Every read and write is an `admin_*` database function that checks this table itself, so the interface isn't what protects the data.
- Suspending and deleting accounts need the service role, so they run in the `admin-users` Edge Function, which checks the caller first.
- **Libraries stay private.** Products added manually reach an admin only when their owner sends them with `submit_personal_product`. Admins see totals for a person, never what's in their library, and not their display name. A submitted photo is readable while it waits for review. It can become the catalogue photo unless its owner said no to sharing it when they sent the product (`photo_shared`, D70); products sent before the app asked count as not asked. After review, a catalogue product's page lists the photos people sent of it, so one without a photo can still get one.

The migration, Edge Function and database tests live in the app repo (`supabase/`), so there is one migration history. See D22 in its `docs/DECISIONS.md`.

## Run it locally

With OrbStack running:

```bash
npm run dev:local
```

This starts the local Supabase stack if needed, applies new migrations, serves the `admin-users` function, adds a local admin and two products to review, and opens the console on http://localhost:3100. Sign in as `admin@beautyshelf.local` with `ShelfAdmin2026`. It keeps your local data and doesn't touch the hosted project.

`npm run check` runs types, lint and a production build. Run `npm run test:db` in `beauty-shelf` for the database tests.

## Catalogue photos

Every catalogue photo stands on the app's glass shelf, so the console cuts it out before storing it (`src/lib/cutout.ts`): a transparent packshot is kept as it is, a plain background is flooded away, and anything else, like a photo on a bathroom counter, goes through a background-removal model (IS-Net, Apache-2.0, run with `onnxruntime-node`). It's then straightened, trimmed so its base meets the glass, and saved as a WebP at most 900 px tall.

The model is about 180 MB and is downloaded once to `~/.cache/beauty-shelf-admin/` (set `CUTOUT_MODEL_PATH` to keep it elsewhere). `npm run dev:local` fetches it; otherwise run `npm run cutout-model`. Without it, only packshots on a plain background can be cut out, and other photos are refused with a message.

## Finding a product on the web

On a review, "Search for this product" looks it up with the Brave Search API: shops selling it (add one to Where to buy, or take photos from its page) and product photos (pick one to see it cut out on the shelf). Searches run only when you click, and repeats of a search are kept while the console runs. Brave includes $5 of free credit a month, about 1,000 searches; each search here uses two.

Put the key in `.env.local` as `BRAVE_SEARCH_API_KEY` (never `NEXT_PUBLIC_`, so it stays on the server). `npm run dev:local` keeps it when it rewrites the Supabase lines.

## Hosted project

In `beauty-shelf`:

```bash
npx supabase db push
npx supabase functions deploy admin-users
```

Then add the first admin. With `.env.local` pointing at the project:

```bash
npm run create-admin -- you@example.com           # an account that exists (signed up in the app)
npm run create-admin -- you@example.com --create  # or create the account too
npm run create-admin -- --list                    # who the admins are
npm run create-admin -- you@example.com --remove  # no longer an admin (the account stays)
```

It asks for the project's secret key (Dashboard → Project Settings → API keys; or set `SUPABASE_SECRET_KEY`) and never saves it. Or, in the SQL editor:

```sql
insert into public.admins (user_id)
select id from auth.users where email = 'you@example.com';
```

Set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` to the hosted values, from `eas.json`. Deploy the console somewhere private to you, on a Node server rather than an edge or serverless runtime with a small size limit, since cutting photos out needs the model and `onnxruntime-node`. Search engines are told not to index it, and anyone who reaches it still needs an admin account.

## Checking products found on the web (optional AI)

"Add from the web" checks every product it finds by its photo and details. To also have a
model look at each photo (one product, a clean front view, the right product and category),
add an Anthropic API key to `.env.local` and restart:

```
ANTHROPIC_API_KEY=sk-ant-...
# ANTHROPIC_MODEL=claude-haiku-5-5   (the default)
```

Never prefix it with NEXT_PUBLIC_: it stays on the server.
