#!/usr/bin/env node
// 破甲向导 一键安装器
// 用法：
//   node installer/install.mjs                # 自动探测 profile（优先 desktop）
//   node installer/install.mjs --profile web  # 指定 profile
//   node installer/install.mjs --uninstall    # 卸载向导插件（不动 dsh-purge）
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** 递归拷贝目录（不依赖 fs.cpSync，避免部分 Node 运行时崩溃） */
function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const name of fs.readdirSync(src)) {
    const s = path.join(src, name);
    const d = path.join(dst, name);
    if (fs.statSync(s).isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");
const PLUGIN_NAME = "dsh-pojia-wizard";
const PLUGIN_SRC = path.join(REPO_ROOT, "plugin", PLUGIN_NAME);
const TARGET_DSH_VERSION = "0.2.1-rc.2";
const MIN_PURGE_VERSION = "1.1.92";

const argv = process.argv.slice(2);
const argValue = (name, fallback = "") => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
};
const hasFlag = (name) => argv.includes(name);

const uninstall = hasFlag("--uninstall");
const wantProfile = argValue("--profile", "");

function log(msg) { console.log("[pojia] " + msg); }
function warn(msg) { console.warn("[pojia][warn] " + msg); }

function isDir(p) { try { return fs.statSync(p).isDirectory(); } catch { return false; } }
function isFile(p) { try { return fs.statSync(p).isFile(); } catch { return false; } }

/** 定位实际使用的 DSH_HOME，顺序与 dsh-purge 的 findDshHome 基本一致。 */
function findDshHome() {
  const env = String(process.env.DSH_HOME || "").trim();
  if (env && isDir(env)) return path.normalize(env);
  const home = os.homedir();
  const candidates = [];
  // 1) 桌面安装目录旁（D:\...\DeepSeek Harness\.dsh 或 dsh-home）
  for (const exe of [
    process.env.DSH_EXE,
    path.join(process.env.LOCALAPPDATA || home, "Programs", "DeepSeek Harness", "DeepSeek Harness.exe"),
    path.join(process.env.ProgramFiles || "C:\\Program Files", "DeepSeek Harness", "DeepSeek Harness.exe"),
  ]) {
    if (exe && isFile(exe)) {
      const dir = path.dirname(exe);
      candidates.push(path.join(dir, ".dsh"), path.join(dir, "dsh-home"));
    }
  }
  // 2) 常见 home 位置
  candidates.push(
    path.join(home, ".dsh"),
    path.join(home, "dsh-home"),
    path.join(process.env.APPDATA || home, "DeepSeek Harness", "dsh-home"),
    path.join(process.env.LOCALAPPDATA || home, "DeepSeek Harness", "dsh-home"),
  );
  for (const c of candidates) {
    if (isDir(path.join(c, "profiles"))) return path.normalize(c);
  }
  // 兜底返回 ~/.dsh，让调用方报错
  return path.normalize(path.join(home, ".dsh"));
}

function readJson(fp) {
  return JSON.parse(fs.readFileSync(fp, "utf8"));
}
function writeJson(fp, obj) {
  fs.writeFileSync(fp, JSON.stringify(obj, null, 2) + "\n", "utf8");
}

/** "1.1.92" → [1,1,92]；返回 1 表示 a>b，-1 表示 a<b，0 相等 */
function cmpVersion(a, b) {
  const pa = String(a).split(".").map((x) => parseInt(x, 10) || 0);
  const pb = String(b).split(".").map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

/**
 * 检查已装 dsh-purge 是否适配目标 DSH 版本。
 * 优先看 package.json 的 dshTargets / dshTarget 是否显式声明目标版本；
 * 老包只有 dshTarget=0.2.0-rc.2，用最低版本 1.1.92 兜底。
 */
function checkPurgeCompat(purgeDir, target = TARGET_DSH_VERSION) {
  const pkgPath = path.join(purgeDir, "package.json");
  if (!isFile(pkgPath)) return { ok: false, reason: "缺少 package.json" };
  let pkg;
  try { pkg = readJson(pkgPath); }
  catch (e) { return { ok: false, reason: "package.json 解析失败: " + e.message }; }
  const targets = Array.isArray(pkg.dshTargets) ? pkg.dshTargets.slice() : [];
  if (pkg.dshTarget) targets.unshift(pkg.dshTarget);
  if (targets.includes(target)) return { ok: true, version: pkg.version, targets, by: "dshTargets" };
  if (cmpVersion(pkg.version, MIN_PURGE_VERSION) >= 0) {
    return { ok: true, version: pkg.version, targets, by: `version>=${MIN_PURGE_VERSION}` };
  }
  return {
    ok: false,
    version: pkg.version,
    targets,
    reason: `dshTargets 不含 ${target} 且版本 ${pkg.version} < ${MIN_PURGE_VERSION}`,
  };
}

function pickProfile(dshHome) {
  const profilesDir = path.join(dshHome, "profiles");
  const available = [];
  if (isDir(profilesDir)) {
    for (const n of fs.readdirSync(profilesDir)) {
      const manifest = path.join(profilesDir, n, "package.json");
      if (isFile(manifest)) available.push(n);
    }
  }
  if (wantProfile) {
    if (!available.includes(wantProfile)) {
      throw new Error(`profile "${wantProfile}" 不存在于 ${profilesDir}（可用：${available.join(", ") || "无"}）`);
    }
    return wantProfile;
  }
  if (available.includes("desktop")) return "desktop";
  if (available.includes("web")) return "web";
  if (available.length > 0) return available[0];
  throw new Error(`没有找到可用 profile：${profilesDir}`);
}

function main() {
  if (!isFile(path.join(PLUGIN_SRC, "package.json"))) {
    throw new Error(`找不到插件源目录：${PLUGIN_SRC}`);
  }
  const dshHome = findDshHome();
  if (!isDir(path.join(dshHome, "profiles"))) {
    throw new Error(`未定位到 DSH_HOME（缺少 ${path.join(dshHome, "profiles")}）。请先设置 DSH_HOME 环境变量。`);
  }
  const profile = pickProfile(dshHome);
  const profileDir = path.join(dshHome, "profiles", profile);
  const manifestPath = path.join(profileDir, "package.json");
  const manifest = readJson(manifestPath);
  const bundles = (((manifest.dsh || {}).profile || {}).bundles) || [];

  log(`DSH_HOME = ${dshHome}`);
  log(`profile  = ${profile} (${profileDir})`);

  const targetDir = path.join(profileDir, "node_modules", PLUGIN_NAME);

  if (uninstall) {
    if (manifest.dependencies) delete manifest.dependencies[PLUGIN_NAME];
    const nextBundles = bundles.filter((b) => b !== PLUGIN_NAME);
    manifest.dsh = manifest.dsh || {};
    manifest.dsh.profile = manifest.dsh.profile || {};
    manifest.dsh.profile.bundles = nextBundles;
    const backup = `${manifestPath}.bak-pojia-${Date.now()}`;
    fs.copyFileSync(manifestPath, backup);
    writeJson(manifestPath, manifest);
    if (isDir(targetDir)) fs.rmSync(targetDir, { recursive: true, force: true });
    log(`已从 ${profile} profile 移除 ${PLUGIN_NAME}（备份：${backup}）`);
    log("重启宿主后生效。dsh-purge 本身未动。");
    return;
  }

  // 1) 拷贝插件到 node_modules（直接复制，离线可用，不依赖 pnpm 网络）
  fs.mkdirSync(path.dirname(targetDir), { recursive: true });
  if (isDir(targetDir)) fs.rmSync(targetDir, { recursive: true, force: true });
  copyDir(PLUGIN_SRC, targetDir);
  log(`已复制插件到 ${targetDir}`);

  // 2) 更新 profile manifest
  const backup = `${manifestPath}.bak-pojia-${Date.now()}`;
  fs.copyFileSync(manifestPath, backup);
  manifest.dependencies = manifest.dependencies || {};
  manifest.dependencies[PLUGIN_NAME] = `file:${PLUGIN_SRC.replace(/\\/g, "/")}`;
  manifest.dsh = manifest.dsh || {};
  manifest.dsh.profile = manifest.dsh.profile || {};
  const nextBundles = Array.isArray(bundles) ? bundles.slice() : [];
  if (!nextBundles.includes(PLUGIN_NAME)) nextBundles.push(PLUGIN_NAME);
  manifest.dsh.profile.bundles = nextBundles;
  writeJson(manifestPath, manifest);
  log(`已更新 ${manifestPath}（备份：${backup}）`);

  // 3) 检查 dsh-purge 是否存在，不存在则提示
  const purgeDir = path.join(profileDir, "node_modules", "dsh-purge");
  if (!isDir(purgeDir)) {
    warn(`未在 profile 里找到 dsh-purge。请安装 ${MIN_PURGE_VERSION}+（适配 DSH ${TARGET_DSH_VERSION}），例如：`);
    warn(`  dsh plugin --profile ${profile} add dsh-purge`);
    warn("安装 dsh-purge 后重启宿主，向导会自动应用。");
  } else {
    const compat = checkPurgeCompat(purgeDir);
    if (compat.ok) {
      log(`已检测到 dsh-purge ${compat.version}（适配 DSH ${TARGET_DSH_VERSION}，${compat.by}），向导启动后会自动调用 --apply。`);
    } else {
      warn(`已装 dsh-purge ${compat.version || "?"} 不适配 DSH ${TARGET_DSH_VERSION}：${compat.reason}`);
      warn(`请升级到 dsh-purge ${MIN_PURGE_VERSION}+（dshTargets 含 ${TARGET_DSH_VERSION}）后重启宿主，否则破甲补丁不会命中当前内核。`);
    }
  }

  // 4) 检查旧的 cwd-var 条目（若指向不存在的插件，提示可移除）
  const profilePatch = path.join(profileDir, "cordis.patch.yml");
  if (isFile(profilePatch)) {
    const text = fs.readFileSync(profilePatch, "utf8");
    if (/dsh-cwd-var/.test(text)) {
      warn(`profile 的 cordis.patch.yml 里仍有 dsh-cwd-var 引用；向导已自带 {{cwd}} 变量注册，可保留（无害）或手动移除该 insert 段。`);
    }
  }

  log("安装完成。请完全退出 DeepSeek Harness 后重新打开；启动约 3 秒后向导会自动应用补丁，再重启一次即可生效。");
}

try {
  main();
} catch (e) {
  console.error("[pojia][error] " + String(e && e.message ? e.message : e));
  process.exit(1);
}
