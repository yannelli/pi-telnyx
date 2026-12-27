import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { chmod, lstat, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { Exec } from "../audio.ts";

const RELEASES = "https://github.com/yannelli/pi-telnyx/releases/download";

export function supportsBinary(version: unknown): boolean {
  return typeof version === "string" && version.length > 0
    && ["darwin", "linux", "win32"].includes(process.platform) && ["arm64", "x64"].includes(process.arch);
}

export async function markFailed(binary: string, error: unknown): Promise<void> {
  await writeFile(join(dirname(binary), "failed"), String(error), { mode: 0o600 });
  await rm(binary, { force: true });
}

export async function installedVersion(): Promise<string> {
  const manifest = await readFile(new URL("../../package.json", import.meta.url), "utf8");
  return JSON.parse(manifest).version;
}

async function regularFile(path: string): Promise<boolean> {
  try {
    return (await lstat(path)).isFile();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

async function download(exec: Exec, cwd: string, version: string, executable: string, signal: AbortSignal): Promise<void> {
  const asset = `pi-telnyx-${process.platform}-${process.arch}.tar.gz`;
  const url = `${RELEASES}/v${version}`;
  const run = async (command: string, args: string[], timeout: number) => {
    signal.throwIfAborted();
    const result = await exec(command, args, { cwd, signal, timeout, maxBuffer: 65536 });
    if (result.code !== 0 || result.killed || result.truncated) throw new Error(`${command} failed (${result.code})`);
    return result.stdout;
  };
  const curl = ["-q", "-fsSL", "--proto", "=https", "--proto-redir", "=https", "--connect-timeout", "5"];
  const sums = await run("curl", [...curl, `${url}/SHA256SUMS`], 10000);
  const expected = sums.split(/\r?\n/).find((line) => line.slice(64) === `  ${asset}`)?.slice(0, 64);
  if (!expected || !/^[a-f0-9]{64}$/.test(expected)) throw new Error("Missing release checksum");

  const archive = join(cwd, asset);
  await run("curl", [...curl, "--max-filesize", "209715200", "-o", asset, `${url}/${asset}`], 60000);
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(archive, { signal })) hash.update(chunk);
  if (hash.digest("hex") !== expected) throw new Error("Release checksum mismatch");

  await run("tar", ["-xzf", asset, executable, "LICENSE", "NOTICE"], 30000);
  const binary = join(cwd, executable);
  if (!(await regularFile(binary))) throw new Error("Missing release executable");
  await chmod(binary, 0o700);
}

export async function cachedBinary(exec: Exec, agentDir: string, version: string, signal: AbortSignal): Promise<string | undefined> {
  if (!/^\d+\.\d+\.\d+$/.test(version)) return undefined;
  const root = join(agentDir, "ext", "telnyx", "native");
  const dir = join(root, `v${version}-${process.platform}-${process.arch}`);
  const executable = process.platform === "win32" ? "pi-telnyx.exe" : "pi-telnyx";
  const binary = join(dir, executable);
  if (await regularFile(join(dir, "failed"))) return undefined;
  if (await regularFile(binary)) return binary;
  if (/^(1|true|yes)$/i.test(process.env.PI_OFFLINE ?? "")) return undefined;

  // Creating the directory claims this version. Concurrent sessions and failed attempts use TS.
  await mkdir(root, { recursive: true, mode: 0o700 });
  try {
    await mkdir(dir, { mode: 0o700 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return undefined;
    throw error;
  }
  const staging = join(dir, "download");
  try {
    await mkdir(staging, { mode: 0o700 });
    await download(exec, staging, version, executable, signal);
    for (const file of ["LICENSE", "NOTICE", executable]) await rename(join(staging, file), join(dir, file));
    return binary;
  } catch (error) {
    if (!signal.aborted) await markFailed(binary, error);
    throw error;
  } finally {
    await rm(signal.aborted && !(await regularFile(binary)) ? dir : staging, { recursive: true, force: true });
  }
}
