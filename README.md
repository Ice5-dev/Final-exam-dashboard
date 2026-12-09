# Weekly Check-ins

A small shared dashboard for weekly team updates and evaluations of emerging technologies. This prototype was built with OpenAI Codex, an AI-assisted development tool. The running app uses Node.js and SQLite and requires no AI account or API key.

## Run locally

Use Node.js 24 or later. Clone this repository, open its directory, and run:

```sh
npm start
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000). There are no dependencies to install. Click **New check-in** to enter an update and add zero or more tool evaluations. Use the dashboard to search, filter by team, expand entries, and **Export CSV**. The CSV contains all submissions, with one row per tool evaluation and one row for each check-in without evaluations. Use the submission ID to group rows from the same check-in.

## Share one instance

Run one copy of the app on a machine reachable by all participants and give them its URL. Each visitor sees the same SQLite database. Data is saved in `data/check-ins.db` by default and survives restarts. `DATA_DIR` can point to another directory. Keep that directory on persistent storage when deploying. Keep a single server instance attached to the data directory.

For a classroom demo on a trusted local network, bind to the host's network interfaces:

```powershell
$env:HOST = '0.0.0.0'
npm start
```

On macOS or Linux, use `HOST=0.0.0.0 npm start`. Other users open `http://<host-LAN-IP>:3000`. Their devices must be able to reach port 3000 on the host.

For a hosted deployment, run `npm start` with `HOST=0.0.0.0`, the provider's `PORT`, and `DATA_DIR` pointed at a persistent volume. The included Dockerfile provides the same setup:

```sh
docker build -t weekly-check-ins .
docker run -p 127.0.0.1:3000:3000 -v weekly-check-ins:/app/data weekly-check-ins
```

Put the hosted app behind HTTPS and set `APP_PASSWORD` as a server-side secret. Participants sign in with username `team` and that password. Each participant supplies their own name on the form. Without `APP_PASSWORD`, anyone who can reach the instance can read, submit, and export entries. GitHub stores the source code. The Node server serves the app and writes its database.

## Verify

Run `npm test`. The integration tests use temporary databases and check that independent clients can see shared records, restarting retains data, retries do not create duplicate entries, validation rejects invalid evaluations, and CSV includes all submitted fields.
