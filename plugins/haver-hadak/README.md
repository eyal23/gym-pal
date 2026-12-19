# Haver Hadak

One package with the connector to the Gym Pal workout app and the skill that teaches Claude to plan with it.

## Install

- **claude.ai or the desktop app**: Customize > Plugins > Add > **Add marketplace**, enter
  `https://github.com/eyal23/gym-pal`, then install **Haver Hadak**.
- **Claude Code**:

  ```
  /plugin install haver-hadak --marketplace eyal23/gym-pal
  ```

## Use it

Install the plugin, connect it on the plugin's Connectors tab, and sign in with your own
Gym Pal account. Then ask Claude to plan your next sessions. Claude reads your recent workouts,
records and gyms, and adds planned sessions that show up on the app's Today tab after it syncs.

## Data

Claude talks to the Gym Pal server at `ncrjzzuypvvzvxsrhxea.supabase.co` as you, so it only ever
sees your own data. It can read your history and add or remove plans; it can't change or delete a
logged workout. Setup and details: [docs/claude-connector.md](../../docs/claude-connector.md).
Privacy policy: https://eyal23.github.io/gym-pal/privacy/
