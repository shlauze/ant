# Free-tier ANT pilot deployment
## Railway
Use the existing Dockerfile and railway.json (healthcheck /api/health). One replica, stable volume mounted at the configured ANT_DATA path (/app/data). Keep encryption key and data on the same persistent volume. Set PUBLIC_URL to the Railway HTTPS origin; HOST=0.0.0.0, PORT=10000 (same target port as Railway domain; the local default is 4173), NODE_ENV=production, TRUST_PROXY=1. Verify health and persistence before inviting users. 
Railway currently provides a trial credit; confirm the account's recurring free entitlement before the trial expires. Never enable paid add-ons without owner approval.

## Pages
Connect only shlauze/ant, production branch main, build npm run build, publish dist, NODE_VERSION=24. Set the production environment variables:
- ANT_BACKEND_ORIGIN=https://ant-commitment-production.up.railway.app
- ANT_PAGES_ORIGIN=https://ant-pilot.pages.dev
Set ANT_PAGES_ORIGIN to the same exact HTTPS origin in Railway (no trailing slash).
Pages Functions proxy only user API routes without caching; cross-origin POST, preview-domain access, webhooks and internal routes are rejected. Keep the Railway URL canonical for Telegram webhook and QR install until domain migration is tested. 
Run npm test and npm run build, then verify GET /api/health on both hosts. Verify test-account registration/login/logout, state polling (304), upload/download, CSP, persistence after redeploy, and private data isolation. Do not use real accounts for smoke tests.

## Other services: not integrated by this PR
- Supabase: private ant-evidence (10 MB per object) and ant-backups. Current application persists encrypted SQLite blobs; do not switch DATABASE_URL to Postgres without migration. Add a tested encryption-preserving storage adapter before uploading.
- Workers: leave external cron unscheduled until authenticated, bounded idempotent scheduler endpoint is implemented and tested; the native Railway process currently runs timers.
- Resend: use a sending-only API key, verified sender domain, and server-side OTP/account-recovery implementation; do not turn on email auth without tests.
- PostHog: use an opt-in, minimal server-side event exporter, pseudonymous identifiers and an event allowlist. Do not transmit passwords, emails, task content, files or payment data. No replay/autocapture by default.
For this pilot use synthetic data only pending region/privacy review, provider billing limit checks and end-to-end validation. No paid plans or credentials in Git. 
