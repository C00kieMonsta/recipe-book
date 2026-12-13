# Persistent collaboration preferences

- Before starting repository changes, run `git fetch` and `git pull` to bring the working branch up to date.
- The user has authorized merging their requested changes into `main` without asking again.
- **Work directly on `main`. Never create new Git branches or worktrees, and do not open pull requests for new work.** This is the user’s permanent preference and supersedes previous branch/PR instructions. Integrate existing branches into `main` when requested; preserve any uncommitted work.
- For code changes on `main`, run the relevant tests, type checks and production builds before pushing (the Application CI workflow is the baseline). When integrating an already-pushed branch, verify Application CI passed on its exact commit before integrating it. After pushing `main`, confirm the deployment workflow passes for the exact pushed commit; investigate failures and fix them before reporting success. Never report a skipped, cancelled, or unverified check as a pass.

- For requests to read or update the live Recipe Book application, prefer its existing MCP server (`apps/mcp/src/index.mjs`) using the local credentials in `.env.mcp.local`; never print or commit the credentials. Application data updates do not require repository changes.
