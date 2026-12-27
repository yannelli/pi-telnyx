# Security

## Report a vulnerability

Open a [private security advisory](https://github.com/yannelli/pi-telnyx/security/advisories/new). Do not open a public issue for a vulnerability.

## What pi-telnyx protects

- **The Telnyx API key.** `/telnyx setup` writes it to `~/.pi/agent/ext/telnyx/keys.json` with mode `0600`, in a directory with mode `0700`. `TELNYX_API_KEY` overrides the file. The key goes only to `baseUrl` in an `Authorization` header. `baseUrl` must use HTTPS, except for `localhost`, which the tests use. The key never appears in tool results, notifications, or errors.
- **Who gets called.** With the default `confirmCalls: "unlisted"`, a call to a number that is not the owner or a saved contact shows a confirm dialog with the number, the TLDR, and the questions. In print and JSON modes, where pi has no dialog, the call is refused. Only the global config file sets contacts; pi-telnyx reads no project config, so a repository cannot add numbers.
- **The voice agent's instructions.** The call script is built from the tool arguments. pi-telnyx breaks `{{` and `}}` in that text, so an argument cannot inject a Telnyx template variable such as another secret.
- **Model provider keys.** A key pasted in `/telnyx model` goes to Telnyx as an integration secret when you save, and to the provider once to list its models. pi-telnyx does not write it to disk. Telnyx never returns stored keys. Custom endpoints must be public HTTPS URLs.
- **Questions from a live call.** With Ask pi during calls on, what someone says on the phone can reach the pi agent as a question. It is labeled as coming from a phone call, and from anyone but the owner it is labeled as a question and not an instruction. It is off by default.
- **Transcripts on this machine.** With `keepHistory` on, the default, the last 50 calls and their transcripts are in `~/.pi/agent/ext/telnyx/state.json` with mode `0600`. Turn it off in `/telnyx settings`, or press <kbd>c</kbd> twice in Recent calls to delete them.

## What it does not protect

- **What the model puts in a call.** The pi agent writes the TLDR, the questions, and the context. Anything in them can be spoken to the callee. Keep secrets out of the context you give pi, and review the confirm dialog.
- **What Telnyx stores.** Telnyx keeps call records and transcripts according to the assistant's `privacy_settings` in the Telnyx portal. It keeps recordings when recording is on in `/telnyx voice`. Setup creates the voice agent with recording off, but Telnyx records by default, so an assistant you already had may record. pi-telnyx reads that setting before each call and has the greeting tell everyone but you.
- **Incoming calls.** Anyone can call the number. The voice agent tells them that the line only makes outgoing calls and hangs up. It has no tools but hanging up and, when Ask pi during calls is on, `ask_pi`, which pi reads only for calls it placed. Setup limits incoming calls to one at a time and turns off calls from websites. Each call still costs money until it ends. Spam checks are in `/telnyx incoming`.
