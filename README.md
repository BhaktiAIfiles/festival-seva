# Festival Seva

Plan ISKCON festivals and programs of every size: prasadam, teams, guests, chat, donations, recipes and more.

- Static single-page app (`index.html`, `app.js`, `style.css`), hosted on Render at https://festival.launchfield.app
- Database, sign-in and photo storage: Supabase (`supabase-schema.sql`)

## Setup
1. In Supabase, open SQL Editor, paste `supabase-schema.sql`, and run it.
2. In Supabase, Authentication > URL Configuration: set Site URL to `https://festival.launchfield.app` and add it to Redirect URLs.
3. Put the project URL and anon public key in `config.js`.
4. Make yourself the app admin (to read feedback):
   `insert into app_admins (user_id) select id from auth.users where email = 'YOUR EMAIL';`
5. Deploy on Render as a Blueprint (uses `render.yaml`), then add a CNAME record `festival` pointing to the Render address.

## Recipes
- `migration-009-recipes.sql` adds the starter recipes. Run it in the Supabase SQL Editor before publishing the matching app version.
- `recipe-rules.js` decides the Vegan and Ekadasi labels from ingredients and method, and holds the ingredient swaps and egg alternatives. To teach it a new food, add a line to `FOODS`.
