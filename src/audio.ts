import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export type Exec = ExtensionAPI["exec"];

/** Command-line players that exit when the file ends, in order of preference. */
const PLAYERS: readonly (readonly [command: string, ...args: string[]])[] = [
  ["afplay"],
  ["ffplay", "-nodisp", "-autoexit", "-loglevel", "quiet"],
  ["mpv", "--no-video", "--really-quiet"],
  ["mpg123", "-q"],
];

/** Plays audio on this machine and resolves when it ends or `signal` stops it. */
export async function playAudio(exec: Exec, audio: Uint8Array, extension: "mp3" | "wav", signal: AbortSignal): Promise<void> {
  const player = await findPlayer(exec);
  if (!player) throw new Error("No audio player found. Install ffmpeg or mpv to listen from pi.");
  const dir = await mkdtemp(join(tmpdir(), "pi-telnyx-"));
  try {
    const file = join(dir, `audio.${extension}`);
    await writeFile(file, audio, { mode: 0o600 });
    if (signal.aborted) return;
    const [command, ...args] = player;
    const result = await exec(command, [...args, file], { signal });
    if (result.code !== 0 && !signal.aborted) throw new Error(`${command} could not play the audio${result.stderr ? `: ${result.stderr.trim().split("\n")[0]}` : "."}`);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function findPlayer(exec: Exec): Promise<(typeof PLAYERS)[number] | undefined> {
  const lookup = process.platform === "win32" ? "where" : "which";
  for (const player of PLAYERS) {
    const found = await exec(lookup, [player[0]]).catch(() => undefined);
    if (found?.code === 0) return player;
  }
  return undefined;
}
