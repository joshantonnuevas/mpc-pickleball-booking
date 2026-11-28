# Put the site online: Supabase (database) + Vercel (website)

You don't need a terminal for any of this. Everything happens in your web browser and takes about 15 minutes. Both services have free plans.

You will end up with:
- a **Supabase** project that stores all bookings, sessions and settings, and
- a **Vercel** website (something like `mpc-pickleball-booking.vercel.app`) that players and staff open.

Keep a notes file open while you work. You'll copy two things into it: a **database password** and a **connection string**.

---

## Step 1. Create the database on Supabase

1. Go to **https://supabase.com** and click **Start your project**. Sign in with GitHub (easiest) or Google.
2. If it asks you to create an organization, give it any name (for example your name), choose the **Free** plan, and click **Create organization**.
3. Click **New project** and fill in:
   - **Project name:** `mpc-pickleball`
   - **Database password:** click **Generate a password**, then click the copy icon and **paste it into your notes**. You'll need it in a moment, and Supabase won't show it again.
     (If you type your own instead, use only letters and numbers. Symbols like `@ # / ?` break the connection string.)
   - **Region:** **Southeast Asia (Singapore)**. It's the closest to Cebu, and the website runs in Singapore too.
4. Click **Create new project** and wait 1–2 minutes until the dashboard finishes setting up.

### Copy the connection string

5. At the top of the project page, click the **Connect** button.
6. In the window that opens, find the connection string section and choose **Transaction pooler**. (Not "Direct connection" and not "Session pooler". The transaction pooler is the one built for websites like this that start many short connections.)
7. Copy the line that starts with `postgresql://postgres.` It looks like this, with **port 6543** near the end:
   ```
   postgresql://postgres.abcdefghijkl:[YOUR-PASSWORD]@aws-0-ap-southeast-1.pooler.supabase.com:6543/postgres
   ```
8. Paste it into your notes, then replace `[YOUR-PASSWORD]` (including the square brackets) with the database password from step 3.
   Done right, there are no `[` or `]` left in it.

**You don't need to create any tables.** The site creates them automatically the first time it's opened.
(Optional, if you'd like to see it happen yourself: in Supabase open **SQL Editor** from the left menu, click **New query**, paste the whole contents of [`server/db/schema.sql`](../server/db/schema.sql) from GitHub, and click **Run**. Running it more than once is safe.)

---

## Step 2. Put the website on Vercel

1. Go to **https://vercel.com** and click **Sign Up** (or **Log In**). Choose **Continue with GitHub** and use the same GitHub account that owns `mpc-pickleball-booking`. Pick the **Hobby** (free) plan if asked.
2. On your dashboard click **Add New…** → **Project**.
3. Under **Import Git Repository**, find **mpc-pickleball-booking** and click **Import**.
   If you don't see it, click **Adjust GitHub App Permissions** (or "Configure GitHub App"), allow access to that repository, and come back.
4. On the **Configure Project** page:
   - **Project Name:** leave it, or change it. It becomes part of the web address.
   - **Framework Preset**, **Root Directory**, **Build and Output Settings:** leave them as they are. The repository's `vercel.json` already tells Vercel how to build.
5. Open **Environment Variables** and add these one at a time. Type the name in the **Key** box and the value in the **Value** box, then click **Add**:

   | Key | Value |
   |---|---|
   | `DATABASE_URL` | the connection string from your notes (with your real password in it) |
   | `STAFF_EMAIL` | the email staff will sign in with, for example `staff@mactanpickleball.test` |
   | `STAFF_PASSWORD` | a password for the staff dashboard, at least 8 characters. Write it down. |
   | `SEED_DEMO_DATA` | `true` to load the Mactan Pickleball Club demo bookings and sessions (recommended for the review), or `false` for an empty venue |

6. Click **Deploy** and wait about a minute for the confetti screen.
7. Click **Continue to Dashboard**, then **Visit** (or click the preview picture). That's your live site.

The first page load takes a few seconds longer because it is creating the tables and demo data. After that it's quick.

---

## Step 3. Check that it works

1. On the live site, open **Book a court**. You should see Courts 1–4 with prices and hourly slots.
2. Click **Staff** at the top right and sign in with the `STAFF_EMAIL` and `STAFF_PASSWORD` you set in Vercel. The calendar should show the demo requests for tomorrow.
3. Optional: back in Supabase, click **Table Editor** in the left menu. You'll see tables such as `bookings`, `courts` and `sessions` filled with data.

Send the reviewer the Vercel address (it's shown under **Domains** on the Vercel project page).

---

## Changing things later

- **Code changes:** anything pushed to the `main` branch on GitHub is deployed by Vercel automatically within a minute or two.
- **Change the staff password:** Vercel project → **Settings** → **Environment Variables** → edit `STAFF_PASSWORD` → then **Deployments** → the newest one → **⋯** → **Redeploy**.
  (The password is only applied when the account is first created. To replace an existing account, open Supabase → **SQL Editor**, run `delete from staff_users;`, then redeploy and open the site once.)
- **Start over with fresh demo data:** in Supabase → **SQL Editor**, run `truncate venue, courts, equipment, bookings, sessions, blocks, slot_claims cascade;` then open the site once. It reloads the demo data because the venue is empty.

## If something goes wrong

**First, open `https://<your-site>.vercel.app/api/health`** in your browser. It checks the database and says in plain words what's wrong (for example `WRONG_PASSWORD` or `HOST_NOT_FOUND`) and how to fix it. `"ok": true` means the database is fine.

After changing an Environment Variable, always redeploy: **Deployments** → the newest one → **⋯** → **Redeploy**. Vercel only picks up the new value on a new deployment.

| What you see | What to do |
|---|---|
| The site loads but shows "Something went wrong" or no courts | Usually the connection string. In Vercel → **Settings** → **Environment Variables**, check that `DATABASE_URL` uses port **6543**, contains your real password, and has no `[ ]`. Then redeploy (see above). |
| "password authentication failed" in the Vercel logs | The password in `DATABASE_URL` is wrong. In Supabase → **Project Settings** → **Database** you can **Reset database password**, then update `DATABASE_URL` in Vercel and redeploy. |
| Staff sign-in says the email or password is wrong | Use the exact `STAFF_EMAIL` / `STAFF_PASSWORD` from Vercel's Environment Variables. If you changed them after the first visit, see "Change the staff password" above. |
| The site was fine but stopped working after a week or so | Free Supabase projects pause when nobody uses them for 7 days. Open the Supabase dashboard and click **Restore project**. |

To see error details: Vercel project → **Logs** (or **Deployments** → newest → **Functions** / **Runtime Logs**).
