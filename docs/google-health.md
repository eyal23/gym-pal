# Google Health export

Gym Pal can add each finished workout to your Google Health account as a **strength training**
session: start and end time, duration, and a note listing the exercises, sets, reps and weights.

- Only workouts finished **after** you connect are sent (not your imported history).
- Edits and deletes in Gym Pal are mirrored to Google Health for 30 days after a workout ends.
- Each workout has a fixed id in Google Health (`gympal-<workout id>`), so it is never sent twice.
- Gym Pal asks Google only for **write** access to activity and fitness data. It can't read
  anything from Google Health.

It uses the [Google Health API](https://developers.google.com/health) (the replacement for the
Google Fit REST API, which shuts down at the end of 2026). Everything runs in the `google-health`
Edge Function; the app never sees a Google token.

## One-time setup (owner)

Google requires each app to have its own Google Cloud project. All of this works from a phone
browser. Use the Google account you'll connect from Gym Pal.

1. **Google Health profile.** Open the Google Health app on a phone and sign in with your
   personal Google account (not a Workspace/work account), and finish creating your profile. If
   you used Fitbit, migrate the Fitbit account first. Without a profile the API refuses the account.
2. **Create a project:** <https://console.cloud.google.com/projectcreate> → name it `gym-pal` → Create.
   Make sure it's the selected project in the top bar for the next steps.
3. **Turn on the API:** <https://console.cloud.google.com/apis/library/health.googleapis.com> →
   **Enable** ("Google Health API").
4. **Branding:** <https://console.cloud.google.com/auth/branding> → Get started → App name
   `Gym Pal`, your email as support and developer contact → Create. Skip logo and domains.
5. **Audience:** <https://console.cloud.google.com/auth/audience> → User type **External**,
   publishing status **Testing** → under **Test users** tap **Add users** → add your Gmail → Save.
6. **Permission:** <https://console.cloud.google.com/auth/scopes> → **Add or remove scopes** →
   search `googlehealth.activity_and_fitness.writeonly` → tick it → Update → **Save**.
7. **Client:** <https://console.cloud.google.com/auth/clients/create> → Application type
   **Web application**, name `Gym Pal server` → under **Authorized redirect URIs** add exactly
   `https://ncrjzzuypvvzvxsrhxea.supabase.co/functions/v1/google-health/callback` → Create.
   Keep the dialog open: it shows the **Client ID** and **Client secret**.
8. **Give them to the server** (not to anyone in a chat):
   <https://supabase.com/dashboard/project/ncrjzzuypvvzvxsrhxea/functions/secrets> → add
   - `GOOGLE_HEALTH_CLIENT_ID` = the client ID
   - `GOOGLE_HEALTH_CLIENT_SECRET` = the client secret

   → Save. No redeploy needed.
9. **Connect:** open Gym Pal → **You** → **Google Health** → **Connect Google Health**. Google warns
   that the app isn't verified: tap **Continue** (it's your own app), keep the permission ticked,
   and you land back in Gym Pal with "Google Health connected".

Finish a workout and it shows up in Google Health within a few seconds of the app syncing.
**Send now** on the You tab forces a check.

## Limits while the app is unverified

- **Testing mode signs you out weekly.** Google expires sign-ins of apps in Testing after 7 days.
  The You tab then shows "Google sign-in expired" and a **Connect again** button; workouts
  finished meanwhile are sent once you reconnect (if they're within 30 days). To avoid this you
  can tap **Publish app** on the Audience page; Google then keeps sign-ins, but shows the
  "unverified app" warning on connect. Untested here: Google may ask for verification before it
  lets an app with health permissions go to production.
- **100 people at most.** An unverified app can have up to 100 users, in Testing or production.
  In Testing, each friend's Gmail must be on the **Test users** list (step 5), and they need their
  own Google Health profile.
- **More than 100 people** needs Google's verification: an OAuth review plus a yearly third-party
  security assessment (CASA), which Google says costs USD 500 to 4,500 per year.

## How it works

| Piece | What it does |
| --- | --- |
| `supabase/functions/google-health` | `status`, `start` (Google sign-in URL with PKCE), `callback` (stores tokens, checks the Google Health profile), `sync`, `disconnect` (revokes). JWT check is off at the gateway because Google's redirect has no Supabase token; every other route checks the user's token itself and refuses Claude connector tokens. |
| `google_health_links` | One row per connected user. Refresh and access tokens are AES-GCM encrypted with a key derived from the client secret. Server only. |
| `google_health_oauth_states` | Sign-in attempts (state + PKCE verifier), single use, 15 minutes. Server only. |
| `google_health_exports` | Workout → Google data point and a hash of what was sent, so only changes are re-sent. The app can read its own rows. |
| `app/lib/googleHealth.ts` | You tab status and buttons; after each successful sync with Supabase it asks the server to send new workouts. |

Google API calls: `POST v4/users/me/dataTypes/exercise/dataPoints` (create, with our own data point
name), `PATCH v4/{name}` (edits), `POST …/dataPoints:batchDelete` (deletes). Exercise type is
`STRENGTH_TRAINING`, recording method `MANUAL`. UTC offsets come from the phone's time zone.

Tests: `node --experimental-strip-types --test supabase/tests/google_health_handler.test.mjs` and
`supabase/tests/google_health_test.sql` (run by `supabase/tests/run.sh`).

### Not covered

- **Apple Health** needs a native iOS app (HealthKit has no web API), so it isn't possible from the
  web app.
- **Health Connect on Android:** Google's docs don't say whether workouts written through the
  Google Health API also appear in Health Connect.
