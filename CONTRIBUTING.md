# Contributing

```sh
npm install
npm run check
npm test
```

- Tests use `node:test` and the local mock in `test/mock-telnyx.ts`. They must never call Telnyx or need a key.
- Keep `src/` free of runtime dependencies. pi supplies `@earendil-works/pi-coding-agent` and `typebox`.
- Code must run on pi-rust's QuickJS engine as well as Node: use `fetch`, `node:fs/promises`, `node:path`, and `node:os`, and only TypeScript syntax that strips to JavaScript (no enums, namespaces, or parameter properties).
- When you change a Telnyx request, update `docs/telnyx-api.md` with the doc page and the date you read it.
- Changes to the call script in `src/brief.ts` change every call. Describe the before and after in the pull request.
- Commit messages use Conventional Commits, such as `feat(call): retry dialing once`.
