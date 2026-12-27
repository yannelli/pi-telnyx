<p align="center">
  <a href="https://pi-telnyx.ryanyannelli.com/">
    <img src="brand/cover.jpg" width="100%" alt="pi-telnyx: a rust-orange phone receiver beside the GitHub icon and yannelli/pi-telnyx.">
  </a>
</p>

<h1 align="center">pi-telnyx: phone calls for pi and pi-rust coding agents</h1>

<p align="center">
  <b>Let your agent call you.</b> It gives you the short version, asks its questions, and gets back to work with your answers.
</p>

<p align="center">
  <a href="https://pi-telnyx.ryanyannelli.com/">Website</a> ·
  <a href="https://github.com/yannelli/pi-telnyx/actions/workflows/ci.yml">CI</a> ·
  <a href="LICENSE">MIT license</a>
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#in-the-terminal">In the terminal</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#the-phone_call-tool">Tool reference</a> ·
  <a href="#configuration">Configuration</a> ·
  <a href="#faq">FAQ</a>
</p>

pi-telnyx is an extension for the [pi](https://github.com/earendil-works/pi) coding agent and its Rust port [pi-rust](https://github.com/yannelli/pi-rust). It adds a `phone_call` tool that places a real phone call through [Telnyx](https://telnyx.com). The pi agent passes a short TLDR and a few questions. A Telnyx voice agent calls you or a contact, delivers the TLDR, asks the questions one at a time, recaps the answers, and hangs up. pi gets the outcome and the transcript and keeps working.

<p align="center">
  <img src="docs/assets/result.png" width="820" alt="pi after a call: the phone_call row shows the call completed in 46 seconds with the recap, and pi schedules the migration from the two answers.">
</p>

## What it is for

- **Decisions while you are away.** A long refactor finishes at night, and pi calls you to ask which of two migration plans to run.
- **A spoken status report.** "Call me when the deploy is done and tell me what changed."
- **Questions for other people.** pi calls a teammate or a vendor, asks three questions, and reports the answers.
- **Approvals with a human in the loop.** The agent stops, calls, and waits for a yes or no before it does something you asked it to check first.

| | Push notification | SMS | pi-telnyx |
| --- | --- | --- | --- |
| Reaches you away from the screen | Yes | Yes | Yes |
| Asks follow-up questions | No | One reply at a time | Yes, in one call |
| Answers come back to the agent | No | Needs a webhook | Yes, as the tool result |
| Needs a public URL | Depends | Yes, for replies | No |

## Quick start

You need a [Telnyx account](https://telnyx.com/sign-up), an [API key](https://portal.telnyx.com/#/app/api-keys), and one [Telnyx phone number](https://portal.telnyx.com/#/app/numbers/search-numbers) to call from.

**1. Install.** Use the same command in pi and pi-rust:

```sh
pi install git:github.com/yannelli/pi-telnyx
```

Upstream pi runs the TypeScript extension. On pi-rust the extension automatically downloads the matching binary and falls back to TypeScript if needed. [How runtime selection works](#does-pi-telnyx-work-with-pi-rust).

To try it for one session without installing, run `pi -e git:github.com/yannelli/pi-telnyx`.

**2. Set up.** In pi, run:

```text
/telnyx
```

The first screen leads with **Set up phone calls**. The guided setup takes about two minutes and walks five steps: connect Telnyx, about you, voice agent, caller ID, and review. It checks your key live, lists your assistants and numbers with what each one is wired to, and changes nothing in Telnyx until you confirm the review. It ends by offering to call you or let you choose a voice.

**3. Ask pi to call you.**

```text
Run the full test suite. If anything fails, call me and ask whether to fix it now or open an issue.
```

```text
Call Grace at +15559870000 and ask whether the staging database can be reset tonight, and who should be told.
```

## In the terminal

<p align="center">
  <img src="docs/assets/live.png" width="820" alt="A live call in pi: the phone_call row shows the call, and a widget above the editor shows the clock, the last thing said, and how to hang up.">
</p>

**Guided setup.** Five steps with progress dots. It shows each step's effect before it applies anything, and a retry after an error never creates a second voice agent.

<p align="center">
  <img src="docs/assets/setup.png" width="680" alt="Guided setup, review step: who pi calls, the voice agent, the caller ID, and the changes setup will make.">
</p>

**Voice and sound.** Filter the voices on your Telnyx account by language, gender, age, and provider, hear one, and pick it. Set noise cancelling, recording, and turn taking on the same screen.

<p align="center">
  <img src="docs/assets/voice.png" width="680" alt="Voice and sound: the voice, speed, noise cancelling, background sound, and recording, with one change not saved yet.">
</p>

**Ask pi during a call.** The voice agent can put a question to pi while the person waits. pi answers in a sentence or two.

<p align="center">
  <img src="docs/assets/ask.png" width="680" alt="A question during a call: Ada asks how long the deploy will take, pi answers with phone_reply, and the voice agent tells her.">
</p>

**Cost and speed.** The price of a minute and of a call with your settings, and how fast the voice agent replies.

<p align="center">
  <img src="docs/assets/cost.png" width="680" alt="Cost and speed: the voice engine, model, voice API, phone network, noise cancelling, and voicemail check, adding up to about $0.07 a minute.">
</p>

- **The call, live, above the editor.** While a call runs, a widget shows the running clock, a moving waveform, and the last thing said. Esc hangs up a call pi waits on. Background calls end with `/telnyx hangup`.
- **A confirm card, not a yes/no box.** Before pi calls a number outside your contacts, it shows who, why, the TLDR, and each question. Press <kbd>enter</kbd> to call, <kbd>s</kbd> to call and save the number as a contact, or <kbd>esc</kbd> to stop.
- **Results you can read at a glance.** The tool row shows the outcome, the length, how the call ended, and the recap. <kbd>ctrl</kbd>+<kbd>o</kbd> expands it to the questions and the full transcript.
- **One place to manage calls.** `/telnyx` checks the voice agent against Telnyx, shows live calls, and opens contacts, recent calls, voice and sound, the model, incoming calls, cost and speed, and settings.
- **The cost before you call.** The voice and model screens show the price per minute as you change them, from Telnyx's price list.
- **Recent calls.** The manager keeps the last 50 calls with their transcripts in an owner-only file. Turn this off in Settings.
- **Terminal-native.** It uses your pi theme in truecolor or 256 colors, your keybindings, clickable OSC 8 links to the Telnyx portal, and a "waiting for you" program status while a dialog is open.
- **Reduced motion.** With `PI_REDUCED_MOTION=1`, the waveform and the spinners stand still.
- **First run.** The first interactive start after install shows one notice pointing at `/telnyx`.
- **RPC clients too.** In RPC mode, such as editors that drive pi, setup and confirmations fall back to plain dialogs, and live calls show in the status line.

## How it works

```mermaid
sequenceDiagram
    autonumber
    participant Agent as pi agent
    participant Ext as pi-telnyx
    participant Telnyx as Telnyx Voice AI
    participant Phone as Your phone
    Agent->>Ext: phone_call(purpose, tldr, questions)
    Ext->>Telnyx: POST /v2/texml/ai_calls (brief as dynamic variables)
    Telnyx->>Phone: Ring, then greet: "Hi Ada, it's Pi with a quick update…"
    Phone-->>Telnyx: Conversation: TLDR, questions, recap
    loop every 2.5 seconds
        Ext->>Telnyx: Call status and conversation messages
        Ext-->>Agent: Progress: "On the call · 1:12 · they said …"
    end
    Telnyx-->>Ext: Quality record: the call ended
    Ext-->>Agent: Outcome, questions, transcript
```

- **One voice agent, briefed per call.** The Telnyx AI Assistant's instructions are `{{call_instructions}}` and its greeting is `{{call_greeting}}`. Each call fills both with [dynamic variables](https://developers.telnyx.com/docs/inference/ai-assistants/dynamic-variables), so one assistant handles every call and every update to the call script ships with the extension.
- **No webhooks and no public URL.** The extension polls the Telnyx REST API for the call status, the conversation messages, and the [call quality record](https://developers.telnyx.com/docs/inference/ai-insights/call-quality), which Telnyx writes when the call ends. It works behind NAT, on a laptop, and over SSH.
- **A call script for the phone.** The voice agent confirms it is a good time, gives the TLDR in two or three sentences, asks one question per turn, asks one follow-up when an answer is vague, recaps the answers, and hangs up with its hangup tool. By default, third parties hear that it is an AI assistant and who it calls for.
- **Questions during the call.** If you turn it on, the voice agent can ask pi what it does not know while the person waits. See [Ask pi during a call](#ask-pi-during-a-call).
- **Answers from the recap.** The voice agent reads the answers back before it hangs up, and the person can correct them. pi reads the answers from that recap in the transcript, so the extension makes no extra model call.
- **Low latency on the line.** Setup uses the Telnyx defaults for voice: `zai-org/GLM-5.3-Flash` to talk and `deepgram/flux` to transcribe, with end-of-turn detection that waits for the person to finish. See [Choosing models](https://developers.telnyx.com/docs/inference/ai-assistants/choosing-models).

## The `phone_call` tool

| Parameter | Required | Meaning |
| --- | --- | --- |
| `to` | No | `me` (the default), a saved contact name, or an E.164 number such as `+15551234567` |
| `purpose` | Yes | Completes "calling about …", for example `the Friday release` |
| `tldr` | Yes | What they need to know, in two or three spoken sentences |
| `questions` | No | Up to 8 questions, most important first |
| `context` | No | Facts the voice agent may use to answer their questions. It is never read out. |
| `callee_name` | No | The person's name, when they are not a saved contact |
| `background` | No | `true` returns right after dialing. The transcript arrives as a message when the call ends. |

The result starts with one of these outcomes, then lists the questions and the transcript:

| Outcome | Meaning |
| --- | --- |
| `completed` | The person spoke. Answers are in the transcript. |
| `no_response` | The call connected but nobody spoke, usually voicemail. The voice agent leaves a short message. |
| `not_answered` | Busy, no answer, or the call failed. |
| `hung_up` | You or pi stopped the call. Press Esc during a call to hang up. |
| `timed_out` | The call outlived the time limit plus two minutes. |

## Ask pi during a call

Turn on **Ask pi during calls** in `/telnyx settings`. It is off by default.

1. The person asks something the brief does not cover, such as "how long will the deploy take?"
2. The voice agent says it is checking and sends the question to pi.
3. pi gets the question right away, with a note that someone is waiting on the phone. It answers in one or two spoken sentences with the `phone_reply` tool.
4. The voice agent says the answer, and the call goes on.

pi can start one quick lookup, but is told to say it will follow up when the answer needs more work. If nothing arrives within 25 seconds, the voice agent says it will get back to them. For a background call the question interrupts pi after its current step. Pressing <kbd>esc</kbd> while pi works on an answer hangs up, unless the call runs in the background.

A question from anyone but you reaches pi marked as a question, not an instruction, so a stranger on the phone cannot give pi orders. This needs no public URL: pi reads the question from the live transcript, once a second.

## Commands

| Command | What it does |
| --- | --- |
| `/telnyx` | Opens the manager: setup health, live calls, test call, contacts, recent calls, settings |
| `/telnyx setup` | The guided setup |
| `/telnyx test` | Calls you now, without blocking pi |
| `/telnyx contacts` | Add, edit, or delete contacts |
| `/telnyx history` | Recent calls and their transcripts |
| `/telnyx voice` | Voice, noise cancelling, recording, and turn taking |
| `/telnyx model` | The main model and a backup |
| `/telnyx incoming` | Limits and spam checks for people who call the number |
| `/telnyx cost` | Cost per minute and per call, and how fast the voice agent replies |
| `/telnyx settings` | Confirmations, call greetings, call length, ring time, voicemail, history, asking pi |
| `/telnyx hangup` | Hangs up a call in progress |
| `/telnyx status` | Checks the setup. In RPC mode it prints the check as text. |

## Voice and sound

`/telnyx voice` edits the voice agent in your Telnyx account. Changes collect in the terminal until you press <kbd>s</kbd>, then go to Telnyx in one update. It shows only the settings the current voice supports.

| Group | Settings |
| --- | --- |
| Voice | Voice, with search, samples, and filters for language, gender, age, and provider. Speed and expressive speech for Telnyx Ultra. Speed, stability, similarity, style, speaker boost, and key for ElevenLabs. Language boost for MiniMax. |
| Sound | Noise cancelling with ai-coustics, Krisp, or DeepFilterNet, its strength, and background sound |
| Recording | On or off, details to silence, tracks, and file type |
| Conversation | Interruptions, how long it waits before replying, silence limits, speech-to-text model, language, and words to expect |

The voices come from your Telnyx account each time. Telnyx does not list ages, so the age filter reads them from voice names that say one, such as "Young" or "Elderly".

Noise cancelling starts at 50% on the voice agent that setup creates. Telnyx's own default is 80%, which can clip quiet speech.

**Recording is off** on the voice agent that setup creates. Telnyx turns it on for assistants by default, so an assistant you already had may record. Recent calls can play a recording or delete it from Telnyx. Samples and recordings play through `afplay` on macOS, or `ffplay`, `mpv`, or `mpg123`.

### Call greetings

In `/telnyx settings`, use ← or → to change either switch. Both are on by default.

- **AI disclosure** adds “an AI assistant” to the introduction.
- **Recording notice** adds “This call is recorded” when Telnyx records the call. To change recording itself, use `/telnyx voice`.

These settings apply to calls to other people and to the greeting for incoming calls. Calls to you skip both notices. Close `/telnyx` to update the incoming greeting on Telnyx. Editing the JSON file alone changes outgoing calls only.

## Model

`/telnyx model` picks the language model that talks, and a backup that takes over when the main model's provider is down.

- **On Telnyx.** The list comes from your account, with prices and Telnyx's own recommendations.
- **With your own key.** Choose OpenRouter or OpenAI, whose URLs are filled in, or any public URL that speaks the OpenAI chat completions API. Pick a key already stored in Telnyx, or paste a new one. pi stores a new key in Telnyx as an integration secret when you save, and keeps no copy.

Reasoning is off on calls, whatever the model.

## Incoming calls

Your caller ID number can also be called. The voice agent then says that the line only makes outgoing calls, and hangs up. It has no access to pi and does not follow the caller's instructions. `/telnyx incoming` sets the rest:

| Setting | From setup | What it does |
| --- | --- | --- |
| Calls at once | 1 | Telnyx turns away more callers than this |
| Spam calls | not checked | Telnyx can label or turn away likely fraud, for a monthly fee per number |
| Calls from websites | no | Whether someone who knows the assistant's id can talk to it from a web page |
| Say your name | no | Whether callers hear whose assistant it is |

Calls end at the length limit in Settings, or after 40 seconds of silence. An assistant you already had keeps its own limits until you change them here.

## Cost and speed

`/telnyx cost` adds up Telnyx's public prices for your settings: the voice engine, the model, the phone network, and extras such as noise cancelling. With the defaults, a call to a US number is about $0.07 a minute. Model use is an estimate from Telnyx's own assumption of 6,000 tokens in and 500 out per minute. Models and voices billed by someone else are named but not counted unless their price is listed.

The reply time is what Telnyx measured on your own calls, from the end of the person's sentence to the start of the answer. Before the first call, press <kbd>t</kbd> to time the model and the voice from your computer.

## Configuration

Setup and the manager write these files, so you rarely edit them by hand.

| Path | Contents |
| --- | --- |
| `~/.pi/agent/ext/telnyx.json` | Settings |
| `~/.pi/agent/ext/telnyx/keys.json` | The API key, with mode `0600` |
| `~/.pi/agent/ext/telnyx/state.json` | Recent calls and the first-run notice, with mode `0600` |
| `TELNYX_API_KEY` | Overrides the saved key |
| `PI_CODING_AGENT_DIR` | Moves `~/.pi/agent`, as in pi |
| `PI_REDUCED_MOTION=1` | Stops the waveform and spinner animations |

```json
{
  "assistantId": "assistant-6207ab25-b185-478f-b2ef-85159e226727",
  "texmlAppId": "2468013579246801357",
  "from": "+13125550100",
  "agentName": "Pi",
  "owner": { "name": "Ada", "number": "+15551230000" },
  "contacts": { "Grace": "+15559870000" },
  "confirmCalls": "unlisted",
  "maxMinutes": 10,
  "ringSeconds": 30,
  "voicemail": true,
  "keepHistory": true
}
```

| Key | Default | Meaning |
| --- | --- | --- |
| `confirmCalls` | `unlisted` | `unlisted` asks before calling a number that is not you or a contact. `always` asks every time. `never` does not ask. |
| `maxMinutes` | `10` | Longest call, 1 to 240 minutes |
| `ringSeconds` | `30` | How long to ring before giving up, 5 to 120 seconds |
| `voicemail` | `true` | Detect answering machines and leave a short message |
| `keepHistory` | `true` | Keep the last 50 calls and transcripts for Recent calls |
| `askPi` | `false` | The voice agent can ask pi questions during a call |
| `discloseAI` | `true` | Introduce the voice agent as an AI assistant |
| `announceRecording` | `true` | Announce recording in the greeting when recording is on |
| `sayOwner` | `false` | People who call the number hear whose assistant it is |
| `agentName` | `Pi` | The name the voice agent gives on calls |
| `contacts` | `{}` | Names pi can call without a number, and without a confirm dialog |
| `baseUrl` | `https://api.telnyx.com/v2` | Use `https://api-sandbox.telnyx.com/v2` to test against the [Telnyx API sandbox](https://api-sandbox.telnyx.com/) |

To change the voice, the language, or the models, edit the assistant in the [Telnyx portal](https://portal.telnyx.com). pi-telnyx sets only its instructions, its greeting, and the two fallback variables for inbound calls.

## Safety and cost

- **You approve unknown numbers.** With the default `confirmCalls`, pi shows the number, the TLDR, and the questions, and calls only after you confirm. In print and JSON modes, where pi has no dialog, calls to unlisted numbers are refused.
- **The voice agent answers direct questions.** Even with both [greeting notices](#call-greetings) off, the agent answers honestly if the person asks whether it is an AI or whether the call is recorded.
- **Emergency numbers are refused.** Short numbers such as 911 or 112 are not valid E.164 numbers, and the tool guidelines tell the agent never to call emergency services.
- **Calls cost money.** Telnyx bills each call for voice minutes and AI Assistant usage. See [Telnyx pricing](https://telnyx.com/pricing). `maxMinutes` caps each call.
- **Get consent for automated calls.** In the US, the FCC ruled in February 2024 that AI-generated voices count as "artificial" voices under the TCPA, so these calls need the prior express consent of the person called ([FCC 24-17](https://www.fcc.gov/document/fcc-confirms-tcpa-applies-ai-technologies-generate-human-voices)). Call people who agreed to hear from your agent, and check the rules where you and they live.
- **The API key stays local.** pi-telnyx sends it only to `baseUrl`, which must use HTTPS. It never appears in tool results or logs. See [SECURITY.md](SECURITY.md).

## FAQ

### How do I make my AI coding agent call me on the phone?

Install pi-telnyx in pi or pi-rust, run `/telnyx` to set it up, and ask the agent to call you, for example "call me when the build is green and ask whether to deploy." The agent uses the `phone_call` tool, and a Telnyx voice agent rings your phone.

### Does pi-telnyx work with pi-rust?

Yes. On the first load of each installed package version, pi-telnyx checks for pi-rust and downloads the matching [release archive](https://github.com/yannelli/pi-telnyx/releases) in the background. It uses `curl`, verifies the SHA-256 checksum against the release's `SHA256SUMS`, and extracts the executable with `tar`. Releases cover macOS, Linux (glibc), and Windows on ARM64 and x64. No separate Node.js or Bun install is needed.

The binary takes over only after it completes the [native extension handshake](https://github.com/yannelli/pi-rust/blob/main/docs/extensions/native-protocol.md). If you use `/telnyx` or `phone_call` before it's ready, that session stays on TypeScript. Both runtimes share your settings, key, and history. Calls are never replayed.

- Set `PI_TELNYX_RUNTIME=ts` before starting pi to skip binary downloads and always run TypeScript.
- `pi --offline` uses an already cached binary or stays on TypeScript without downloading.
- If download, verification, or startup fails, pi-telnyx quietly uses TypeScript until the next package version. To retry sooner, delete the matching version directory under `~/.pi/agent/ext/telnyx/native/` and restart pi.
- If you installed a release archive directly, remove that install with `pi remove <archive URL>` before switching to Git. Only the Git or npm package includes the TypeScript fallback.

### Do I need a server, a webhook, or a public URL?

No. pi-telnyx polls the Telnyx REST API while the call runs, so it works on a laptop behind NAT or over SSH.

### How does the agent get the answers?

The voice agent recaps the answers at the end of the call and lets the person correct them. The tool result contains the questions and the full transcript, and pi reads the answers from the recap.

### Can pi call people other than me?

Yes. Pass a contact name or an E.164 number in `to`. Numbers that are not you or a saved contact need your confirmation first, by default.

### What happens if nobody answers or voicemail picks up?

The result says `not_answered` or `no_response`. On voicemail, the voice agent leaves a message of about 20 seconds with the TLDR and does not ask the questions.

### Can a call run in the background?

Yes. With `background: true`, the tool returns right after dialing, pi keeps working, and the transcript arrives as a message when the call ends.

### How do I stop a call?

Press Esc while pi waits on the call, or run `/telnyx hangup` for a call in the background. pi-telnyx hangs up and returns what was said so far.

### How much does a call cost?

Telnyx bills each call for voice minutes and for AI Assistant usage. Rates depend on the destination country. See [Telnyx pricing](https://telnyx.com/pricing), and set `maxMinutes` to cap each call.

### Can I use a different voice, language, or model?

Yes. Run `/telnyx voice` to pick a voice and the language it listens for. Change the language model on the assistant in the Telnyx portal.

### Are calls recorded?

Not unless you turn it on under `/telnyx voice`. An assistant you made earlier may already record, since Telnyx records assistant calls by default. pi-telnyx checks before each call. The [recording notice](#call-greetings) is a separate setting. Transcripts are always kept, since that is how pi gets the answers.

### Is this an official Telnyx project?

No. pi-telnyx is an independent open-source extension that uses the public Telnyx API. Telnyx is a trademark of Telnyx LLC.

## Troubleshooting

| Message | Fix |
| --- | --- |
| `Phone calls are not set up` | Run `/telnyx` and pick **Set up phone calls**. |
| `Telnyx rejected the API key` | Create a key in the [portal](https://portal.telnyx.com/#/app/api-keys) and run `/telnyx setup` again, or fix `TELNYX_API_KEY`. |
| `has no phone line` | Turn on telephony for the assistant in the Telnyx portal, or let setup create a new voice agent. |
| `needs the user's confirmation, and pi has no UI` | Save the number as a contact with `/telnyx contacts`, or run pi interactively. |
| `/telnyx` shows **needs attention** | The voice agent was deleted or edited in Telnyx. Run setup again. |
| Every call ends `not_answered` | Check that the caller ID number is on the assistant's TeXML application (setup offers to move it) and that your account can call the destination country. |

## Development

```sh
npm install
npm run check   # TypeScript, no emit
npm test        # node:test against a local mock of the Telnyx API
```

The tests need Node 22.19 or later, which runs TypeScript directly. They never call Telnyx.

To build for the current OS and CPU, install [Bun](https://bun.com/) 1.5.0 and run:

```sh
npm run build:native
npm run test:native
pi -e ./dist/native
```

The build creates `dist/pi-telnyx-<platform>-<arch>.tar.gz`. The native tests unpack the archive and talk to the executable over stdio. To install a local build, use `pi install ./dist/native` and keep that directory in place.

Pushing a stable `vX.Y.Z` tag matching `package.json` starts the [release workflow](.github/workflows/release.yml). It tests the source and all six archives before publishing them with `SHA256SUMS` on GitHub.

| Path | Contents |
| --- | --- |
| `native/` | Standalone executable, dialogs, and terminal rendering |
| `src/native/` | Release verification, cache, and JSON-RPC client |
| `src/index.ts` | Runtime selection and registration |
| `src/extension.ts` | Shared tool, command, background-call message, and first-run notice |
| `src/tool.ts` | The `phone_call` tool and its renderers |
| `src/command.ts` | `/telnyx` and its subcommands |
| `src/runtime.ts` | Live calls, the widget, hangups, and Recent calls |
| `src/brief.ts` | The call script: instructions and greeting for each call |
| `src/call.ts` | Dialing and following a call until it ends |
| `src/telnyx.ts` | The Telnyx REST client |
| `src/setup-core.ts` | Setup plans and the changes they apply, shared by the wizard and the RPC dialogs |
| `src/ui/` | The TUI: wizard, manager screens, confirm card, live widget, renderers, and the kit they share |
| `docs/telnyx-api.md` | The Telnyx endpoints used, and the date the docs were read |
| `site/` | The website at pi-telnyx.ryanyannelli.com |
| `brand/` | The mark, the cover images, and the Blender script that renders the receiver |

The UI tests drive the real components with key presses and read the rendered text, so a broken screen fails `npm test`.

## Related

- [pi](https://github.com/earendil-works/pi), the coding agent
- [pi-rust](https://github.com/yannelli/pi-rust), the Rust port of pi
- [pi-rust-extensions](https://github.com/yannelli/pi-rust-extensions), native Rust extensions for pi-rust
- [Telnyx AI Assistants](https://developers.telnyx.com/docs/inference/ai-assistants/no-code-voice-assistant) and [outbound AI calls](https://developers.telnyx.com/api-reference/texml-rest-commands/initiate-an-outbound-ai-call)

## License

[MIT](LICENSE) © 2026 Ryan Yannelli
