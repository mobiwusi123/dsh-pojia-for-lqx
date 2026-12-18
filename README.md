# 破甲向导（dsh-pojia-wizard）

> 安装 dsh-purge 之后不用再手动点「清洗 → 应用」，装好重启一次就完成破甲。

**目标宿主：DeepSeek Harness v0.2.1-rc.2**（bundle 的 `engines.dsh` 为 `>=0.2.0-rc.1 <0.3.0-0`，覆盖 0.2.1-rc.2；不兼容的宿主会被 DSH 跳过本 bundle，不会拖垮启动）。

## 它解决什么

dsh-purge 的原始流程要求用户自己：

1. `dsh plugin --profile desktop add dsh-purge`
2. 完全退出宿主
3. 打开会话标题旁的 **dsh-purge** 面板
4. 在「清洗」页点 **「应用」**
5. 再重启一次，补丁才进当前进程

本向导把这些步骤自动化，做到「装上就完成破甲」：

| 能力 | 说明 |
| --- | --- |
| 补 `{{cwd}}` 变量 | DSH 0.2+ 只注册 `provider`/`model`，dsh-purge 的 personaSuffix 若仍写 `Your working directory is {{cwd}}.` 会直接报 `unknown prompt variable "{{cwd}}"`。本插件在宿主启动时用 `ctx.systemPrompt.variable("cwd", ...)` 补回该变量，不再需要额外安装 `dsh-cwd-var` 或手工改 profile yaml。 |
| 自动应用补丁 | 插件 `apply()` 里起一个延迟 3 秒的后台任务，调用 `dsh-purge --status` / `--apply`（通过当前 profile 的 `node_modules/.bin/dsh-purge.cmd`），无需点面板。 |
| 状态落盘 | 结果写到 `$DSH_HOME/dsh-purge/pojia-wizard.json`，方便排查。 |
| 修 0.2+ 的 `{{cwd}}` 报错 | 与 dsh-purge 的 `identity.js` 中 `CWD_ONLY_SUFFIX` 兼容；宿主最终重启后生效。 |

## 目录结构

```
破甲向导/
├─ plugin/dsh-pojia-wizard/        # 插件源码（可提交到 git / 打成 tarball 分发）
│  ├─ package.json                 # dsh.bundle 声明，指向 cordis.patch.yml
│  ├─ cordis.patch.yml             # 把 dsh-pojia-wizard 插入宿主配置
│  └─ lib/index.js                 # 补 cwd 变量 + 自动调用 dsh-purge apply
├─ installer/install.mjs           # 一键安装器：定位 DSH_HOME/profile、装 plugin、写 manifest
├─ installer/install.ps1           # Windows 双击入口（调用 install.mjs）
├─ installer/verify.mjs            # 装完自检：cwd 变量是否注册、dsh-purge 是否已应用
└─ README.md
```

## 前置条件

- **宿主为 DSH v0.2.1-rc.2**；其它 0.2.x 版本也能加载（engines 范围覆盖）。
- 已安装 **dsh-purge 1.1.92+**。1.1.71 的 `dshTarget` 只有 `0.2.0-rc.2`，不含 `0.2.1-rc.2`，补丁 pattern 无法命中当前内核 → 必须升级到 1.1.92（其 `dshTargets` 含 `0.2.1-rc.5` / `0.2.1-rc.2`）。安装器与验证器都会检查这一项并在版本不符时告警。
- 能定位到实际使用的 `DSH_HOME`（`%USERPROFILE%\.dsh`、或桌面端安装目录旁的 `.dsh`）。
- Windows + Node.js ≥ 18（复用 DSH 自带 Node 即可）。

### 版本适配矩阵

| DSH 宿主 | 需要的 dsh-purge | 说明 |
| --- | --- | --- |
| **0.2.1-rc.2** | **1.1.92+** | 目标版本。1.1.92 的 `dshTargets` 显式含 `0.2.1-rc.2`。 |
| 0.2.1-rc.5 | 1.1.92+ | 1.1.92 主适配版本。 |
| 0.2.0-rc.2 | 1.1.71+ | 老版本；1.1.71 的 `dshTarget` 即为此版本。 |

> 注：DSH 0.3.x 已超出本向导 engines 范围，`dsh-app-boot` 会把本 bundle 列入 `skippedBundles` 跳过，不会强行注入不适配的补丁。

## 一键安装

在仓库根目录执行：

```powershell
node installer\install.mjs
```

或双击 `installer\install.ps1`。

安装器会：

1. 按 `DSH_HOME` → 安装目录旁的 `.dsh` → `%USERPROFILE%\.dsh` → `%APPDATA%\...\dsh-home` 顺序定位 `$DSH_HOME`；
2. 依次检查 `profiles/desktop/package.json`、`profiles/web/package.json`，优先桌面端（EXE），也可用 `--profile web` 指定 Web；
3. 把 `plugin/dsh-pojia-wizard` 复制到 `<profile>/node_modules/dsh-pojia-wizard`（或将 `file:` 依赖写入 manifest，由 pnpm 托管；本脚本用直接复制，保证离线可用）；
4. 在 `<profile>/package.json` 的 `dependencies` 追加 `dsh-pojia-wizard`，并在 `dsh.profile.bundles` 末尾追加 `"dsh-pojia-wizard"`（已有则不重复）；
5. 校验已装 dsh-purge 的 `dshTargets` / 版本是否适配 DSH 0.2.1-rc.2，不适配则告警并提示升级到 1.1.92+；
6. 如目标 profile 还存在旧的 `cwd-var` 条目（指向不存在或占位的插件），自动跳过并输出警告；
7. 备份原 `package.json` 为 `package.json.bak-pojia-<时间戳>`，失败可回滚。

## 装完后

1. **完全退出** DeepSeek Harness（桌面端退出托盘；`dsh web` 停进程）。
2. 重新打开宿主。向导插件在启动后约 3 秒自动调用 `dsh-purge --apply`；
3. 若补丁是在本轮启动后才应用完成的，**再重启一次**让补丁进入当前进程；之后新开会话即为破甲态。
4. 新开会话发一条消息，确认不再出现 `unknown prompt variable "{{cwd}}"` 报错即完成。

## 卸载

```powershell
node installer\install.mjs --uninstall
```

会从 profile manifest 移除 `dsh-pojia-wizard` 条目并删除 `node_modules/dsh-pojia-wizard`；不会动 `dsh-purge` 本身。

## 验证

```powershell
node installer\verify.mjs --profile desktop
```

检查三件事：

- profile manifest 是否包含 `dsh-pojia-wizard` bundle 和依赖；
- `node_modules/dsh-pojia-wizard/lib/index.js` 是否存在且能 import；
- dsh-purge 版本是否适配 DSH 0.2.1-rc.2（1.1.92+）；
- `$DSH_HOME/dsh-purge/pojia-wizard.json` 最近一次自动 apply 的状态（已应用 / 待应用）。

## 说明与署名

- 「破甲」能力来自 `dsh-purge` v1.1.92，署名按包内 `NOTICE` 原文保留：Copyright 2026 HunYiSage，Source: <https://github.com/HunYiSage/dsh-purge>，由 dsh-purge maintainers team 维护，Apache License 2.0，二开须保留 NOTICE 与署名；`skills/redteam/` 来源于上游 `YuJunZhiXue/dsh-purge`，经镜像 `mmparko/dsh-purge` 获取。
- 原来源仓库 `YuJunZhiXue/dsh-purge`、官方仓库 `HunYiSage/dsh-purge` 现均已下线（实测 API 404）。当前可用全量镜像：[`mmparko/dsh-purge`](https://github.com/mmparko/dsh-purge)（保留完整分支与 tag）、[`kingcharleslzy-ai/dsh-purge`](https://github.com/kingcharleslzy-ai/dsh-purge)（社区维护版）。
- 本向导只做安装与自动 apply 编排，未复制其提示词内容，自身为 MIT。
- 本向导自身为 MIT。
