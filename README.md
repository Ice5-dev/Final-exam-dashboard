# Weekly Check-ins

A small shared dashboard for weekly team updates and evaluations of emerging technologies. This prototype was built with OpenAI Codex, an AI-assisted development tool. It runs on Node.js and supports Supabase Postgres for hosted deployments and SQLite for local development.

## Run locally

Use Node.js 24 or later. Clone this repository, open its directory, and run:

```sh
npm start
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000). There are no dependencies to install. Click **New check-in** to enter an update and add zero or more tool evaluations. Use the dashboard to search, filter by team, expand entries, and **Export CSV**. The CSV contains all submissions, with one row per tool evaluation and one row for each check-in without evaluations. Use the submission ID to group rows from the same check-in.

## Deploy with Supabase

1. **Set up the database.** In Supabase's [GitHub integration settings](https://supabase.com/docs/guides/deployment/branching/github-integration), use the repository root (`.`) as the working directory and enable **Deploy to production** for the `main` branch. Verify that the `weekly_check_ins` table appears in the Table Editor. For a manual setup, run the [schema migration](supabase/migrations/20261209233000_create_weekly_check_ins.sql) in the project's SQL Editor once. Use one migration method per project.
2. **Create a Node.js web service** from the `main` branch on a host such as [Render](https://render.com/docs/web-services). Set the runtime to Node.js 24, the build command to `npm install`, and the start command to `npm start`. The included Dockerfile is also supported. Supabase stores the records, so this web service needs no persistent disk.
3. **Set the web service's environment variables** before deployment.

   | Variable | Value |
   | --- | --- |
   | `HOST` | `0.0.0.0` |
   | `SUPABASE_URL` | Your project URL, in the form `https://<project-ref>.supabase.co` |
   | `SUPABASE_SECRET_KEY` | An `sb_secret_…` key from Supabase **Settings → API Keys**. Save it as a secret in the web host. |
   | `APP_PASSWORD` | A separate shared password for dashboard participants. Save it as a secret in the web host. |

   The app uses the port set by the host via `PORT`. The [Supabase secret key](https://supabase.com/docs/guides/getting-started/api-keys) belongs on the server. The migration enables row-level security and grants table access to the server's database role.

4. **Open the web service's HTTPS URL.** Sign in with username `team` and the `APP_PASSWORD`. Submit a check-in and open the same URL in a separate browser session to verify it appears there. To confirm the database wiring, look for the new row in `weekly_check_ins` in the Supabase Table Editor.

The Node host provides the URL you share with participants. Supabase provides the database and API. Each storage backend has its own records, so submissions already saved in a local SQLite file require a separate import to appear in Supabase.

## Share on a local network with SQLite

With both Supabase variables unset, submissions are saved in `data/check-ins.db` and survive restarts. `DATA_DIR` can point to another directory. Share a single running instance so every participant sees the same database.

For a classroom demo on a trusted local network, bind to the host's network interfaces:

```powershell
$env:HOST = '0.0.0.0'
npm start
```

On macOS or Linux, use `HOST=0.0.0.0 npm start`. Other users open `http://<host-LAN-IP>:3000`. Their devices must be able to reach port 3000 on the host.

To run the SQLite version in Docker, mount a persistent volume:

```sh
docker build -t weekly-check-ins .
docker run -p 127.0.0.1:3000:3000 -v weekly-check-ins:/app/data weekly-check-ins
```

## Verify

Run `npm test`. Tests exercise the original SQLite flow and simulate Supabase's Data API to check shared reads, retries, pagination, and CSV export. Use the deployed app and Supabase Table Editor to verify the live connection.
