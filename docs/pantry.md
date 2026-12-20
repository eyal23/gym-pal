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
- **Privacy:** each person sees only their own rows. Signed-out visitors and connector (OAuth) tokens
  can't write; nothing is hard-deleted from the app (remove sets `deleted_at`).
- **Offline:** its own service worker (`pantry/public/sw.js`, scope `/gym-pal/pantry/`) keeps the app
  files; Gym Pal's worker skips `/pantry/` paths.
