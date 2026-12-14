# Ly receive-only Omni inbox (Cloudflare Workers + D1)

This is a separate, receive-only implementation. It stores incoming text messages in D1 and prepares a deterministic response draft; it never calls a WhatsApp or Omni send-message endpoint.

## Safety status

- No production webhook is configured by these files.
- No channel ID or live customer message is required for local tests.
- No Omni Secret Key, API token, webhook secret or inbox key belongs in Git.
- Do not connect the existing `Ly - WhatsApp` channel until the Worker has been deployed and tested in isolation, and the inbox-authenticated view has been reviewed.
- Use separate high-entropy random values for `OMNI_WEBHOOK_TOKEN` and `INBOX_TOKEN`.
- Register the Omni webhook only after confirming a supported channel and target URL. Configure a default webhook for `MESSAGE_RECEIVED` only, with `BEARER` authentication using `OMNI_WEBHOOK_TOKEN`. Do not grant message-sending scopes.

## Local development / tests

Requires Node.js 22.19+ and npm. From this directory:

```sh
npm install
npm test
```

The Vitest Cloudflare integration runs against a local Worker runtime and simulated D1 database; the test suite applies the SQL migration, posts synthetic payloads, and verifies database persistence, deduplication, cross-channel separation, authentication, opt-out handling, body limits and receive-only behavior. No Cloudflare credentials or remote database are used for tests.

## Create the isolated Cloudflare test resources

1. In Cloudflare, create a separate D1 database named `ly-inbox-test` and a new Worker named `ly-multi-inbox-test`. Do not point this at the Render service or production channel.
2. Copy the database UUID into `wrangler.toml` at `database_id`. Keep account/database IDs in deployment config only, not secret values.
3. Apply the migration to the new test D1:

```sh
npm run db:migrate:remote
```

4. Add two Worker secrets through Cloudflare's dashboard (`Workers & Pages` → Worker → `Settings` → `Variables and Secrets` → `Add` → `Secret`) or with `wrangler secret put`:
   - `OMNI_WEBHOOK_TOKEN`: a random bearer token reserved for incoming Omni webhook authentication.
   - `INBOX_TOKEN`: a different random bearer token for the private inbox endpoints.
5. Deploy only to the test Worker:

```sh
npm run deploy
```

6. Check `GET /health`. Test the webhook with a synthetic event only. Check `GET /inbox` with the independent inbox token. Do not enable the Omni webhook yet.

## Security / operational gates before real events

- Use a Cloudflare API token only if you deploy via CLI/CI. Prefer least privilege: scope Workers Editor to this one already-created Worker where supported, plus D1 Edit for the specific test D1 database. Creating a new Worker may require broader Workers Admin; the dashboard can create it first so later deployment can be narrower. Do not use a Global API Key.
- Store the Cloudflare token only in Cloudflare/GitHub's secure secret store, never in chat or repository files.
- A D1 database stores personal conversations. Before any real webhook, verify account access controls, data retention/deletion, access logs, backups/export process, and who can view inbox responses. The free plan is not an uptime or service-level guarantee.
- Omitting `messages:send` is intentional. Human review and separate explicit approval are required before any future send capability is considered.
- This does not yet meet the full stated goal of operator access to all 50+ WhatsApp numbers. Omni's current workspace tier and commercial fit for 50 numbers remain unverified; do not treat the prototype as a 50-number production platform.
