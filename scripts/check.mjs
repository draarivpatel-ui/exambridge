import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { inflateSync } from "node:zlib";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(scriptDir, "..");
const errors = [];
const files = [];
let totalBytes = 0;

function walk(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === ".git" || entry.name === "_scratch") {
      continue;
    }
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      walk(fullPath);
    } else if (entry.isFile()) {
      files.push(fullPath);
    }
  }
}

function relative(file) {
  return path.relative(projectRoot, file).split(path.sep).join("/");
}

function resolveProjectAsset(assetPath) {
  const clean = assetPath.replace(/^\.\//, "").split("?")[0].split("#")[0];
  if (!clean || clean === "./" || clean === ".") {
    return projectRoot;
  }
  return path.join(projectRoot, clean);
}

walk(projectRoot);
files.sort();

const forbiddenSchemes = ["http" + "://", "https" + "://"].map(function bufferFor(text) {
  return Buffer.from(text, "ascii");
});
const forbiddenDashes = [
  Buffer.from([0xE2, 0x80, 0x93]),
  Buffer.from([0xE2, 0x80, 0x94])
];

// Documentation files may reference external URLs; runtime code must stay fully offline.
const docFiles = new Set(["README.md"]);

for (const file of files) {
  const buffer = readFileSync(file);
  totalBytes += buffer.length;
  const lower = Buffer.from(buffer.toString("latin1").toLowerCase(), "latin1");
  if (!docFiles.has(relative(file))) {
    for (const scheme of forbiddenSchemes) {
      if (lower.includes(scheme)) {
        errors.push(relative(file) + " contains an external scheme string");
      }
    }
  }
  for (const dash of forbiddenDashes) {
    if (buffer.includes(dash)) {
      errors.push(relative(file) + " contains a UTF-8 en or em dash byte sequence");
    }
  }
}

const jsFiles = files.filter(function pickJs(file) {
  return file.endsWith(".js") || file.endsWith(".mjs");
});
for (const file of jsFiles) {
  const result = spawnSync(process.execPath, ["--check", file], { encoding: "utf8" });
  if (result.status !== 0) {
    errors.push(relative(file) + " failed node --check: " + String(result.stderr || result.stdout).trim());
  }
}

const packagePath = path.join(projectRoot, "package.json");
if (!existsSync(packagePath)) {
  errors.push("package.json is missing");
} else {
  try {
    const packageJson = JSON.parse(readFileSync(packagePath, "utf8"));
    if (!packageJson.dependencies || Object.keys(packageJson.dependencies).length !== 0) {
      errors.push("package.json dependencies must be an empty object");
    }
    if (!packageJson.devDependencies || Object.keys(packageJson.devDependencies).length !== 0) {
      errors.push("package.json devDependencies must be an empty object");
    }
    if (!packageJson.scripts || packageJson.scripts.test !== "node --test tests/exambridge.test.mjs") {
      errors.push("package.json test script is incorrect");
    }
    if (!packageJson.scripts || packageJson.scripts.check !== "node scripts/check.mjs") {
      errors.push("package.json check script is incorrect");
    }
  } catch (error) {
    errors.push("package.json is invalid JSON: " + error.message);
  }
}

const pngSignature = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
const crcTable = new Uint32Array(256);
for (let index = 0; index < 256; index += 1) {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) {
    value = (value & 1) ? (0xEDB88320 ^ (value >>> 1)) : (value >>> 1);
  }
  crcTable[index] = value >>> 0;
}

function crc32(buffer) {
  let crc = 0xFFFFFFFF;
  for (const byte of buffer) {
    crc = crcTable[(crc ^ byte) & 0xFF] ^ (crc >>> 8);
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

function validatePng(icon, iconName, expectedSize) {
  const prefix = iconName + " PNG structure";
  if (icon.length < 100 || !icon.subarray(0, 8).equals(pngSignature)) {
    errors.push(iconName + " does not have a valid PNG signature and non-trivial size");
    return;
  }
  let offset = 8;
  let width = 0;
  let height = 0;
  let colorType = -1;
  let bitDepth = 0;
  let sawIhdr = false;
  let sawIend = false;
  const idatParts = [];
  while (!sawIend && offset + 12 <= icon.length) {
    const length = icon.readUInt32BE(offset);
    const type = icon.subarray(offset + 4, offset + 8).toString("ascii");
    const end = offset + 8 + length;
    if (end + 4 > icon.length) {
      errors.push(prefix + " has a truncated chunk");
      return;
    }
    const data = icon.subarray(offset + 8, end);
    const expectedCrc = icon.readUInt32BE(end);
    const actualCrc = crc32(Buffer.concat([Buffer.from(type, "ascii"), data]));
    if (actualCrc !== expectedCrc) {
      errors.push(prefix + " has a CRC mismatch in " + type);
    }
    if (!sawIhdr && type !== "IHDR") {
      errors.push(prefix + " does not start with IHDR");
    }
    if (type === "IHDR") {
      sawIhdr = true;
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === "IDAT") {
      idatParts.push(data);
    } else if (type === "IEND") {
      sawIend = true;
      if (end + 4 !== icon.length) {
        errors.push(prefix + " has trailing bytes after IEND");
      }
    }
    offset = end + 4;
  }
  if (!sawIend) {
    errors.push(prefix + " is missing IEND");
    return;
  }
  if (width !== expectedSize || height !== expectedSize) {
    errors.push(iconName + " dimensions do not match " + expectedSize + "x" + expectedSize);
  }
  if (bitDepth !== 8 || colorType !== 2) {
    errors.push(iconName + " is not an 8-bit RGB PNG");
  }
  try {
    const inflated = inflateSync(Buffer.concat(idatParts));
    const expectedLength = height * (1 + width * 3);
    if (inflated.length !== expectedLength) {
      errors.push(iconName + " inflates to " + inflated.length + " bytes instead of " + expectedLength);
    }
  } catch (error) {
    errors.push(iconName + " has invalid zlib image data: " + error.message);
  }
}

for (const iconSpec of [
  ["assets/icon-192.png", 192],
  ["assets/icon-512.png", 512]
]) {
  const iconName = iconSpec[0];
  const iconPath = path.join(projectRoot, iconName);
  if (!existsSync(iconPath)) {
    errors.push(iconName + " is missing");
    continue;
  }
  validatePng(readFileSync(iconPath), iconName, iconSpec[1]);
}

const manifestPath = path.join(projectRoot, "manifest.webmanifest");
if (!existsSync(manifestPath)) {
  errors.push("manifest.webmanifest is missing");
} else {
  try {
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    const manifestAssets = [manifest.start_url, manifest.scope].concat((manifest.icons || []).map(function pickIcon(icon) {
      return icon.src;
    }));
    for (const asset of manifestAssets) {
      if (typeof asset !== "string" || asset.length === 0) {
        errors.push("manifest contains a missing asset path");
        continue;
      }
      const resolved = resolveProjectAsset(asset);
      if (!existsSync(resolved) || (statSync(resolved).isFile() && statSync(resolved).size === 0)) {
        errors.push("manifest asset does not exist: " + asset);
      }
    }
  } catch (error) {
    errors.push("manifest.webmanifest is invalid JSON: " + error.message);
  }
}

const swPath = path.join(projectRoot, "sw.js");
if (!existsSync(swPath)) {
  errors.push("sw.js is missing");
} else {
  const swText = readFileSync(swPath, "utf8");
  const match = /CACHE_ASSETS\s*=\s*\[([\s\S]*?)\]/.exec(swText);
  if (!match) {
    errors.push("sw.js does not declare CACHE_ASSETS");
  } else {
    const assets = Array.from(match[1].matchAll(/["']([^"']+)["']/g), function pick(matchItem) {
      return matchItem[1];
    });
    if (!assets.length) {
      errors.push("sw.js CACHE_ASSETS is empty");
    }
    for (const asset of assets) {
      const resolved = resolveProjectAsset(asset);
      if (!existsSync(resolved) || (statSync(resolved).isFile() && statSync(resolved).size === 0)) {
        errors.push("service worker asset does not exist: " + asset);
      }
    }
  }
}

const required = [
  "index.html",
  "styles.css",
  "src/app.js",
  "src/exambridge_engine.js",
  "src/presets.js",
  "tests/exambridge.test.mjs",
  "README.md"
];
for (const file of required) {
  if (!existsSync(path.join(projectRoot, file))) {
    errors.push("required file is missing: " + file);
  }
}

if (errors.length) {
  console.error("CHECK_FAILED");
  for (const error of errors) {
    console.error("- " + error);
  }
  console.error("CHECK_SUMMARY files=" + files.length + " jsChecked=" + jsFiles.length + " bytes=" + totalBytes + " status=FAIL errors=" + errors.length);
  process.exit(1);
}

console.log("CHECK_PASSED");
console.log("Verified syntax, dependency-free package, offline asset paths, inflated PNG structure, and text hygiene.");
console.log("CHECK_SUMMARY files=" + files.length + " jsChecked=" + jsFiles.length + " bytes=" + totalBytes + " status=PASS errors=0");
