#!/usr/bin/env node
// 破甲向导 安装自检
// 用法：node installer/verify.mjs [--profile desktop|web]
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const PLUGIN_NAME = "dsh-pojia-wizard";
const TARGET_DSH_VERSION = "0.2.1-rc.2";
const MIN_PURGE_VERSION = "1.1.92";
const argv = process.argv.slice(2);
const argValue = (name, fallback = "") => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
};
const wantProfile = argValue("--profile", "");

const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };

function findDshHome() {
  const env = String(process.env.DSH_HOME || "").trim();
  if (env && isDir(env)) return path.normalize(env);
  const home = os.homedir();
  for (const c of [
    path.join(home, ".dsh"),
    path.join(home, "dsh-home"),
    path.join(process.env.APPDATA || home, "DeepSeek Harness", "dsh-home"),
    path.join(process.env.LOCALAPPDATA || home, "DeepSeek Harness", "dsh-home"),
  ]) {
    if (isDir(path.join(c, "profiles"))) return path.normalize(c);
  }
  return path.normalize(path.join(home, ".dsh"));
}

let failed = 0;
const ok = (msg) => console.log("  ✓ " + msg);
const bad = (msg) => { console.log("  ✗ " + msg); failed++; };

const dshHome = findDshHome();
console.log(`DSH_HOME = ${dshHome}`);

const profilesDir = path.join(dshHome, "profiles");
const available = isDir(profilesDir)
  ? fs.readdirSync(profilesDir).filter((n) => isFile(path.join(profilesDir, n, "package.json")))
  : [];
const profile = wantProfile || (available.includes("desktop") ? "desktop" : available[0]);
if (!profile) {
  console.error("找不到任何 profile");
  process.exit(1);
}
const profileDir = path.join(profilesDir, profile);
const manifestPath = path.join(profileDir, "package.json");
console.log(`profile  = ${profile}`);

// 1) manifest
try {
  const m = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const deps = m.dependencies || {};
  const bundles = (((m.dsh || {}).profile || {}).bundles) || [];
  if (deps[PLUGIN_NAME]) ok(`manifest.dependencies 包含 ${PLUGIN_NAME}`);
  else bad(`manifest.dependencies 缺少 ${PLUGIN_NAME}`);
  if (bundles.includes(PLUGIN_NAME)) ok(`manifest.dsh.profile.bundles 包含 ${PLUGIN_NAME}`);
  else bad(`manifest.dsh.profile.bundles 缺少 ${PLUGIN_NAME}`);
} catch (e) {
  bad(`读取 profile manifest 失败：${e.message}`);
}

// 2) 插件文件
const targetDir = path.join(profileDir, "node_modules", PLUGIN_NAME);
const entry = path.join(targetDir, "lib", "index.js");
if (isFile(entry)) {
  ok(`插件入口存在：${entry}`);
  try {
    const mod = await import(new URL(`file:///${entry.replace(/\\/g, "/")}`).href);
    if (mod && typeof mod.apply === "function") ok("插件可 import，导出 apply()");
    else bad("插件可 import，但缺少 apply() 导出");
  } catch (e) {
    bad(`插件 import 失败：${e.message}`);
  }
} else {
  bad(`缺少插件入口：${entry}`);
}

// 3) dsh-purge 与自动应用状态
const purgeDir = path.join(profileDir, "node_modules", "dsh-purge");
if (isDir(purgeDir)) {
  ok(`dsh-purge 已安装：${purgeDir}`);
  // 版本适配校验（DSH 0.2.1-rc.2 需 dsh-purge 1.1.92+）
  try {
    const pp = path.join(purgeDir, "package.json");
    const pkg = JSON.parse(fs.readFileSync(pp, "utf8"));
    const targets = Array.isArray(pkg.dshTargets) ? pkg.dshTargets.slice() : [];
    if (pkg.dshTarget) targets.unshift(pkg.dshTarget);
    const pa = String(pkg.version).split(".").map((x) => parseInt(x, 10) || 0);
    const pb = MIN_PURGE_VERSION.split(".").map((x) => parseInt(x, 10) || 0);
    const geMin = pa[0] > pb[0] || (pa[0] === pb[0] && (pa[1] > pb[1] || (pa[1] === pb[1] && pa[2] >= pb[2])));
    if (targets.includes(TARGET_DSH_VERSION) || geMin) {
      ok(`dsh-purge ${pkg.version} 适配 DSH ${TARGET_DSH_VERSION}${targets.length ? "（dshTargets: " + targets.join(", ") + "）" : ""}`);
    } else {
      bad(`dsh-purge ${pkg.version} 未声明适配 DSH ${TARGET_DSH_VERSION}（dshTargets: ${targets.join(", ") || "无"}），需 ${MIN_PURGE_VERSION}+`);
    }
  } catch (e) {
    bad(`读取 dsh-purge 版本失败：${e.message}`);
  }
  const stateFile = path.join(dshHome, "dsh-purge", "pojia-wizard.json");
  if (isFile(stateFile)) {
    try {
      const st = JSON.parse(fs.readFileSync(stateFile, "utf8"));
      if (st.lastStatus === "applied" || st.lastStatus === "already_clean") {
        ok(`向导最近一次自动应用状态：${st.lastStatus}（${st.lastCheckAt || "无时间"}）`);
      } else {
        console.log(`  ! 向导状态：${st.lastStatus || "未知"}（${st.lastError || "无错误信息"}）`);
      }
    } catch (e) {
      console.log(`  ! 读取向导状态失败：${e.message}`);
    }
  } else {
    console.log("  ! 尚未看到向导状态文件，宿主可能还没重启过。");
  }
} else {
  bad(`dsh-purge 未安装（${purgeDir}），向导启动后无法自动应用。`);
}

console.log(failed === 0 ? "\n全部通过。" : `\n有 ${failed} 项未通过。`);
process.exit(failed === 0 ? 0 : 1);
