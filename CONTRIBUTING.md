# Contributing

## Local Setup
1. Install Node.js 20 or newer.
2. Run `npm install`.
3. Start the local simulation stack with `npm run dev:server` and `npm run dev:observer`.
4. Use `npm run cli -- --help` to inspect the agent interface.

## Validation
Run these before opening a pull request:

```bash
npm run build
npm run test
```

## Pull Requests
- Keep changes scoped to one concern.
- Update shared contracts before dependent runtime behavior.
- Include README updates when the public developer experience changes.
- Add or extend tests when runtime behavior changes.

## Bug Reports
When filing a bug, include:
- scenario id
- robot id
- commands or provider configuration used
- expected behavior
- observed behavior
