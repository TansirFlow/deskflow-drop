# DeskFlow Drop

局域网文件投递 + SSH 监控工具。仓库正在从 Electron 迁移到 Tauri（Rust）。

## 目录

- **[electron/](electron/)**：已发布并稳定使用的 Electron 实现（当前 1.12.0）。
- **[rust/](rust/)**：Tauri 2 重写版本，复用现有 Web UI，用 Rust 重写主进程能力；SSH、文件传输、历史告警、Web 面板、更新器、托盘均已迁移，详见 [rust/README.md](rust/README.md)。
- **docs/releases/**：版本发布说明（Electron 版本沿用现有 tag）。
- **.github/workflows/release.yml**：Electron 版本的构建与发布流程，工作目录为 `electron/`。

## 为什么迁移

Electron 会自带 Chromium + Node，实测常驻约 320MB 内存、安装包约 117MB。Tauri 使用系统 WebView，目标是把安装包降到 10–20MB、常驻内存降到约 100–150MB（最终以实测为准），同时保留现有 HTML/CSS/JS 界面。

## Electron 版本

```bash
cd electron
npm ci
npm start        # 开发运行
npm test         # 单元测试
npm run smoke    # Electron 冒烟测试
```

打包与发布见 [electron/README.md](electron/README.md)。

## Tauri 版本

需要 Rust 工具链（stable）。本机开发时工具链安装在外置盘的 `.runtime/toolchain`；在其他机器上正常安装 Rust 即可。

```bash
cd rust
npm install
npm run dev      # tauri dev
npm run build    # 生成 .app 与 DMG
cargo test --manifest-path src-tauri/Cargo.toml
```

已知差异（详见 rust/README.md）：拖出文件目前改为在访达/资源管理器中定位文件；更新器只识别 `rust-v*` 标签。Tauri 发布流程见 `.github/workflows/release-tauri.yml`，推送 `rust-v*` 标签即可发布。
