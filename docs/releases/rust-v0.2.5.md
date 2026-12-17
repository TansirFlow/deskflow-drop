# DeskFlow Drop (Tauri) 0.2.5

GPU 进程详情新增每个进程的计算核心（SM）占用率。

## 新增

- **GPU 进程计算核心占用**
  - SSH 监控脚本在检测到计算进程时，按 GPU 逐卡执行 `nvidia-smi pmon -i <index> -c 1 -s um` 采集每个 PID 的 SM 占用率（避开 pmon 默认最多 4 卡的限制）。
  - 桌面端与 Web 只读面板的 GPU 进程弹窗新增「计算核心」列，按进程显示 SM 占用百分比；无法采样或显卡/驱动不支持时显示 `—`。
  - 该数值表示 NVIDIA GPU 计算单元（SM）的时间片占用率，而非固定独占的核心数量。

## 安装包

- **macOS（Apple Silicon，最低 12.0）**：`DeskFlow.Drop_0.2.5_aarch64.dmg`
- **Windows x64**：`DeskFlow.Drop_0.2.5_x64-setup.exe`
- **Windows arm64**：`DeskFlow.Drop_0.2.5_arm64-setup.exe`

macOS 首次打开如提示未验证开发者，请在「系统设置 → 隐私与安全性」点击「仍要打开」。Windows SmartScreen 提示时选择“仍要运行”。

## 校验

`SHA256SUMS-0.2.5.txt` 中列出了三个安装包的 SHA-256。
