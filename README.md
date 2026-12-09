# School & College ERP

## Deploying on Vercel

Deploy this repository as two Vercel projects:

1. **API**: select `backend` as the Root Directory. Vercel detects the Express app.
2. **Web app**: select `frontend` as the Root Directory. Vercel builds the Vite app.

Set these variables in the API project's Vercel environment settings:

- `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`
- `JWT_SECRET` (use a long, random value) and optionally `JWT_EXPIRES_IN`
- `CRON_SECRET` (use a separate long, random value for scheduled fee refresh)
- `FRONTEND_URL` (the deployed web app's origin)
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`
- `PASSWORD_RESET_URL` (the deployed web app's origin)

Set `VITE_API_URL` in the web project's Vercel settings to the API deployment URL
with `/api` appended. Rebuild the web project after changing this variable.

The API's scheduled fee refresh runs hourly and requires `CRON_SECRET`. Apply the
database schema with `npm run migrate` from the `backend` directory after securely
configuring the production database connection. Never commit `.env` files.
