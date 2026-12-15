# DeskFlow Drop (Tauri) 0.2.2

SSH 详情信息增强：CPU 详情展示 CPU 型号，硬盘详情支持挂载视图与物理硬盘视图切换。

## 新增

- **CPU 型号展示**
  - SSH 监控脚本与 CPU 详情采样脚本新增读取 `/proc/cpuinfo` 的 `model name`。
  - CPU 负载详情弹窗新增「CPU 型号」信息条，例如 `Intel(R) Xeon(R) Gold 6230R CPU @ 2.10GHz`。
  - 主界面 CPU 环图的悬浮提示同时显示 CPU 型号。
- **硬盘详情双视图**
  - 硬盘详情弹窗顶部新增「挂载视图 / 物理硬盘」切换按钮，选择会实时切换列表。
  - **挂载视图**：保留原有 `df` 挂载点视图，可查看 `/`、`/boot` 等不同分区/挂载点的容量与使用率。
  - **物理硬盘视图**：通过 `lsblk` 采集并展示每块物理硬盘的型号、总容量、设备名（如 `/dev/sda`、`/dev/nvme0n1`）、传输接口（SATA/NVMe/USB 等）、SSD/HDD 类型以及序列号（如系统可读）；自动过滤 `loop` 等虚拟设备，按设备名排序。
  - 同一型号的多块硬盘会按不同设备/序列号分别列出。

## 安装包

- **macOS（Apple Silicon，最低 12.0）**：`DeskFlow.Drop_0.2.2_aarch64.dmg`
- **Windows x64**：`DeskFlow.Drop_0.2.2_x64-setup.exe`
- **Windows arm64**：`DeskFlow.Drop_0.2.2_arm64-setup.exe`

macOS 首次打开如提示未验证开发者，请在「系统设置 → 隐私与安全性」点击「仍要打开」。Windows SmartScreen 提示时选择“仍要运行”。

## 校验

`SHA256SUMS-0.2.2.txt` 中列出了三个安装包的 SHA-256。
