# Nutrition

A simple food log: you log mostly by telling Claude what you ate (it works out the macros, also
from photos), and the **Nutrition** web app shows how the day and the week are going.

- App: https://eyal23.github.io/gym-pal/nutrition/ (add it to the home screen). `?demo` shows made-up data.
- Claude connector: `https://ncrjzzuypvvzvxsrhxea.supabase.co/functions/v1/nutrition-mcp/mcp`
- Sign-in: your Gym Pal account (same Supabase project, same login) in both.

## Adding the connector to Claude

claude.ai → Settings → Connectors → **Add custom connector** → name it "Nutrition" and paste the
URL above → **Connect** and sign in with your Gym Pal email and password. Then ask Claude things
like "log 150g chicken breast and 200g rice for lunch" or "how am I doing this week?".

Tools: `log_food`, `get_day`, `get_summary`, `update_entry`, `delete_entry`, `find_entries`,
`list_saved_foods`, `save_food`, `delete_saved_food`, `get_targets`, `set_targets`,
`lookup_barcode`, `log_weight`, `get_weights`, `delete_weight`.

## What the app does

- **Day**: calories eaten against the day's target and what's left; protein, carbs and fat bars;
  items by meal. Tap an item to fix or remove it; **+** adds one by hand (typing a name offers
  saved foods and things logged before, and changing the amount scales their macros).
- **Barcode scan** (in Add food): reads EAN/UPC barcodes with the phone camera (ZXing, on the
  phone), then looks the product up in your saved foods and otherwise on
  [Open Food Facts](https://world.openfoodfacts.org) (free, public). It starts at one serving
  (or 100 g); changing the amount scales the macros. New products are saved to your foods with
  their barcode (one serving = the amount you logged), so the next scan, and Claude, find them.
  If the camera isn't allowed, type the digits instead. Plain lookup, no AI.
- **Week** (Sunday to Saturday): calories per day against the target, daily averages over the
  logged days, days over the calorie target, days the protein target was met, and an 8-week
  weight chart with a 7-day average.
- **Weight**: one weigh-in per day, shared with Gym Pal (`public.body_weights`).
- **Daily targets** (menu): new targets apply from today; past days keep the ones they had.

Anything that needs estimating (photos, restaurant dishes, recipes) is done by Claude, not the app.

## Data

Schema `nutrition` in the gym-pal Supabase project, kept apart from Gym Pal's tables:

| Table | What |
|---|---|
| `nutrition.entries` | one row per item eaten: day, optional time, meal, name, amount, kcal, protein/carbs/fat, notes, source (app / claude / import) |
| `nutrition.foods` | saved foods and recipes, macros per serving, optional barcode (unique per person) |
| `nutrition.targets` | daily targets, each valid from `starts_on` until the next |
| view `nutrition.day_totals` | per-day totals with the target that applied that day |

- Row level security: each person sees only their own rows. No hard deletes: removing sets `deleted_at`.
- The schema isn't exposed in the Data API. The app goes through the `public.nutrition_*` views
  (security_invoker); the connector through the `public.mcp_nutrition_*` functions.
- Unlike the pantry, connector (OAuth) tokens may write here, since logging by talking to Claude is
  the point. Body weight: connector tokens stay read-only on `body_weights`; the two functions
  `mcp_nutrition_log_weight` / `mcp_nutrition_delete_weight` are the one narrow exception and only
  touch the caller's own rows.
- Claude in chats can also use the functions as `claude_agent` with `gympal.owner_id` set.

Migrations: `*_nutrition_schema.sql`, `*_nutrition_connector.sql`, `*_nutrition_weight.sql`,
`*_nutrition_barcode.sql`.
Tests: `supabase/tests/nutrition_test.sql`, `supabase/tests/nutrition_mcp_handler.test.mjs`.
