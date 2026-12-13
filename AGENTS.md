# Persistent collaboration preferences

- Before starting repository changes, run `git fetch` and `git pull` to bring the working branch up to date.
- The user has authorized merging their requested changes into `main` without asking again.
- For code changes, use a branch and pull request; run the relevant tests, type checks and production builds (the Application CI workflow is the baseline). Confirm that GitHub Actions passed for the exact proposed commit before merging to `main`. After merging, confirm the deployment workflow passed; investigate failures and fix them before reporting success. Never report a skipped, cancelled, or unverified check as a pass.

- For requests to read or update the live Recipe Book application, prefer its existing MCP server (`apps/mcp/src/index.mjs`) using the local credentials in `.env.mcp.local`; never print or commit the credentials. Application data updates do not require repository changes.
