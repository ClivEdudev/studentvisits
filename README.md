# Student visits (Netlify version)

A private web app for institute staff. Staff open it on their phone, and it lists the students who live near where they're standing, nearest first, so they can plan home visits.

## How it stays hidden and safe

**1. The site is invisible to strangers.** Every address on the site shows a plain "Page not found" to anyone without an access cookie: `/`, `/admin`, the scripts, the API, everything. A search engine, a curious visitor or someone guessing addresses sees nothing that hints an app exists. The only way in is a **personal access link** that an admin creates:

- Each link works **once**, on **one device**, and expires if it isn't opened within 2 hours to 7 days (you choose).
- Opening it unlocks the site on that device for 180 days.
- **Revoke** removes a device's access at once. Its next request shows "Page not found", even if someone was signed in on it.
- A wrong or used link looks exactly like any other missing page. Repeated wrong guesses from one IP are blocked.

**2. Sign-in still needs three things:** the unlocked device, a password, and a 6-digit code from an authenticator app (Google Authenticator, Microsoft Authenticator or Aegis).

- **Wrong attempts:** 5 wrong attempts lock that username for 15 minutes.
- **Timeouts:** You're signed out after 30 minutes idle and always after 12 hours.
- **Bound to the device:** A session works only together with the device's access cookie, so a stolen session cookie alone is useless.
- **Disabling and resets:** Disabling, resetting or changing a password signs that person out everywhere.

**3. Student data is encrypted before it's stored.** Records live in Netlify Blobs, encrypted with AES-256-GCM using your own key (`SV_DATA_KEY`). Someone who could read the storage directly would see only random bytes.

**Also:**
- Passwords are hashed with scrypt, and each authenticator code can be used only once.
- Cookies are `__Host-`, HttpOnly, Secure and SameSite, and the app blocks cross-site requests.
- A strict Content-Security-Policy stops the page loading anything from another site.
- There are no Google, Yandex or analytics requests. The font, icons and map code are stored in the app.
- The activity log records sign-ins, failed attempts, searches, records opened, visits, imports, exports, account changes and access links. A staff member's position is never stored.

## Deploying to Netlify (about 15 minutes)

1. **Create the secrets.** On any computer with Node.js, run `npm run secrets` in this folder. It prints four random values. Keep them private.
2. **Put the code on GitHub** in a **private** repository.
3. **Create the site in Netlify:** Add new site → Import from Git → pick the repo.
   - Keep the **random site name** Netlify suggests. Don't call it anything like "student-map".
   - Build command: leave empty. Publish directory: `public`.
4. **Add the environment variables.** Go to Site configuration → Environment variables and add `SV_DATA_KEY`, `SV_SESSION_SECRET`, `SV_DOOR_SECRET` and `SV_SETUP_KEY`, with "Contains secret values" ticked. Optionally add `SV_APP_NAME`. Then trigger a deploy.
5. **Create the first admin.** On your own phone or laptop, open `https://<your-site>.netlify.app/api/door/<SV_SETUP_KEY>`. You'll see the username `admin` and a temporary password. Sign in, scan the QR code with your authenticator app and choose a password.
6. **Delete `SV_SETUP_KEY`** in Netlify and redeploy. The setup link only works while there are no accounts, but removing it closes it completely.
7. **Add people.** In Admin, use Staff accounts → create an account (a temporary password is shown once), then Access links → create a link for their device. Give both to them privately, for example in person or a direct message.

**Keep these safe:**
- **Netlify account:** Turn on two-factor sign-in for your Netlify and GitHub accounts. Anyone who controls the Netlify account controls the site.
- **Previews:** Under Build & deploy, turn off deploy previews and branch deploys.
- **The data key:** Never change `SV_DATA_KEY` after data exists. The data can't be read without it. Keep a copy offline.
- **Signing secrets:** Changing `SV_DOOR_SECRET` locks every device out, so everyone would need a new access link. Changing `SV_SESSION_SECRET` signs everyone out.
- **Custom domains:** A `*.netlify.app` address doesn't appear in public certificate logs, but a custom domain does. The site would still show only "Page not found" to strangers.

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
npm run dev            # prints a local setup link
npm run demo-csv       # makes demo-students.csv with 60 fake students to import
```

Local data goes to `.local-data/`, encrypted with a test key.

## Files

```
netlify/edge-functions/gate.js   the hidden front door, which runs before every request
netlify/functions/api.mjs        the back end (sign-in, students, visits, admin, access links)
lib/                             signing, encryption, passwords, authenticator codes, storage
public/                          the app (index.html, static/app.js, static/app.css, fonts, icons, map code)
scripts/                         secrets generator, demo data, local test server
```
