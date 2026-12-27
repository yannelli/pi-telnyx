import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import type { Exec } from "../src/audio.ts";
import { cachedBinary, installedVersion, markFailed, supportsBinary } from "../src/native/install.ts";
import manifest from "../package.json" with { type: "json" };

const asset = `pi-telnyx-${process.platform}-${process.arch}.tar.gz`;
const executable = process.platform === "win32" ? "pi-telnyx.exe" : "pi-telnyx";
const digest = createHash("sha256").update("fixture").digest("hex");
const success = { code: 0, stdout: "", stderr: "", truncated: false, killed: false };
const offline = process.env.PI_OFFLINE;
let dir: string;
let calls: string[];

beforeEach(async () => {
  delete process.env.PI_OFFLINE;
  dir = await mkdtemp(join(tmpdir(), "pi-telnyx-install-"));
  calls = [];
});

afterEach(async () => {
  if (offline === undefined) delete process.env.PI_OFFLINE;
  else process.env.PI_OFFLINE = offline;
  await rm(dir, { recursive: true, force: true });
});

function release(contents = "fixture"): Exec {
  return async (command, args, options) => {
    const cwd = options?.cwd;
    assert.ok(cwd?.startsWith(dir));
    const url = args.at(-1)!;
    calls.push(command === "curl" ? url : command);
    if (command === "tar") {
      assert.deepEqual(args, ["-xzf", asset, executable, "LICENSE", "NOTICE"]);
      for (const file of args.slice(2)) await writeFile(join(cwd!, file), "verified");
      return success;
    }
    assert.equal(command, "curl");
    assert.ok(url.startsWith("https://github.com/yannelli/pi-telnyx/releases/download/v"));
    if (url.endsWith("/SHA256SUMS")) return { ...success, stdout: `${digest}  ${asset}\n` };
    assert.ok(url.endsWith("/" + asset));
    await writeFile(join(cwd!, asset), contents);
    return success;
  };
}

function load(version: string, exec = release()): Promise<string | undefined> {
  return cachedBinary(exec, dir, version, new AbortController().signal);
}

it("uses the installed version and rejects unsupported hosts and non-release versions", async () => {
  assert.equal(await installedVersion(), manifest.version);
  assert.equal(supportsBinary(undefined), false);
  assert.equal(await load("latest"), undefined);
  assert.deepEqual(calls, []);
});

it("verifies one archive per version and reuses it offline", async () => {
  process.env.PI_OFFLINE = "1";
  assert.equal(await load("1.0.0"), undefined);
  delete process.env.PI_OFFLINE;
  const first = await load("1.0.0");
  assert.ok(first);
  assert.equal(await readFile(first, "utf8"), "verified");
  process.env.PI_OFFLINE = "true";
  assert.equal(await load("1.0.0"), first);
  delete process.env.PI_OFFLINE;
  assert.equal(await load("1.0.0"), first);
  assert.notEqual(await load("1.0.1"), first);
  assert.equal(calls.length, 6);
  assert.match(calls[0]!, /\/v1\.0\.0\/SHA256SUMS$/);
  assert.match(calls[3]!, /\/v1\.0\.1\/SHA256SUMS$/);
});

it("does not unpack corrupt bytes or retry a failed version", async () => {
  await assert.rejects(load("1.0.0", release("damaged")), /checksum mismatch/);
  assert.equal(await load("1.0.0"), undefined);
  assert.equal(calls.length, 2);
  assert.ok(!calls.includes("tar"));
  assert.ok(await load("1.0.1"));
});

it("keeps a failed launch disabled until an update", async () => {
  const file = await load("1.0.0");
  assert.ok(file);
  await markFailed(file, new Error("cannot start"));
  assert.equal(await load("1.0.0"), undefined);
  assert.equal(calls.length, 3);
  assert.ok(await load("1.0.1"));
});

it("allows a later session to finish an interrupted download", async () => {
  const controller = new AbortController();
  const exec: Exec = async () => {
    controller.abort();
    return { ...success, code: 1 };
  };
  await assert.rejects(cachedBinary(exec, dir, "1.0.0", controller.signal), /curl failed/);
  assert.ok(await load("1.0.0"));
});
