# Pantry app

A small home-screen web app for the pantry and grocery list, published next to Gym Pal:
https://eyal23.github.io/gym-pal/pantry/ (try it with made-up items: add `?demo` to the address).

- **Code:** `pantry/` (Vite + Preact, no Expo). Built and copied into the Pages artifact by
  `.github/workflows/web-app.yml`, so a push to `main` that touches `pantry/**` redeploys it.
- **Sign-in:** the same Supabase project and accounts as Gym Pal (email and password).
- **Data:** schema `pantry` (tables `items`, `grocery_items`, view `restock_candidates`), not exposed in
  the Data API. The app uses the public views `pantry_items`, `pantry_grocery_items`, `pantry_restock`
  (security_invoker, so row level security applies) and the function `pantry_mark_bought`, which
  marks a grocery item bought and adds it to the pantry. Migrations: `20261220114434_pantry_schema.sql`,
  `20261220120504_pantry_api.sql`.
- **Current and wanted pantry:** the app has three tabs. *Current* is what you have (grouped by place;
  amount 0 = out of stock, blank = "have some, not counted"). *Wanted* is what you want to always have
  (`items.wanted`, optional `wanted_quantity`); anything out or below its wanted amount shows under
  "Need to buy" and goes on the grocery list with the missing amount. *Groceries* is the list, with a
  "To restock" section from `pantry_restock` (reasons `missing`, `below_wanted`, `low_stock`, `expiring`;
  `to_buy` = amount to buy). Migration `20261220170939_pantry_wanted.sql`.
- **Staples vs on demand:** `wanted = true` is a staple (keep in pantry); `wanted = false` is bought on
  demand for a dish. Only staples come back to the grocery list when they run out, run short or are
  about to expire (`20261221185224_pantry_on_demand.sql`). The Current tab filters by kind (All /
  Keep stocked / On demand) and splits empty items into "Staples you're out of" and "Used up
  (on demand)", which you can remove. The item sheet asks "Keep in pantry" or "Buy on demand".
- **Privacy:** each person sees only their own rows. Signed-out visitors and connector (OAuth) tokens
  can't write; nothing is hard-deleted from the app (remove sets `deleted_at`).
- **Offline:** its own service worker (`pantry/public/sw.js`, scope `/gym-pal/pantry/`) keeps the app
  files; Gym Pal's worker skips `/pantry/` paths.
