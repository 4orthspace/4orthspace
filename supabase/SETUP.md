# Member & staff portals: setup

The portals (`member.html`, `staff.html`) and the Founding 40 form use
[Supabase](https://supabase.com) for logins and data. Setup takes about 15 minutes.

## 1. Create the Supabase project

1. Sign up at supabase.com (the free plan is enough to start).
2. **New project** → name it `4orth-space`, choose a strong database password
   (save it in your password manager), region **West EU (London)** or the
   closest available.

## 2. Create the database

1. In the project, open **SQL Editor → New query**.
2. Paste the whole of `supabase/schema.sql` and press **Run**.
   It should finish with "Success. No rows returned".

## 3. Connect the website

1. Open **Project Settings → API**.
2. Copy the **Project URL** and the **anon public** key into `portal/config.js`.
   Never use the `service_role` key on the website.

## 4. Set the login emails' return address

**Authentication → URL Configuration**:

- **Site URL**: `https://www.4orthspace.com`
- **Redirect URLs**: add `https://www.4orthspace.com/member.html` and
  `https://www.4orthspace.com/staff.html`

Optional: **Authentication → Email Templates** to brand the confirmation and
password-reset emails, and **Authentication → SMTP Settings** to send them from
your own address (Supabase's built-in sender is limited to a few emails an hour).

## 5. Make yourself the first manager

1. Go to `/staff.html` → **Request access** and sign up with your work email.
2. Confirm your email from the link you receive.
3. In **SQL Editor**, run (with your email):

   ```sql
   update public.staff set approved = true, role = 'manager'
   where email = 'you@4orthspace.com';
   ```

4. Sign in on `/staff.html`. From now on you approve other staff in **Team**.

## Who can see what

| | Members | Staff | Managers |
|---|---|---|---|
| Own profile, bookings, invoices, points, documents, planner | ✓ | | |
| All members, bookings, requests, Founding 40 applications, events, documents | | ✓ | ✓ |
| Change tier/space/points, invoices, approve staff, tasks, queries, notices, reports | | | ✓ |

The rules are enforced by the database, not the web page, so they hold even if someone edits the page code.

## Day-to-day

- **Founding 40**: applications from the homepage form appear in Staff → Founding 40.
  Set them to Accepted and the homepage counter updates. When the person creates
  a member account, open them in Members and set their tier to *Founding 40*.
- **Points**: managers add or remove points in Members → (member) → Adjust points.
- **Documents**: staff upload files in Members → (member) → Documents. Only that member and staff can open them.
