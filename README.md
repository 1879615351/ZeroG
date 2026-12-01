<div align="center">

# ZeroG — Antigravity Desktop

**对标 OpenAI Codex Desktop 体验、专为 Google Antigravity CLI (`agy`) 打造的跨平台桌面多智能体指挥中心**  
*A cross-platform Codex-style desktop command center for Google Antigravity CLI (`agy`), built with Rust & Tauri v2.*

[![License: Apache 2.0](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](./LICENSE)
[![Tauri v2](https://img.shields.io/badge/Tauri-2.x-24C8DB?logo=tauri&logoColor=white)](https://v2.tauri.app/)
[![Rust](https://img.shields.io/badge/Rust-2021-orange?logo=rust)](https://www.rust-lang.org/)
[![React 19](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![Platform](https://img.shields.io/badge/Platform-Linux%20%7C%20Windows%20%7C%20macOS%20(x64)-success)](#下载与安装)
[![macOS (arm64)](https://img.shields.io/badge/macOS%20(arm64)-Apple%20Silicon-000000?logo=apple&logoColor=white)](#下载与安装)

</div>

---

## 简介 (Overview)

**ZeroG** 是一款使用 **Rust + Tauri v2 + React 19 + TypeScript + Tailwind CSS v4** 构建的高性能跨平台原生桌面客户端。它将终端中的 **Google Antigravity CLI (`agy`)** 升级为对标 **OpenAI Codex Desktop** 的现代化多项目并行研发工作台：支持多项目会话编排、受管 Git Worktree 零冲突隔离、实时流式思考与子智能体监控、代码 Diff 行级批注审查、文件引用一键右侧联动检视、多标签集成终端以及本地定时自动化收件箱（Triage Inbox）。

---

## 核心特性 (Key Features)

### 1. Codex 风格并行会话工作台
- **Project → Thread 树形管理**：支持多仓库导入、会话置顶、归档、独立多窗口弹出（Pop-out Window）及运行/等待授权/未读状态实时指示。
- **Codex 级 Composer 控制栏**：胶囊式悬浮选择器，支持按家族去重的**模型选择**、带四格渐进推理信号条的**思考强度选择（Low ~ Max）**、语义化**执行模式选择（Auto / Accept Edits / Plan）**、**OS 安全沙盒开关（`--sandbox`）**，以及运行中实时纠偏（`Steer`）与排队（`Queue`）切换。
- **全局全文检索与命令面板（`Cmd/Ctrl + K`）**：内置 SQLite WAL + **FTS5** 全文检索引擎，毫秒级检索历史对话与快捷操作。

### 2. 原生双驱动 `agy` 协议栈与账号管理
- **`AcpDriver`（主力双向交互驱动）**：基于官方 `agy acp --stdio`（JSON-RPC 2.0 over NDJSON）实现流式思考（Reasoning）、动态执行计划（Plan Checklist）、工具调用聚合与交互式高危权限审批门控（`session/request_permission`）。
- **`StreamJsonDriver`（远程与自动化驱动）**：基于 `agy -p ... --output-format stream-json` 支持 `--remote-agent` 与后台无人值守任务。
- **官方 Google 账号登录与切换**：完全基于 `agy` 官方 ACP `authenticate` / `logout` 与 `agy acp --login` 接口，支持 Google 个人账号（`oauth-personal`）与企业 Workspace（`oauth-business`）一键登录、登出与常用账号快捷切换，**零原始令牌读取与存储**。
- **实时模型配额监控（Quota）**：同步解析 `/usage` 与 `/credits`，在侧边栏与弹窗直观展示 5 小时窗口与周度剩余额度及重置倒计时。
- **子智能体（Subagents）可视化**：自动追踪 `invoke_subagent` / `swarm` 子会话状态并支持实时查看子智能体 `transcript.jsonl` 轨迹。

### 3. 代码审查、文件引用联动与 Git Worktree 隔离
- **对话内文件引用一键右侧检视**：点击 Agent 回复中的 `file://` 链接（支持 `#L10-L25` 行区间自动滚动高亮）、行内反引号代码路径（如 `` `src/app/App.tsx` ``、`` `mod.rs:120` ``）或工具卡片，直接在右侧面板查看**源码内容**、**当前未提交 Diff** 与 **单文件 Git 历史提交记录（`git log --follow`）**。
- **4 态 Diff 审查器 + 内联快编（Quick Edit）**：支持 `Unstaged`、`Staged`、`vs Base`、`Last Turn` 对比，Unified / Split 双视图切换，行级 Review 批注汇总发回 Agent，以及内嵌 **CodeMirror 6** 原地编辑保存并一键 Commit / Push / 创建 GitHub PR。
- **受管 Git Worktree 与双向无损 Handoff**：支持一键在隔离 Worktree 分支并行执行任务（自动同步 `.worktreeinclude` 环境文件），并支持 `Local ↔ Worktree` 三方补丁无损迁移。
- **独立仓库文件浏览器（`Cmd/Ctrl + E`）**：目录树浏览、Git 变更标记、Markdown 渲染预览与源码编辑。

### 4. 三层记忆中心、扩展生态与集成终端
- **三层记忆体系（Memory Center）**：统一管理全局长期记忆（`~/.gemini/config/GEMINI.md`）、项目仓库共享记忆（`AGENTS.md` / `GEMINI.md`）与不污染 Git 的本地项目私有记忆。
- **Skills, Rules & MCP 扩展中心**：可视化管理工作区/全局 `SKILL.md`、监控规则文件字节上限（24 KB/文件、20,000 Token 总预算）、开关 Plugins 与配置 MCP Server。
- **跨平台多标签终端（`portable-pty` + `xterm.js`）**：自动绑定当前线程/Worktree 工作目录，支持框选终端报错一键发送至输入框（**Ask Agent to Fix**）。
- **Automations & Triage 收件箱**：内置本地 Cron 定时调度器，后台隔离运行巡检任务并将结果与 Diff 统计投递至收件箱。

---

## 架构概览 (Architecture)

```mermaid
flowchart TB
    subgraph UI["React 19 + TypeScript + Zustand + Tailwind v4"]
        Sidebar["Sidebar\nProjects / Threads / Account / Quota"]
        Center["Center Workbench\nTimeline / Composer / File Explorer / Automations / Extensions"]
        RightPane["Right Inspector\nDiff Review / Referenced File & Git History / Subagents"]
        TermDrawer["Integrated Multi-Tab Terminal\nxterm.js"]
    end

    subgraph Core["Rust Core (Tauri v2)"]
        Supervisor["AgentSupervisor\nSteer & Queue / Permission Gate"]
        Drivers["AcpDriver (JSON-RPC 2.0) + StreamJsonDriver"]
        AuthMgr["Official ACP Auth & Quota Control Plane"]
        GitEngine["Git & Managed Worktree + Handoff Engine"]
        PtyMgr["PTY Manager (portable-pty)"]
        Store["SQLite (WAL + FTS5 Search)"]
    end

    UI <-->|"Typed Tauri IPC & Channels"| Core
    Drivers <-->|"Stdio"| AGY["Google Antigravity CLI (agy)"]
    GitEngine <-->|"git / gh"| Repo["Local Repo & ~/.zerog/worktrees"]
```

### 核心模块目录结构
```text
ZeroG/
├── src/                        # React 19 + TypeScript 前端工作台
│   ├── app/                    # 顶层布局、命令面板、Google 账号弹窗、协议与额度监控弹窗
│   ├── components/
│   │   ├── layout/             # 左侧项目树、线程状态、账号胶囊与实时配额条
│   │   ├── thread/             # 对话时间线、文件引用联动、Codex 风格悬浮选择器与 Composer
│   │   ├── review/             # 4 态 Diff 审查器、引用文件内容/变更历史面板、子智能体面板
│   │   ├── files/              # 独立仓库文件树浏览器与 Markdown/CodeMirror 视图
│   │   ├── terminal/           # 多标签 xterm.js 集成终端抽屉
│   │   ├── automations/        # Cron 定时任务配置与 Triage 收件箱
│   │   ├── extensions/         # Skills / Rules 预算计算 / Plugins / MCP 管理中心
│   │   └── settings/           # 三层全局与项目记忆中心、安全规则与 Worktree 清理
│   └── stores/                 # Zustand 全局响应式状态与流式事件归约
└── src-tauri/                  # Rust + Tauri v2 原生后端核心
    ├── src/
    │   ├── agent/              # AcpDriver、StreamJsonDriver、官方认证与模型/配额控制平面
    │   ├── git/                # Git Diff 解析、单文件提交历史、受管 Worktree 与 3-way Handoff
    │   ├── storage/            # SQLite (WAL 模式) + FTS5 全文检索存储层
    │   ├── pty/                # portable-pty 跨平台伪终端管理（UTF-8 边界保护）
    │   ├── scheduler/          # 本地后台 Cron 定时调度引擎
    │   └── config/             # ~/.gemini 配置同步、三层记忆读写与定制扫描
    └── tests/                  # 端到端 Worktree Handoff 与 Mock ACP Server 集成测试
```

---

## 环境前置要求 (Prerequisites)

运行 ZeroG 前，请确保本机已安装：
1. **Google Antigravity CLI (`agy`)**：已加入系统 `$PATH`（或在 ZeroG「设置 → 常规与安全权限」中指定 `agy` 可执行文件路径）。
2. **Git**（`>= 2.25`，用于 Diff 审查与 Git Worktree 隔离）。
3. *（可选）* **GitHub CLI (`gh`)**：用于一键创建 Pull Request。

---

## 下载与安装 (Installation)

前往本仓库 **[Releases](../../releases)** 页面下载对应平台的构建产物：

| 平台架构 | 产物文件 | 说明 |
| :--- | :--- | :--- |
| **Linux (`x64-linux`)** | `ZeroG-x64-linux.AppImage` | **推荐**：单文件自包含可执行程序（`chmod +x` 后直接运行，免安装） |
| **Linux (`x64-linux`)** | `ZeroG-x64-linux-standalone-bin.tar.gz` / `.deb` / `.rpm` | 静态链接 `libsqlite3` + `libgit2` + `libgcc` 的独立二进制包及发行版安装包 |
| **Windows (`x64-windows`)** | `ZeroG-x64-windows-portable.zip` / `-setup.exe` / `.msi` | 免安装便携版单文件 `.exe`、NSIS 安装程序与 MSI 安装包 |
| **macOS (`arm64-mac`)** | `ZeroG-arm64-mac.dmg` / `.app.tar.gz` | Apple Silicon（M1 / M2 / M3 / M4）原生磁盘映像与应用包 |
| **macOS (`x64-mac`)** | `ZeroG-x64-mac.dmg` / `.app.tar.gz` | Intel Mac 原生磁盘映像与应用包 |

> **关于 Linux 静态链接说明**：ZeroG 在编译期已将 SQLite（`rusqlite/bundled`）、`libgit2`/`zlib` 及 `libgcc`（`-static-libgcc`）静态编译进二进制文件，并在 `ubuntu-22.04`（glibc 2.35）基线构建；由于 Tauri 依赖的 WebKit2GTK / GTK3 图形栈不支持纯 `musl` 静态链接，Release 同时提供将用户态依赖打包合一的 **`AppImage` 单文件自包含可执行程序**。

---

## 本地开发与源码构建 (Development & Build)

### 1. 环境准备
- **Node.js** `>= 20`（推荐 `22 LTS`）
- **Rust** `stable` 工具链（`>= 1.80`）
- **Linux 额外系统依赖**（Ubuntu / Debian）：
  ```bash
  sudo apt-get update
  sudo apt-get install -y libwebkit2gtk-4.1-dev build-essential curl wget file \
    libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev patchelf libfuse2
  ```

### 2. 常用命令
```bash
# 1. 安装前端依赖
npm install

# 2. 启动桌面端热重载开发模式
npm run tauri dev

# 3. 运行前端类型检查与单元测试
npm run typecheck
npm test

# 4. 运行 Rust 后端单元测试与集成测试
cargo test --manifest-path src-tauri/Cargo.toml

# 5. 构建当前平台生产级安装包与可执行文件
npm run tauri build
```

---

## 常用快捷键 (Keyboard Shortcuts)

| 快捷键 | 功能说明 |
| :--- | :--- |
| `Cmd / Ctrl + K` | 打开全局命令面板与 FTS5 历史全文检索 |
| `Cmd / Ctrl + N` | 在当前项目新建会话线程 |
| `Cmd / Ctrl + B` | 折叠 / 展开左侧项目与会话栏 |
| `Cmd / Ctrl + E` | 切换仓库文件浏览器视图 |
| `Cmd / Ctrl + Shift + D` | 折叠 / 展开右侧代码审查与文件详情面板 |
| `Ctrl + `` ` | 打开 / 隐藏底部多标签集成终端 |
| `Cmd / Ctrl + ,` | 打开设置与三层记忆中心 |
| `Cmd / Ctrl + .` | 中断当前正在运行的 Agent 轮次 |
| `Cmd / Ctrl + Shift + [ / ]` | 快速切换上一个 / 下一个会话线程 |

---

## 自动构建与发布流水线 (GitHub Actions CI/CD)

仓库内置两条开箱即用的 GitHub Actions 工作流：
- **[`.github/workflows/ci.yml`](./.github/workflows/ci.yml)**：每次推送至 `main`/`master` 或提交 PR 时，自动执行 TypeScript 类型检查、Vite 生产打包、Vitest 测试及 Rust 单元与集成测试。
- **[`.github/workflows/release.yml`](./.github/workflows/release.yml)**：推送 `v*` 版本标签（或手动触发 `workflow_dispatch`）时，并行构建 **`x64-linux`**、**`x64-windows`**、**`x64-mac`**、**`arm64-mac`** 可执行文件与安装包，生成 `SHA256SUMS.txt` 校验文件并自动发布至 GitHub Releases：
  ```bash
  git tag v0.1.0
  git push origin v0.1.0
  ```

---

## 安全与隐私声明 (Security & Privacy)

- **零凭据窃取或中转**：所有 Google 登录、登出与认证探活均直接调用官方 `agy acp` 接口，ZeroG 绝不读取、解析、复制或上传 `~/.gemini` 下的任何原始 OAuth 令牌与密钥。
- **默认本地优先**：会话记录、批注与自动化配置均保存在本机应用数据目录的 SQLite 数据库中，无任何第三方遥测收集。
- **路径越界防护**：所有工作区文件读写与引用检视接口均经过规范化路径（`canonicalize`）边界校验，严防目录穿越访问。

---

## 开源协议 (License)

本项目采用 **[Apache License, Version 2.0](./LICENSE)** 开源。欢迎提交 Issue 与 Pull Request！
