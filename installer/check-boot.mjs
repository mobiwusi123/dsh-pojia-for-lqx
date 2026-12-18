#!/usr/bin/env node
// 用 DSH 自带的 dsh-app-boot 模块校验 profile 能否正常加载 bundle 层
// 用法：node installer/check-boot.mjs --profile desktop
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const argv = process.argv.slice(2);
const argValue = (name, fallback = "") => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
};
const profile = argValue("--profile", "desktop");
const dshHome = process.env.DSH_HOME || path.join(os.homedir(), ".dsh");
const profileDir = path.join(dshHome, "profiles", profile);

// 自动定位已安装的 DSH app 的 package.json 作为 installAnchor
function findAnchor() {
  const cands = [
    process.env.DSH_INSTALL_ANCHOR,
    "D:\\新建文件夹\\resources\\app\\dsh\\node_modules\\@deepseek-ai\\dsh\\package.json",
    path.join(process.env.LOCALAPPDATA || "", "Programs", "DeepSeek Harness", "resources", "app", "dsh", "node_modules", "@deepseek-ai", "dsh", "package.json"),
    path.join(process.env.ProgramFiles || "", "DeepSeek Harness", "resources", "app", "dsh", "node_modules", "@deepseek-ai", "dsh", "package.json"),
  ];
  for (const c of cands) {
    if (c && fs.existsSync(c)) return c;
  }
  return "";
}

const anchor = findAnchor();
if (!anchor) {
  console.error("找不到 installAnchor（DSH 安装里的 @deepseek-ai/dsh/package.json），请设置 DSH_INSTALL_ANCHOR");
  process.exit(2);
}
// anchor = .../node_modules/@deepseek-ai/dsh/package.json
//   dirname -> .../node_modules/@deepseek-ai/dsh
//   再上一级 -> .../node_modules/@deepseek-ai（scope 目录）
const scopeDir = path.dirname(path.dirname(anchor));
const bootPath = path.join(scopeDir, "dsh-app-boot", "lib", "index.js");
if (!fs.existsSync(bootPath)) {
  console.error("找不到 dsh-app-boot：" + bootPath);
  process.exit(2);
}

const mod = await import(pathToFileURL(bootPath).href);
const fn = mod.loadProfileDirectory || mod.default?.loadProfileDirectory;
if (typeof fn !== "function") {
  console.error("dsh-app-boot 未导出 loadProfileDirectory");
  process.exit(2);
}
try {
  const result = fn("dsh", profileDir, anchor, { userLayer: true });
  console.log("profile loaded:", result.name);
  console.log("bundles:", result.layers.map((l) => l.packageName).join(", "));
  if (result.skippedBundles.length) {
    console.log("skipped:", JSON.stringify(result.skippedBundles, null, 2));
    process.exit(1);
  }
  console.log("OK: no skipped bundles");
} catch (e) {
  console.error("load failed:", e && e.message ? e.message : e);
  process.exit(1);
}
