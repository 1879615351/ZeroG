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

**ZeroG** 是一款使用 **Rust + Tauri v2 + React 19 + TypeScript + Tailwind CSS v4** 构建的高性能跨平台原生桌面客户端。它将终端中的 **Google Antigravity CLI (`agy`)** 升级为对标 **OpenAI Codex Desktop** 的现代化多项目并行研发工作台：默认采用高对比清爽**浅色主题**（支持深/浅色一键切换），左右侧边栏支持**自由拖拽调宽与一键收起**，内置**启动自动检测/一键安装升级 `agy` CLI**、**SSH 远程主机记忆与远端一键部署 `agy`**、**会话无损实时插话与旁白快问**、**子智能体自动并行派发**、**Agent 自动提炼全局长期记忆**、**代码 Diff 行级批注审查**以及**多标签集成终端**。

---

## 界面预览 (Screenshots)

### 主工作台 · 默认浅色主题（Markdown 渲染、实时插话、子智能体与右侧 Diff 审查）
![ZeroG 主工作台（浅色主题）](./docs/screenshots/workbench-light.png)

### SSH 远程主机记忆与远端一键安装 `agy` · 子智能体并行派发 · Agent 全局记忆总结（深色主题）
![ZeroG SSH 远程连接与子智能体协同（深色主题）](./docs/screenshots/ssh-memory-dark.png)

---

## 核心特性 (Key Features)

### 1. Codex 风格可定制并行工作台
- **默认浅色 / 深色双主题 + 可调可折叠三栏布局**：左右侧边栏与仓库目录树均支持鼠标拖拽无级调节宽度（双击恢复默认并自动记忆）与一键收起/展开（`Cmd/Ctrl + B`、`Cmd/Ctrl + Shift + D`）。
- **Project → Thread 树形管理与草稿自动持久化**：支持多仓库导入、会话置顶、归档、独立窗口弹出（Pop-out），且每个线程的输入框草稿与 `@` 附件自动持久化，切换页面或会话绝不丢失未发送内容。
- **Codex 级视口自适应悬浮控制栏**：支持按模型家族去重的**模型选择**、四格渐进推理信号条**思考强度选择（Low ~ Max）**、**执行模式选择（Auto / Accept Edits / Plan）**、**OS 沙盒开关**与**自动子智能体开关**。
- **运行中实时插话（Live Interject）**：
  - **⚡ 立即插话**：在 Agent 执行途中随时补充或纠偏，自动保留当前已完成进度检查点并复用同一 `session_id` 上下文无缝继续执行；
  - **💬 旁白快问（`Alt + Enter`）**：并行发起只读快问并在输入框上方展示 Markdown 解答，**绝不打断**正在运行的主任务；
  - **排队（Queue）**：将后续指令加入 FIFO 队列顺序执行。

### 2. 原生双驱动 `agy` 协议栈、自动更新引导与 SSH 远程开发
- **启动自动检测与一键安装/升级 `agy` CLI**：打开软件时自动校验本机 `agy` 环境与官方最新版本号，未安装或发现新版时提供一键自动下载安装与 `agy update` 升级向导。
- **SSH 远程连接与持久化主机记忆**：自动记忆常用远程开发机的 IP、端口、用户名、本地私钥路径与默认工作目录；支持连通性探测、**在目标开发机上一键自动安装/升级 `agy` CLI 与远端登录授权**、一键打开交互式 SSH 终端及远程 Agent 编码会话。
- **子智能体（Subagents）自动并行派发与追踪**：默认开启子智能体自动协同策略，复杂检索与多模块开发时自动通过 `invoke_subagent` 并发调度 `research` / `self` 子智能体，并在右侧面板实时展示状态与 `transcript.jsonl` 轨迹。
- **官方 Google 账号管理与实时配额（Quota）**：完全基于 `agy acp` 官方认证接口支持个人/企业账号一键登录切换（零原始令牌读写），并在侧边栏实时显示 5h 与周度剩余额度。

### 3. 富文本 Markdown 渲染、文件引用联动与 Git Worktree 隔离
- **全场景富文本 Markdown 默认渲染**：Agent 回复、思考过程、仓库 `.md` 文件浏览、引用文件检视与 `SKILL.md` 均默认渲染标准 GFM 排版（标题、列表、表格、引用块及带复制按钮的代码围栏），支持随时切换源码编辑。
- **对话内文件引用一键右侧检视**：点击 Agent 回复中的 `file://` 链接（支持 `#L10-L25` 自动滚动高亮）、行内反引号代码路径或工具卡片，直接在右侧查看**文件内容**、**未提交 Diff** 与 **Git 历史提交记录（`git log --follow`）**。
- **4 态 Diff 审查器 + CodeMirror 内联快编 + Worktree Handoff**：支持 `Unstaged` / `Staged` / `vs Base` / `Last Turn` 审查、行级批注发回 Agent、原地编辑保存、一键 Commit / Push / PR，以及受管 Git Worktree 零冲突并行与双向无损迁移。

### 4. Agent 智能全局记忆总结、扩展生态与集成终端
- **Agent 自动提炼全局长期记忆（Memory Center）**：支持一键让 Agent 从当前会话或近期跨项目对话中自动提炼语言偏好、编码规范与验证底线，去重合并写入 `~/.gemini/config/GEMINI.md`（亦支持开启每轮对话后自动增量总结），同时管理项目共享记忆（`AGENTS.md`）与本地私有记忆。
- **Skills, Rules & MCP 扩展中心**：可视化管理 `SKILL.md`、监控规则文件字节上限（24 KB/文件、20,000 Token 总预算）、开关 Plugins 与配置 MCP Server。
- **跨平台多标签终端（`portable-pty` + `xterm.js`）**：支持本地 Shell 与远程 SSH 伪终端标签页，支持框选报错一键 **Ask Agent to Fix**。
- **Automations & Triage 收件箱**：内置本地 Cron 定时调度器，后台隔离运行巡检任务并将 Markdown 报告与 Diff 投递至收件箱。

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
  git tag v0.2.0
  git push origin v0.2.0
  ```

---

## 安全与隐私声明 (Security & Privacy)

- **零凭据窃取或中转**：所有 Google 登录、登出与认证探活均直接调用官方 `agy acp` 接口，ZeroG 绝不读取、解析、复制或上传 `~/.gemini` 下的任何原始 OAuth 令牌与密钥。
- **默认本地优先**：会话记录、批注与自动化配置均保存在本机应用数据目录的 SQLite 数据库中，无任何第三方遥测收集。
- **路径越界防护**：所有工作区文件读写与引用检视接口均经过规范化路径（`canonicalize`）边界校验，严防目录穿越访问。

---

## 开源协议 (License)

本项目采用 **[Apache License, Version 2.0](./LICENSE)** 开源。欢迎提交 Issue 与 Pull Request！
