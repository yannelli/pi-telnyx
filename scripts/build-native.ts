import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { arch, platform } from "node:process";

const { name, version, license } = JSON.parse(readFileSync("package.json", "utf8"));
const root = "dist/native";
const archive = `dist/${name}-${platform}-${arch}.tar.gz`;
const executable = platform === "win32" ? `${name}.exe` : name;
mkdirSync(root, { recursive: true });

// pi starts the child in the user's project. Never load that project's environment or Bun config.
execFileSync("bun", [
  "build", "native/index.ts", "--compile", "--no-compile-autoload-dotenv", "--no-compile-autoload-bunfig",
  "--outfile", join(root, executable),
], { stdio: "inherit" });

// pi-rust loads both lists if pi.extensions and pi.native are present.
const manifest = { name, version, license, pi: { native: [{ command: executable }] } };
writeFileSync(join(root, "package.json"), JSON.stringify(manifest, null, 2) + "\n");
copyFileSync("LICENSE", join(root, "LICENSE"));

const bun = execFileSync("bun", ["--version"], { encoding: "utf8" }).trim();
const notices = [
  `Bun ${bun}: https://github.com/oven-sh/bun/blob/bun-v${bun}/LICENSE.md`,
  "@earendil-works/pi-tui\nCopyright (c) 2026 Earendil Inc.\nMIT License (see LICENSE)",
  ...["typebox/license", "get-east-asian-width/license", "marked/LICENSE", "marked-cjk-friendly/LICENSE"].map(
    (path) => `${path}\n${readFileSync(join("node_modules", path), "utf8")}`,
  ),
];
writeFileSync(join(root, "NOTICE"), notices.join("\n\n") + "\n");

execFileSync("tar", ["-czf", archive, "-C", root, "package.json", executable, "LICENSE", "NOTICE"], {
  env: { ...process.env, COPYFILE_DISABLE: "1" },
  stdio: "inherit",
});
console.log(archive);
