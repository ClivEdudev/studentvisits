# Student visits

A private web app for institute staff. Staff open it on their phone, and it lists the students who live near where they're standing, nearest first, so they can plan home visits.

## How sign-in keeps strangers out

**Passkeys, not passwords.** Each person signs in with the fingerprint, face or screen lock on their own phone or laptop. There is no password to guess, steal, reuse or phish, and a passkey only works on this site's real address.

- **Admin-only accounts:** There's no sign-up page. An admin creates each account, which produces a **one-time setup link**. The person opens it on their phone and confirms with their fingerprint or face, and that's their passkey.
- **One use per link:** A setup link stops working once it's used. Making a new one cancels the old one.
- **More devices:** **Add device** makes a new link for a second phone or a laptop. **Reset** removes all of a person's passkeys and signs them out everywhere, for example after a lost phone. **Disable** blocks them at once.
- **Sessions:** You're signed out after 30 minutes idle and always after 12 hours.
- **Rate limits:** Repeated failed attempts from one connection are slowed down.

**Student data is encrypted before it's stored.** Records live in Netlify Blobs, encrypted with AES-256-GCM using your own key (`SV_DATA_KEY`).

**Also:**
- Cookies are `__Host-`, HttpOnly, Secure and SameSite, and the app blocks cross-site requests.
- A strict Content-Security-Policy stops the page loading anything from another site.
- No Google, Yandex or analytics. The site is marked `noindex` so search engines don't list it.
- The activity log records sign-ins, failed attempts, searches, records opened, visits, imports, exports and account changes. A staff member's position is never stored.

## Deploying to Netlify

1. **Deploy this folder** to the Netlify site. Build command: none. Publish directory: `public`.
2. **Add the environment variables** under Site configuration → Environment variables: `SV_DATA_KEY`, `SV_SESSION_SECRET` and `SV_SETUP_KEY`. `npm run secrets` makes fresh values. Then redeploy so the functions pick them up.
3. **Create the first admin.** On your own phone, open `https://<your-site>.netlify.app/setup/<SV_SETUP_KEY>` and press **Create passkey**. This link only works while there are no accounts.
4. **Delete `SV_SETUP_KEY`** and redeploy.
5. **Add staff:** Admin → Staff accounts → Create. Send the setup link privately.

**Keep these safe:**
- **Netlify and GitHub accounts:** Turn on two-factor sign-in. Whoever controls the Netlify account controls the site and its data.
- **The data key:** Never change `SV_DATA_KEY` once real data exists, because the data can't be read without it. Keep a copy offline.
- **The session secret:** Changing `SV_SESSION_SECRET` signs everyone out.
- **Previews:** Turn off deploy previews and branch deploys.
- **Your admin passkey:** Add a second admin device with **Add device**, so a lost phone doesn't lock you out.

## Adding the Andijan street map

Run this once, on any computer:

```bash
# get the pmtiles tool: https://github.com/protomaps/go-pmtiles/releases
pmtiles extract https://build.protomaps.com/20261201.pmtiles map.pmtiles --bbox=71.80,40.40,73.20,41.10
```

Use a recent date from https://maps.protomaps.com/builds. Put `map.pmtiles` in the `public/` folder, commit it and push. Until then, the app shows a dotted background with exact positions.

## Daily use

- **Nearby** (phone): allow location, choose a radius, then tap a student to see the direction, distance, phone, address and visit history. Press **Mark as visited** after the visit.
  - Orange pins haven't been visited yet. Green pins have.
  - The crosshair button lets you search around any point without GPS.
- **Admin → Students:** search, add, edit or delete students. Click the map to place a home.
- **Admin → Import:** add an Excel (.xlsx) or CSV file.
  - Required columns: student number and full name. Optional: group, phone, address, lat, lon, notes.
  - Column names can be in English, Uzbek or Russian.
  - Existing student numbers are updated rather than duplicated.
  - The file is read in your browser, and only the rows are sent.
- **Admin → Export:** download every student as CSV. This is logged.

## Testing locally

```bash
npm install
npm run dev            # prints a local setup link (passkeys work on localhost)
npm run demo-csv       # makes demo-students.csv with 60 fake students to import
```

Local data goes to `.local-data/`, encrypted with a test key.

## Files

```
netlify/functions/api.mjs        the back end (passkey sign-in, students, visits, admin)
lib/                             signing, encryption, storage
public/                          the app (index.html, static/app.js, static/app.css, fonts, icons, map code)
scripts/                         secrets generator, demo data, local test server
```
