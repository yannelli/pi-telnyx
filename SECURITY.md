# Security

## Report a vulnerability

Open a [private security advisory](https://github.com/yannelli/pi-telnyx/security/advisories/new). Do not open a public issue for a vulnerability.

## What pi-telnyx protects

- **The Telnyx API key.** `/telnyx setup` writes it to `~/.pi/agent/ext/telnyx/keys.json` with mode `0600`, in a directory with mode `0700`. `TELNYX_API_KEY` overrides the file. The key goes only to `baseUrl` in an `Authorization` header. `baseUrl` must use HTTPS, except for `localhost`, which the tests use. The key never appears in tool results, notifications, or errors.
- **Who gets called.** With the default `confirmCalls: "unlisted"`, a call to a number that is not the owner or a saved contact shows a confirm dialog with the number, the TLDR, and the questions. In print and JSON modes, where pi has no dialog, the call is refused. Only the global config file sets contacts; pi-telnyx reads no project config, so a repository cannot add numbers.
- **The voice agent's instructions.** The call script is built from the tool arguments. pi-telnyx breaks `{{` and `}}` in that text, so an argument cannot inject a Telnyx template variable such as another secret.
- **Transcripts on this machine.** With `keepHistory` on, the default, the last 50 calls and their transcripts are in `~/.pi/agent/ext/telnyx/state.json` with mode `0600`. Turn it off in `/telnyx settings`, or press <kbd>c</kbd> twice in Recent calls to delete them.

## What it does not protect

- **What the model puts in a call.** The pi agent writes the TLDR, the questions, and the context. Anything in them can be spoken to the callee. Keep secrets out of the context you give pi, and review the confirm dialog.
- **What Telnyx stores.** Telnyx keeps call records and transcripts according to the assistant's `privacy_settings` in the Telnyx portal. It keeps recordings when recording is on in `/telnyx voice`. Setup creates the voice agent with recording off, but Telnyx records by default, so an assistant you already had may record. pi-telnyx reads that setting before each call and has the greeting tell everyone but you.
- **Inbound calls.** The caller ID number reaches the same voice agent when someone calls it back. That agent tells callers the line only places calls and hangs up.
