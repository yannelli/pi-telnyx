# Changelog

## [Unreleased]

- Git installs on pi-rust automatically download the matching macOS, Linux, or Windows binary. They quietly fall back to TypeScript on failure. Upstream pi stays on TypeScript.
- `/telnyx voice`: change the voice, speed, noise cancelling, background sound, recording, interruptions, silence limits, and speech-to-text from the terminal, saved to Telnyx in one update.
- Search the Telnyx voices and hear a sample before picking one.
- Play or delete a call's recording in Recent calls.
- Recording is now off on the voice agent that setup creates. Telnyx turns it on when it is not set.
- Setup picks a voice from the ones your Telnyx account lists. It used a fixed voice that Telnyx rejects with "Voice not found".
- The greeting says "This call is recorded" to everyone but you when it is.

## [0.1.0] - 2026-12-26

- `phone_call` tool: calls you, a contact, or an E.164 number through Telnyx, gives a TLDR, asks up to 8 questions, and returns the outcome and the transcript.
- `background: true` returns right after dialing and delivers the transcript as a message when the call ends.
- `/telnyx` manager: setup health checked against Telnyx, live calls, a test call, contacts, recent calls with transcripts, and settings.
- Guided setup in five steps that changes nothing in Telnyx until you confirm the review.
- A live-call widget above the editor with a clock, a waveform, the last line said, and how to hang up.
- A confirm card before calling numbers outside your contacts, with call and save as a contact.
- Tool and message renderers with the recap collapsed and the full transcript expanded.
- `/telnyx hangup`, Esc to hang up a call pi waits on, and `PI_REDUCED_MOTION=1` support.
- Plain dialogs and a status line in RPC mode. Calls to unlisted numbers are refused without a UI.
