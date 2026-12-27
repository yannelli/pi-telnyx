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

## Website

The site at [pi-telnyx.ryanyannelli.com](https://pi-telnyx.ryanyannelli.com/) is static and has no dependencies. `site/build.py` holds the copy and writes `site/public/index.html` from `site/index.template.html`. Run it after an edit and commit the result, since CI checks that they match.

```bash
python3 site/build.py
python3 -m http.server 4410 --directory site/public   # preview
cd site && npx wrangler deploy                         # Cloudflare Workers
```

`brand/render-receiver.py` renders the receiver in Blender. Its header has the commands.
