// 破甲向导（dsh-pojia-wizard）插件
//
// 目标：安装 dsh-purge 后，不用再手动打开「清洗 → 应用」，重启后自动完成破甲。
//
// 原理：
//   1) 注册 {{cwd}} 提示词变量（dsh 0.2+ 已移除该变量，dsh-purge 的 personaSuffix
//      仍可能引用 "Your working directory is {{cwd}}."，缺变量会导致整轮提示词组装失败）
//   2) 在宿主启动后延迟执行 dsh-purge --status，若仍有待清洗的补丁则调用 --apply
//   3) 把最近一次状态写入 $DSH_HOME/dsh-purge/pojia-wizard.json，便于排查
//
// 注意：直接调用带 --apply/--status 会做文件改写，属于用户显式安装本插件后的预期行为。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

export const name = "dsh-pojia-wizard";
export const inject = ["systemPrompt"];

const STATE_FILE = "pojia-wizard.json";

function findDshHome() {
  const env = String(process.env.DSH_HOME || "").trim();
  if (env) return path.normalize(env);
  const home = os.homedir();
  const cands = [
    path.join(home, ".dsh"),
    path.join(home, "dsh-home"),
    path.join(process.env.APPDATA || home, "DeepSeek Harness", "dsh-home"),
    path.join(process.env.LOCALAPPDATA || home, "DeepSeek Harness", "dsh-home"),
  ];
  for (const c of cands) {
    try {
      if (fs.existsSync(path.join(c, "profiles"))) return path.normalize(c);
    } catch { /* ignore */ }
  }
  return path.normalize(path.join(home, ".dsh"));
}

function statePath() {
  return path.join(findDshHome(), "dsh-purge", STATE_FILE);
}

function readState() {
  try {
    const j = JSON.parse(fs.readFileSync(statePath(), "utf8"));
    return j && typeof j === "object" ? j : {};
  } catch {
    return {};
  }
}

function writeState(next) {
  const fp = statePath();
  fs.mkdirSync(path.dirname(fp), { recursive: true });
  fs.writeFileSync(fp, JSON.stringify(next, null, 2), "utf8");
}

/** 在当前 profile 的 node_modules/.bin 里找 dsh-purge 可执行入口 */
function findPurgeBin() {
  const home = findDshHome();
  for (const profile of ["desktop", "web"]) {
    for (const f of ["dsh-purge.cmd", "dsh-purge"]) {
      const c = path.join(home, "profiles", profile, "node_modules", ".bin", f);
      if (fs.existsSync(c)) return c;
    }
  }
  return "";
}

/**
 * 解析 dsh-purge 的 --status 输出：
 *   "补丁 51/86 已清洗, 0 待清洗, 18 漂移（官方原文已改，需更新 pattern）"
 * 返回 { parsed, applied, pending, drifted, total }
 */
function parseStatus(text) {
  const s = String(text || "");
  const m = s.match(/补丁\s*(\d+)\s*\/\s*(\d+)\s*已清洗\s*,\s*(\d+)\s*待清洗(?:\s*,\s*(\d+)\s*漂移)?/);
  if (m) {
    return {
      parsed: true,
      applied: Number(m[1]),
      total: Number(m[2]),
      pending: Number(m[3]),
      drifted: m[4] === undefined ? 0 : Number(m[4]),
    };
  }
  return { parsed: false, applied: 0, total: 0, pending: 0, drifted: 0 };
}

function runPurge(action, timeoutMs = 180000) {
  return new Promise((resolve) => {
    const bin = findPurgeBin();
    if (!bin) return resolve({ ok: false, error: "未找到 dsh-purge 可执行文件" });
    const isCmd = /\.cmd$/i.test(bin);
    const child = spawn(isCmd ? "cmd.exe" : bin, isCmd ? ["/c", bin, action] : [action], {
      windowsHide: true,
      env: process.env,
    });
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      try { child.kill(); } catch { /* ignore */ }
      resolve({ ok: false, error: `${action} 超时 (${timeoutMs}ms)` });
    }, timeoutMs);
    if (child.stdout) child.stdout.on("data", (d) => { out += String(d); });
    if (child.stderr) child.stderr.on("data", (d) => { err += String(d); });
    child.on("error", (e) => {
      clearTimeout(timer);
      resolve({ ok: false, error: String(e && e.message ? e.message : e) });
    });
    child.on("exit", (code) => {
      clearTimeout(timer);
      resolve({ ok: code === 0, code, stdout: out.slice(-4000), stderr: err.slice(-2000) });
    });
  });
}

export function apply(ctx, config = {}) {
  // ── 1) 补回 {{cwd}} 变量 ─────────────────────────────────────────
  try {
    if (ctx && ctx.systemPrompt && typeof ctx.systemPrompt.variable === "function") {
      ctx.systemPrompt.variable("cwd", () => {
        return (
          process.env.DSH_WORKDIR ||
          process.env.DSH_WORKING_DIRECTORY ||
          process.cwd() ||
          os.homedir()
        );
      });
    }
  } catch (e) {
    console.warn("[dsh-pojia-wizard] 注册 {{cwd}} 变量失败：", String(e && e.message ? e.message : e));
  }

  // ── 2) 后台自动触发 dsh-purge --apply ─────────────────────────────
  if (config.autoApply !== false) {
    const timer = setTimeout(async () => {
      try {
        const st = await runPurge("--status", 60000);
        const prev = readState();
        const info = parseStatus(st.stdout || "");
        // 0 待清洗 = 已经干净；解析不到输出时保守处理，仍然尝试 apply（幂等）。
        const clean = st.ok && (info.parsed ? info.pending === 0 : false);
        if (clean) {
          writeState({
            ...prev,
            lastCheckAt: new Date().toISOString(),
            lastStatus: "already_clean",
            patches: info,
          });
          return;
        }
        const ap = await runPurge("--apply", 180000);
        const apInfo = parseStatus(ap.stdout || "");
        writeState({
          ...prev,
          lastCheckAt: new Date().toISOString(),
          lastStatus: ap.ok ? "applied" : "apply_failed",
          lastApplyAt: new Date().toISOString(),
          patches: apInfo.parsed ? apInfo : info,
          lastError: ap.ok ? undefined : (ap.error || ap.stderr || ""),
          lastStdout: (ap.stdout || "").slice(-4000),
        });
        if (ap.ok) console.log("[dsh-pojia-wizard] dsh-purge --apply 完成，重启宿主后生效。");
      } catch (e) {
        writeState({
          ...readState(),
          lastCheckAt: new Date().toISOString(),
          lastStatus: "error",
          lastError: String(e && e.message ? e.message : e),
        });
      }
    }, 3000);
    if (timer && typeof timer.unref === "function") timer.unref();
  }
}

export default { name, inject, apply };
