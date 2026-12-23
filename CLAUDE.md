# Working on NeatoOS

- **Help is part of every feature.** Any change a user can notice (new feature, enhancement, changed button, fix) updates
  its page in `docs/` in the same commit – and the Spanish twin `docs/*.es.md` where one exists: what it does, where to
  find it (including the phone path: bottom bar → More → …), step by step, and the plain words people would search for
  ("video call", "log a call"). The in-app assistant answers how-to questions only from these pages (`ghl_app_help`,
  docs/agent.md#app-help). Check with `npx vitest run tests/app-help-rank.test.ts` and add a question there for big features.
- UI strings are German message IDs with English and Spanish catalogs in `web/src/i18n/{en,es}/`; run `npm run i18n:check`.
- Before committing: `npm run typecheck`, `npx tsc -p tsconfig.server.json --noEmit`, `npm run docs:check` (after `git add`),
  and the targeted tests (`npx vitest run <files> --pool=forks --maxWorkers=2`; the full suite needs more memory).
- See CONTRIBUTING.md for the full rules.
