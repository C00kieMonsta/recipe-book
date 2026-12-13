# La Table d'Amélie, Recipe Book

Internal management tool for a catering business. Handles recipes, ingredients, event planning, cost/margin calculations, and grocery list generation.

## Redesign

The 2026 redesign (week-first home, readable recipes and cook mode, clients with weekly templates, an accounting ledger replacing the Excel workbook) is specified in [docs/redesign/REDESIGN.md](docs/redesign/REDESIGN.md). It is delivered in six slices and adds two DynamoDB tables, `ta-clients` and `ta-ledger`. Section 9 of that document lists the open questions for the owner.

---

## Architecture Overview

```
┌─────────────────────────────────────────────────────────┐
│                        Internet                          │
└──────────┬───────────────────────────┬───────────────────┘
           │                           │
    ┌──────▼──────┐             ┌──────▼──────┐
    │  CloudFront │             │  CloudFront │
    │  (Admin SPA)│             │  (Landing)  │
    └──────┬──────┘             └─────────────┘
           │ HTTPS
    ┌──────▼──────┐
    │  S3 Bucket  │  (static assets, Vite build)
    └─────────────┘

           │ API calls (HTTPS)
    ┌──────▼──────────────────┐
    │    EC2 t2.micro          │
    │  ┌────────────────────┐ │
    │  │  NestJS API (PM2)  │ │  port 3001 → Nginx → 80/443
    │  └────────┬───────────┘ │
    └───────────┼─────────────┘
                │  AWS SDK
    ┌───────────▼─────────────┐       ┌──────────────┐
    │      DynamoDB            │       │  S3 Bucket   │
    │  (7 tables, on-demand)  │       │ (photo store)│
    └─────────────────────────┘       └──────────────┘

    Secrets: AWS SSM Parameter Store
```

---

## Monorepo Structure

```
recipe-book/
├── apps/
│   ├── frontend/          # React SPA (Vite + Tailwind)
│   └── backend/           # NestJS REST API
├── packages/
│   ├── types/             # Shared TypeScript types + Zod schemas
│   ├── ui/                # Shared UI components (unused currently)
│   └── utils/             # Shared utilities (unused currently)
├── infrastructure/        # AWS CDK stacks
└── scripts/               # AWS setup & deployment helpers
```

**Package manager:** pnpm workspaces  
**Node version:** 24.22.1 or newer 24.x (see `.nvmrc`)

---

## Frontend (`apps/frontend`)

| Concern | Choice |
|---|---|
| Framework | React 18 |
| Build | Vite + SWC |
| Routing | React Router v6 |
| Styling | Tailwind CSS |
| PDF export | jsPDF + jsPDF-AutoTable |
| CSV/Excel | PapaParse, xlsx |
| Icons | Lucide React |
| Validation | Zod (via shared types) |

The SPA is a pure client-side app. It authenticates with a JWT from `POST /api/admin/auth/login`, valid 24 hours, or 30 days when « Rester connecté sur cet appareil » is ticked (`remember: true`). The token is kept in `sessionStorage`, or in `localStorage` with « Rester connecté ». While the app is open, and again when the tab regains focus, the frontend calls `POST /api/admin/auth/refresh` in the background and swaps in the new token, so an active session never expires; a closed session lives until the token's `expiresAt`. The SPA talks to the backend via a thin `api.ts` client that includes a TTL cache for read-heavy endpoints (ingredients, recipes, settings).

**Key pages:**

| Route | Description |
|---|---|
| `/` | Dashboard: KPIs, recent events, saved grocery lists |
| `/recipes` | Recipe list with search/filter |
| `/recipes/:id` | Recipe detail: editable inline, cost breakdown |
| `/recipes/:id/cook` | Step-by-step cook mode (mobile-friendly) |
| `/ingredients` | Ingredient catalogue |
| `/events` | Event list with filters, sort and search; « Liste de courses » opens the events picker that builds one grocery list from the ticked events |
| `/events/:id` | Event detail: cost/margin, PDF recipe export |
| `/grocery-list` | Grocery list: check items, track stock, save to DB |
| `/settings` | App settings; the Société tab also downloads a full backup (see « Backup and restore ») |

**Build output:** `apps/frontend/dist/` → deployed to S3 + CloudFront.

---

## Backend (`apps/backend`)

| Concern | Choice |
|---|---|
| Framework | NestJS 10 |
| Runtime | Node.js 24.22.1 or newer 24.x (see `.nvmrc`) |
| Database | AWS DynamoDB (Document Client) |
| Auth | JWT (HS256) + bcrypt password hashing |
| Validation | Zod (schemas from `@packages/types`) |
| File storage | AWS S3 |
| Process manager | PM2 |
| Reverse proxy | Nginx |

All routes are under `/api/admin/*` and protected by a JWT `AdminGuard`. The API is stateless; secrets are injected via environment variables at boot.

**Auth:** `POST /admin/auth/login` takes `{ email, password, remember? }` and answers `{ ok: true, token, expiresAt }`. The token (HS256, payload `{ email, remember, iat, exp }`) lives 24 hours, or 30 days when `remember` is true (`TOKEN_TTL_S` and `TOKEN_TTL_REMEMBER_S` in `auth.controller.ts`). `POST /admin/auth/refresh`, behind `AdminGuard`, takes the current token in the `Authorization` header and answers the same shape with a fresh token of the same class (same email, same `remember`, new `iat` and `exp`). An expired or forged token is a 401 from the guard; there is no refresh token and no revocation list, so a stolen token stays valid until its `exp`.

**Modules:**

| Module | Routes | DynamoDB table |
|---|---|---|
| `IngredientsModule` | `/admin/ingredients` | `ta-ingredients-{stage}` |
| `RecipesModule` | `/admin/recipes` | `ta-recipes-{stage}` |
| `EventsModule` | `/admin/events` | `ta-events-{stage}` |
| `GroceryListsModule` | `/admin/grocery-lists` | `ta-grocery-lists-{stage}` |
| `ClientsModule` | `/admin/clients` | `ta-clients-{stage}` |
| `LedgerModule` | `/admin/ledger` | `ta-ledger-{stage}` |
| `SettingsModule` | `/admin/settings` | `ta-settings-{stage}` |
| `OffersModule` | `/admin/offers` | `ta-settings-{stage}` (item `settingsId = "offers"`) |
| `OfferDocumentsModule` | `/admin/offer-documents` | `ta-settings-{stage}` (one item per document, `settingsId = "document:<id>"`) |
| `AuthModule` | `/admin/auth/login`, `/admin/auth/refresh` | none (credentials in env) |
| `BackupModule` | `/admin/backup` | every table above, plus every object of the bucket |

**DynamoDB access pattern:** every module uses a shared `DdbService` that wraps the AWS DocumentClient. All tables use a single string partition key (e.g. `ingredientId`, `recipeId`) with no sort key and pay-per-request billing.

---

## Shared Types (`packages/types`)

Contains all TypeScript interfaces and Zod validation schemas shared between frontend and backend.

> **Important:** this package compiles to `dist/`. After editing source files you **must** run `pnpm build:types` before the backend picks up the changes.

```
packages/types/src/
├── entities/          # Pure TS interfaces (Ingredient, Recipe, AppEvent, GroceryList…)
├── dto/               # Zod schemas for request validation (create/update DTOs)
└── constants/         # Shared constants (units, price mappings)
```

---

## Infrastructure (`infrastructure/`)

AWS CDK (TypeScript) with three stacks:

| Stack | Resources |
|---|---|
| `DataStack` | DynamoDB tables |
| `BackendStack` | VPC, EC2 t2.micro, IAM role, Security Group, Nginx |
| `FrontendStack` | S3 buckets (admin + landing), CloudFront distributions |

**Note:** `data-stack.ts` defines all seven tables, but the production tables were created manually and the other CDK stacks are partially out of date with that setup. The `ec2-bootstrap.sh` script is the authoritative deployment mechanism for the backend.

---

## Deployment

### How it works

1. **Frontend**: the `Deploy Application` workflow builds the admin frontend, uploads it to S3, and invalidates CloudFront on pushes to `main` or manual dispatch.
2. **Backend**: runs on a single EC2 instance. The `scripts/ec2-bootstrap.sh` User Data script runs once on first boot: pulls secrets from SSM Parameter Store, clones the repo, builds, and starts with PM2. Later deployments upload the build through the same workflow. Before installing production dependencies, the workflow upgrades unsupported Node.js runtimes through NodeSource and checks the minimum version in `.nvmrc`. It also installs the pnpm version from `package.json`, refreshes SSM secrets, restarts PM2 with the selected Node.js binary, and checks `/health`.

### Environment variables (backend)

Stored in AWS SSM Parameter Store under `/la-table-amelie/production/*` and written to `apps/backend/.env` at boot.

| Variable | Description |
|---|---|
| `PORT` | API port (default 3001) |
| `AWS_REGION` | AWS region (`eu-north-1`) |
| `INGREDIENTS_TABLE` | DynamoDB table name |
| `RECIPES_TABLE` | DynamoDB table name |
| `SETTINGS_TABLE` | DynamoDB table name |
| `EVENTS_TABLE` | DynamoDB table name |
| `GROCERY_LISTS_TABLE` | DynamoDB table name |
| `CLIENTS_TABLE` | DynamoDB table name. Optional: the API boots without it and the Clients feature returns 503 until it is set |
| `LEDGER_TABLE` | DynamoDB table name. Optional: the API boots without it and the Comptabilité feature returns 503 until it is set |
| `S3_BUCKET` | S3 bucket for recipe photos |
| `ADMIN_CREDENTIALS` | JSON array of `{email, hash}` (bcrypt) |
| `JWT_SECRET` | HS256 signing secret (32+ chars). Signs the login and refresh tokens; rotating it logs every admin out |
| `API_KEYS` | Optional JSON array of `{name, sha256, access}` for API clients. `access` is `read` or `write`. Store only key hashes. See [MCP access](docs/MCP.md) |
| `OPENAI_API_KEY_PARAMETER` | Name of the SSM SecureString holding the OpenAI key. The deploy sets it when the parameter exists; with `NODE_ENV=production` the API defaults to `/la-table-amelie/production/OPENAI_API_KEY` anyway. See « Assistant » |
| `OPENAI_MODEL` | Optional Responses-API model id (default `gpt-5.6-terra`). Read from SSM by the deploy, empty means the default |
| `OPENAI_API_KEY` | Local only. Never set it in SSM or in `.env` on the server; see « Assistant » |

### After the deploy that merges categories and moves invoices to Odoo

Both steps are one-off and safe to re-run. `$API` is the API base URL (the `API_BASE_URL` deploy variable) and `$TOKEN` a JWT from `POST $API/api/admin/auth/login`.

1. Persist the merged recipe categories. Until this runs, every read maps the old `type` and `defaultCourse` onto `category` and each save persists one recipe at a time, so nothing depends on it.

   ```bash
   API=$API SMOKE_EMAIL=<admin email> SMOKE_PASSWORD=<password> node scripts/merge-categories.mjs
   API=$API SMOKE_EMAIL=<admin email> SMOKE_PASSWORD=<password> node scripts/merge-categories.mjs --apply
   ```

   The first call prints one line per recipe (`name · type · defaultCourse → category`) and the served `courses` list. The second writes `category` on every recipe that does not store it yet and writes the served list into `settings.courses`. A re-run reports nothing to do.

2. Switch Dalia's install to invoices issued in Odoo. The app then stops proposing invoices and deposits; the Journal gains « Saisir le CA du mois… » and « Importer des factures (CSV)… ». New installs stay in app mode (`invoicing` absent reads as `app`).

   ```bash
   curl -X PATCH "$API/api/admin/settings" -H "authorization: Bearer $TOKEN" -H "content-type: application/json" -d '{"invoicing":"externe"}'
   ```

   To go back: the same call with `{"invoicing":"app"}`, or Paramètres › Société › Factures.

### After the deploy that regroups Zakouskis and Mignardises (spec 11)

Every command is safe to re-run. `$API` is the API base URL. Full runbook in [docs/redesign/11-team-margin-reminders.md](docs/redesign/11-team-margin-reminders.md), section 7.

1. Check what the categories script would do (nothing is written):

   ```bash
   API=$API SMOKE_EMAIL=<admin email> SMOKE_PASSWORD=<password> node scripts/migrate-categories-2026-10.mjs
   ```

   Read the lines. Recipes read `Mini quiches · Zakouskis → Apéritif`; event lines, offers and client templates have their own lines; the last line counts them.

2. Apply, then run the dry run again and check it prints `rien à faire` for every step:

   ```bash
   API=$API SMOKE_EMAIL=<admin email> SMOKE_PASSWORD=<password> node scripts/migrate-categories-2026-10.mjs --apply
   API=$API SMOKE_EMAIL=<admin email> SMOKE_PASSWORD=<password> node scripts/migrate-categories-2026-10.mjs
   ```

   Run it when Dalia is not editing an event; a line reports `conflit, à relancer` if she was, and a second `--apply` picks it up.

3. Check her grocery lists before telling her about the reminder:

   ```bash
   API=$API SMOKE_EMAIL=<admin email> SMOKE_PASSWORD=<password> node scripts/list-grocery-lists.mjs
   ```

   Lists `sans événements` and `sans plage` cover nothing, so the week box will say the courses are not created for those weeks; that is the row she asked for. Lists with a range and no events cover their range.

4. Nothing to run for the other points. Tell Dalia: add her team in Paramètres › Équipe with the rates and the payment mode; the first week after the deploy lists every completed event since the start under « à facturer », one tap per row marks them.

Local check before the release: the seeded app has Mignardises on one event line and one offer line; run the dry run against `http://localhost:3101`, then `--apply`, then the dry run again.

### After the deploy that adds the offer documents

One-off and safe to re-run. The import creates the seven 2026 brochures ([docs/redesign/09-offer-catalogue.md](docs/redesign/09-offer-catalogue.md)) and skips any title and year already present, so Dalia's edits survive a second run.

1. Load the documents. Either Dalia clicks « Importer les offres 2026 » on Offres › Documents, or the developer runs:

   ```bash
   API=$API SMOKE_EMAIL=<admin email> SMOKE_PASSWORD=<password> node scripts/import-offer-documents.mjs
   ```

   The script prints one line per document (« Offre buffets automne hiver 2026 · créée » or « · déjà présente »).

2. Dalia uploads her logo and banner in Paramètres › Société (JPEG or PNG, 5 Mo max; the banner prints in 4:1, 1600 × 400 px advised) and fills in the phone, e-mail, website and accent colour there. The images are stored in the S3 bucket under `brand/logo.*` and `brand/banner.*`. Her real brand images are never committed; `scripts/fixtures/brand/` holds placeholders for the local seed only.

### After the deploy that adds the backup

One-off and safe to re-run. The download lists the bucket, and the instance role only had the three object actions:

```bash
./scripts/grant-backup-permissions.sh production la-table-amelie-uploads-prod eu-north-1
```

Until it runs, « Télécharger une sauvegarde » answers 503 with the same hint. No restart: the instance sees the new policy within minutes. `scripts/create-ec2.sh` grants it on a fresh instance.

### Backup and restore

Paramètres › Société › Sauvegarde downloads one zip with everything the app owns, for a copy kept outside AWS or a move to another account. `POST /admin/backup` (admin token) lists the bucket, so a missing permission is an error the page can show, and answers the counts plus a two-minute ticket; `GET /admin/backup?token=…` streams the archive with that ticket, since a browser download cannot carry the `Authorization` header. The ticket is signed with `JWT_SECRET` like a session token but carries `scope: "backup"`, which `AdminGuard` refuses, so it opens one download and nothing else. The archive is streamed as it is built (table JSON deflated, bucket objects stored as is), nothing is spooled on the instance, and a read that fails part-way breaks the download rather than ending a short archive.

| Entry | Content |
|---|---|
| `manifest.json` | `format`, `version`, `exportedAt`, `region`; one row per table (`name`, `table`, `keyAttribute`, `items`, `file`); the bucket name, object count and byte total |
| `dynamodb/<name>.json` | every item of the table as the Document Client reads it (plain JSON), one file per configured table: `ingredients`, `recipes`, `settings` (which also holds the offers and the offer documents), `events`, `groceryLists`, `clients`, `ledger` |
| `s3-objects.json` | one row per object: `key`, `size`, `contentType`, `lastModified`, `file` |
| `s3/<key>` | the object itself: `brand/`, `recipe-photos/`, `event-files/<eventId>/`, `ledger-inbox/` |

To restore into another account:

1. Create the seven tables (one string partition key each, named in the manifest's `keyAttribute`; `scripts/dynamodb-local-tables.sh` shows the `create-table` call) and an empty bucket, then store the names in SSM as in « Deployment ».
2. Unzip the archive and run the restore. It reads the same `*_TABLE`, `S3_BUCKET`, `AWS_REGION` and `DDB_ENDPOINT` variables as the API, so the new account's `apps/backend/.env` works as is:

   ```bash
   set -a; . apps/backend/.env; set +a
   node scripts/restore-backup.mjs ~/Downloads/la-table-amelie-2026-10-17-1030            # dry run
   node scripts/restore-backup.mjs ~/Downloads/la-table-amelie-2026-10-17-1030 --apply
   ```

   It refuses a table or bucket that already holds data unless `FORCE=1`, writes items in batches of 25 and uploads each object with its content type. Ids and keys are unchanged, so the restored app finds the same recipes, photos and attachments.
3. Point the API at the new tables and bucket (the SSM parameters, then a deploy or a `.env` edit and `pm2 restart`) and log in. The admin credentials and `JWT_SECRET` are not in the archive; they stay in SSM.

### Assistant

The Assistant (chat sheet, [docs/redesign/08-assistant.md](docs/redesign/08-assistant.md)) needs an OpenAI key. The key never goes in the repo, the deploy template, `.env` on the server or the logs. The API reads it from one SSM SecureString through the instance role, cached and re-read every 15 minutes.

Create the parameter once. Type the value from a password manager, not from a terminal history or a chat:

```bash
read -rs KEY   # paste the key; nothing is echoed and it stays out of the shell history
aws ssm put-parameter --profile production --region eu-north-1 \
  --name /la-table-amelie/production/OPENAI_API_KEY \
  --type SecureString \
  --value "$KEY"
unset KEY
```

Rotate with the same command plus `--overwrite`; the running API picks the new key up within 15 minutes, no restart. Rotate any key that was ever pasted in a chat, a ticket, a screenshot or a commit, even if it was removed afterwards.

The instance role needs `ssm:GetParameter` on `arn:aws:ssm:eu-north-1:*:parameter/la-table-amelie/production/OPENAI_API_KEY`; `./scripts/provision-new-tables.sh` writes that statement (and the role created by `scripts/create-ec2.sh` already covers the whole prefix). No `kms:Decrypt` statement is needed when the SecureString uses the default `aws/ssm` key, which is the case for the command above. Add one on the key ARN only if you create the parameter with `--key-id`.

Optional model: `aws ssm put-parameter --name /la-table-amelie/production/OPENAI_MODEL --type String --value gpt-5.6-terra`. Absent means the default. Any Responses-API model id works.

The deploy (`.github/workflows/cd-deploy.yml`) writes `OPENAI_API_KEY_PARAMETER` into `.env` when the parameter exists and `OPENAI_MODEL` from SSM. It never reads or writes the key itself. Push main after creating the parameter so `.env` carries the parameter name, or rely on the `NODE_ENV=production` default.

Locally, export the key in the shell that starts the API:

```bash
export OPENAI_API_KEY=...   # from your password manager, not committed anywhere
pnpm dev:backend
```

`GET /health` returns `assistant: true` when a key source is configured (`OPENAI_API_KEY` locally or a parameter name in production). The frontend hides the Assistant cell and the ⌘⇧L shortcut when it is `false`. A configured parameter name whose parameter does not exist yields a 503 `ASSISTANT_DISABLED` on the first message; an `AccessDenied` is logged loudly without the value.

### Adding a new DynamoDB table

1. Create the table in AWS Console or CLI (partition key: the entity's ID field, String, on-demand billing) and declare it in `infrastructure/lib/data-stack.ts`.
2. Add the SSM parameter: `aws ssm put-parameter --name "/la-table-amelie/production/MY_TABLE" --value "ta-my-table-prod" --type String`.
3. Add the env var to `apps/backend/src/config/config.service.ts` and `scripts/ec2-bootstrap.sh`.
4. On the existing EC2: append the var to `.env` and run `pm2 restart la-table-amelie-api`.

---

## Local Development

```bash
# Select the Node.js version from .nvmrc (install it with nvm install if needed)
nvm use

# Install dependencies
pnpm install

# Build shared types (required before starting backend)
pnpm build:types

# Start backend (http://localhost:3001)
pnpm dev:backend

# Start frontend in a second terminal (http://localhost:5173)
pnpm dev:web
```

Run `nvm use` in each terminal. `pnpm dev:frontend` also starts the frontend.

For Codex access to the production API, see [MCP access](docs/MCP.md). Generate a separate production key for each person with `pnpm mcp:key`. Raw keys stay in local files.

The backend connects to real AWS DynamoDB by default. To use DynamoDB Local instead, add `DDB_ENDPOINT=http://localhost:8000` to `apps/backend/.env`.

---

## Scripts

| Script | Description |
|---|---|
| `scripts/setup-ssm-params.sh` | Store all secrets in SSM (run once before first deploy) |
| `scripts/ec2-bootstrap.sh` | EC2 User Data, bootstraps the server on first boot |
| `scripts/create-ec2.sh` | Provision a new EC2 instance |
| `scripts/setup-s3-cloudfront.sh` | Set up frontend S3/CloudFront manually |
| `scripts/setup-route53.sh` | DNS configuration |
| `scripts/attach-cert-cloudfront.sh` | Attach ACM certificate to CloudFront |
| `scripts/seed-local.mjs` | Seed a realistic week (recipes, clients, events, ledger, two offers, the seven offer documents, placeholder brand images) into a local stack |
| `scripts/import-offer-documents.mjs` | Import the seven 2026 offer documents through the API; skips the ones already present |
| `scripts/merge-categories.mjs` | Persist the merged recipe category and the category list; dry run without `--apply` |
| `scripts/migrate-categories-2026-10.mjs` | Rewrite Zakouskis and Mignardises into Apéritif and Dessert on recipes, event lines, offers, client templates and the category list; dry run without `--apply` |
| `scripts/list-grocery-lists.mjs` | Read-only: one line per grocery list with its events and range, and the count of lists without `eventIds` |
| `scripts/grant-backup-permissions.sh` | Add `s3:ListBucket` to the instance role so the backup download can list the bucket; safe to re-run |
| `scripts/restore-backup.mjs` | Load an extracted backup into the tables and bucket named in the environment; dry run without `--apply`, refuses non-empty targets unless `FORCE=1` |

## Provisioning the clients and ledger tables on an existing deployment

```bash
./scripts/provision-new-tables.sh production prod eu-north-1
git push origin main
```

The script creates `ta-clients-prod` and `ta-ledger-prod` with point-in-time recovery, writes the `CLIENTS_TABLE` and `LEDGER_TABLE` SSM parameters and refreshes the instance role policy (seven table ARNs plus `ssm:GetParameter` on the Assistant key parameter); it is safe to re-run. The deploy workflow then rewrites `apps/backend/.env` from SSM and restarts the API; `GET /health` reports both tables as `true`.

## Local smoke test

`scripts/smoke-local.mjs` exercises every endpoint against DynamoDB Local (Java 17, jar from AWS). Start DynamoDB Local on port 8000, create the tables with `scripts/dynamodb-local-tables.sh http://localhost:8000 local`, build the backend, then start the API from a directory with no `.env` and every variable inline (`DDB_ENDPOINT=http://localhost:8000`, the seven `*_TABLE` names with the `-local` suffix, fake AWS keys, `S3_BUCKET`, `ADMIN_CREDENTIALS` with a bcrypt hash for the smoke password, `JWT_SECRET`, `PORT=3101`). Then run `node scripts/smoke-local.mjs`. The script prints PASS or FAIL per check and exits 1 on any failure. The last section (offer documents and brand images) uploads `scripts/fixtures/brand/logo.png` through the API, so `S3_BUCKET` must name a bucket the inline AWS credentials can write to; the other checks do not touch S3.
