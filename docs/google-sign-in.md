# Sign in with Google

The sign-in screen has a **Continue with Google** button. A new person gets a Gym Pal account in
one tap; someone who already has an email account with the same (confirmed) address lands in that
same account, with all their workouts.

The button stays hidden until the Google provider is turned on in Supabase, so nothing changes
for anyone until the setup below is done.

## One-time setup (owner, works from a phone)

Use a **separate small Google Cloud project** for sign-in, not the `gym-pal` project used for
Google Health. Sign-in asks only for name and email, which Google treats as basic permissions, so
this project can be published straight away with no review and no test-user list. The Google
Health project has a health permission on it, which keeps it in Testing mode, where only people
on its test-user list can sign in.

1. **New project:** <https://console.cloud.google.com/projectcreate> → name `gym-pal-sign-in` →
   Create. Check it's the selected project in the top bar.
2. **Branding:** <https://console.cloud.google.com/auth/branding> → Get started → App name
   `Gym Pal`, your email as support and developer contact → Create. Skip logo and domains.
3. **Audience:** <https://console.cloud.google.com/auth/audience> → User type **External** →
   tap **Publish app** → Confirm. (No review is needed while the app asks only for name and email.)
4. **Client:** <https://console.cloud.google.com/auth/clients/create> → Application type
   **Web application**, name `Gym Pal sign-in`
   - **Authorized JavaScript origins:** `https://eyal23.github.io`
   - **Authorized redirect URIs:** `https://ncrjzzuypvvzvxsrhxea.supabase.co/auth/v1/callback`

   → Create. Keep the dialog open: it shows the **Client ID** and **Client secret**.
5. **Turn on Google in Supabase** (type the values there, never in a chat):
   <https://supabase.com/dashboard/project/ncrjzzuypvvzvxsrhxea/auth/providers?provider=Google>
   → turn **Enable Sign in with Google** on → paste the Client ID into **Client IDs** and the
   secret into **Client Secret (for OAuth)** → Save.
6. **Allow the way back to the app:**
   <https://supabase.com/dashboard/project/ncrjzzuypvvzvxsrhxea/auth/url-configuration> → under
   **Redirect URLs** tap **Add URL** → `https://eyal23.github.io/gym-pal/**` → Save. (This also
   covers the Claude connector's consent page.)
7. **Try it:** close Gym Pal fully and open it again, sign out (You tab), and tap **Continue with
   Google**.

Prefer one project? You can create the client in the existing `gym-pal` project instead (steps 4
to 6). Then only people on that project's **Test users** list can sign in with Google, and
everyone else gets "Access blocked".

## What people see

- Google's account picker, then a screen that says they're signing in to
  `ncrjzzuypvvzvxsrhxea.supabase.co`. Showing `Gym Pal`'s own address there needs a Supabase
  custom domain, which is a paid add-on.
- After that they're back in Gym Pal, signed in. A first-time Google user starts with an empty
  account, the same as an email sign-up.

## The home-screen app on iPhone

The app leaves for Google and comes back with the sign-in in the address. From the home-screen
app, iOS shows Google in a browser sheet and should bring the result back into the app, the same
way the Google Health connection already does. If it ever ends up signed in inside Safari
instead of the home-screen app, sign in in the app with email: tap **Forgot or never set a
password?**, enter the Google address, and use the email link to set a password. Both ways then
open the same account.

## Accounts with the same email

Supabase joins a Google sign-in to an existing account with the same email address, as long as
that account's email was confirmed. If someone signed up with email but never confirmed it,
Google sign-in takes over that account and the unconfirmed password stops working (they can set
a new one with **Forgot or never set a password?**).

## How it works

| Piece | What it does |
| --- | --- |
| `app/lib/googleSignIn.ts` | Asks Supabase Auth's public settings whether Google is on (shows or hides the button), and starts `signInWithOAuth` with `prompt=select_account`. Comes back to the app's start page, or to the Claude connector's consent page when it started there. |
| `app/lib/supabase.ts` | The client uses the implicit flow, so the session comes back in the address and is picked up on load. `authErrorFromUrl` reads a failed or cancelled sign-in from the address and the sign-in screen shows it. |
| Supabase Auth | Google provider, redirect allow list. No database change. |

Not done: Google sign-in in a native iOS or Android build (the button is web only).
