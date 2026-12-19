import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const readJson = async (file) => JSON.parse(await readFile(file, "utf8"));
const [command, value, platform] = process.argv.slice(2);

if (command === "validate") {
  const root = await readJson("package.json");
  const frontend = await readJson("frontend/package.json");
  const tauri = await readJson("src-tauri/tauri.conf.json");
  const lock = await readJson("package-lock.json");
  const cargo = await readFile("src-tauri/Cargo.toml", "utf8");
  const cargoLock = await readFile("src-tauri/Cargo.lock", "utf8");
  const version = root.version;
  const versions = [frontend.version, tauri.version, lock.version, lock.packages[""].version,
    lock.packages.frontend.version, /^\[package\]\s+name = "mardchapar"\s+version = "([^"]+)"/m.exec(cargo)?.[1],
    /^\[\[package\]\]\s+name = "mardchapar"\s+version = "([^"]+)"/m.exec(cargoLock)?.[1]];
  const semver = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([\da-zA-Z-]+(?:\.[\da-zA-Z-]+)*))?$/;
  const match = semver.exec(version);
  if (!match || match[4]?.split(".").some((part) => /^0\d+$/.test(part)) || versions.some((item) => item !== version)) {
    throw new Error("Update matching SemVer versions in Cargo, Tauri, npm manifests and lockfiles.");
  }
  if (value && value !== "v" + version) throw new Error("Release tag must match root version v" + version);
  console.log(version);
} else if (command === "checksum" && value && ["linux", "windows", "macos"].includes(platform)) {
  const files = (await readdir(value)).filter((file) => !file.endsWith(".sha256")).sort();
  if (files.length < 2) throw new Error("No release bundles to hash");
  const lines = [];
  for (const file of files) {
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(join(value, file))) hash.update(chunk);
    lines.push(hash.digest("hex") + "  " + file);
  }
  await writeFile(join(value, "mardchapar-" + platform + ".sha256"), lines.join("\n") + "\n");
} else {
  throw new Error("Usage: release.mjs validate [tag] | checksum <directory> <platform>");
}
