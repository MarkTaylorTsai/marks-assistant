# Contributing

Thanks for helping. This is a small personal project, so keep changes focused.

1. Use Node.js 20 or newer (`.nvmrc` pins 22) and run `npm ci`.
2. Make your change on a branch. Add or update tests in `test/` for any logic change;
   the tests use `node --test` and in-memory fakes, so they need no network or credentials.
3. Run `npm run check` (ESLint, Prettier check and tests). `npm run format` fixes formatting.
4. Open a pull request and fill in the template.

Code style: ES modules, Prettier formatting (see `.prettierrc.json`), dates and times always
handled in `TIMEZONE` through `moment-timezone`. Never commit `.env` files or real keys.
