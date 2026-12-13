# Codex access to the production API

The MCP server runs on each person's computer and calls the production Recipe Book API at `https://d1vq7za6dlbnsc.cloudfront.net/api/admin`. API keys stay in local credential files. Production stores only SHA-256 hashes in SSM and the backend environment.

The tools support ingredients, recipes, events and tasks, grocery lists, clients, offers and brochures, ledger and invoice inbox, stock, production planning, settings, and file uploads. The API keeps its existing validation and business rules. Browser login tokens still work.

## Connect Codex

Install the workspace and build the shared schemas:

```sh
nvm use
pnpm install
pnpm build:types
```

Place your production credential file at `.env.mcp.local`. Register the server using absolute paths:

```sh
codex mcp add recipe-book -- \
  "$(command -v node)" \
  "--env-file=$PWD/.env.mcp.local" \
  "$PWD/apps/mcp/src/index.mjs"
```

Restart Codex after registration. Use `codex mcp list` to check the configuration. This follows the [official Codex MCP documentation](https://learn.chatgpt.com/docs/extend/mcp?surface=cli). Other MCP clients can use the same executable and arguments for stdio. Start Node directly so pnpm status messages cannot enter the protocol stream.

The MCP client needs the production API URL and its own API key. It does not need AWS credentials, SSH access, admin passwords, or `JWT_SECRET`.

## Create and share production keys

Key issuance is an administrator operation. It requires the AWS CLI with an active `production` profile, access to the Recipe Book EC2 instance and SSM parameter, and `~/.ssh/la-table-amelie-key.pem`. The instance SSH host key must already be trusted.

Create one key per person. Read access is the default:

```sh
pnpm mcp:key --name colleague --access read --output .env.colleague.local
```

For write access:

```sh
pnpm mcp:key --name colleague --access write --output .env.colleague.local
```

The command discovers the running production instance, generates a random 256-bit key, and saves it in the local client file with permission `0600`. It adds the hash to `/la-table-amelie/production/API_KEYS` as an SSM SecureString, preserves existing entries, refreshes the production backend's hashes, restarts the API, and checks its health. It refuses to overwrite a client file or reuse a key name. It never prints the raw key. The command targets production by default.

Use `--profile`, `--region`, or `--ssh-key` to override the administrator's AWS profile, region, or SSH key path. No development database or backend environment file is changed by production key issuance.

Give each person their `.env.colleague.local` through your chosen private channel. They need a checkout with the dependencies and built schemas, then register the MCP entrypoint with that credential file. They do not need the administrator's AWS or SSH credentials.

`read` keys can only send GET, HEAD, or OPTIONS requests. The MCP client also hides write tools when `RECIPE_BOOK_READ_ONLY=true`. The backend enforces access regardless of that client setting. `write` keys grant admin read and write access, including deletion.

API keys do not expire. To revoke one, remove its named hash from the production SSM array, refresh the running backend's `API_KEYS` from that parameter, and restart the API. Rotating a key means revoking it and generating another one. The deploy workflow and EC2 bootstrap also load the SSM parameter.

If issuance fails after updating SSM, the client file is retained locally. Check the SSM entries and running backend before retrying. Do not retry an interrupted write without checking its result.

## Development access

Development key creation is a separate command:

```sh
pnpm mcp:key:local --name developer --access write --output .env.developer.local
```

This targets `http://localhost:3001/api/admin` and adds a hash to `apps/backend/.env`. Restart the development backend to load it. Use `--api-url` or `--backend-env` to override those local settings.

Both `.env.mcp.local` and `.env.person.local` patterns are ignored by Git. Backend environment files contain server credentials and should not be distributed.

## Tools

| Tool         | Purpose                                                                                                    |
| ------------ | ---------------------------------------------------------------------------------------------------------- |
| `api_routes` | Discover operations. Set `resource` and `includeSchemas=true` for request schemas from the shared API DTOs |
| `api_get`    | Read a relative API path and optional query parameters                                                     |
| `api_write`  | POST, PATCH, or PUT a JSON request or invoke an action                                                     |
| `api_delete` | Delete a record or attachment                                                                              |
| `api_upload` | Upload a local file using multipart form-data                                                              |

Paths are relative to `/api/admin`. Example: `api_get({"path":"/ingredients"})`. To classify an ingredient, call `api_write({"method":"PATCH","path":"/ingredients/<id>","body":{"storage":"dry"}})`.

Use `fresh` for produce, dairy, meat, fish, and frozen products. Use `dry` for pantry goods such as flour, grains, oils, nuts, dried legumes, and tins. This field controls grouping on future grocery lists. Existing saved lists keep their stored categories.

Authentication, backup downloads, binary image downloads, and the streaming assistant chat are outside the MCP catalogue. Read an existing record before editing it. Remote connections require HTTPS. The MCP server refuses redirects, limits requests to 45 seconds, and never retries writes automatically.

## Deployment

Production API key support was installed on 13 December 2026. Only the compiled auth guard and configuration modules were updated. The previous modules and environment are backed up on the instance in `/home/ec2-user/la-table-amelie-ops-20261213-mcp`.

The source changes remain uncommitted. Include them in the next normal deployment so it retains API key support and the SSM loading changes.

## Checks

```sh
pnpm test:mcp
pnpm --filter @apps/backend test --runInBand --coverage=false
pnpm --filter @apps/backend type-check
```
