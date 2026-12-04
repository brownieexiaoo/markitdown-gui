[English](README.md) | 简体中文

# MarkItDown Web GUI（非官方社区版）

基于 [microsoft/markitdown](https://github.com/microsoft/markitdown) 的本地图形化转换工作台，支持将文档、文件夹、网页与 YouTube 链接一键转换为结构清晰的 Markdown。

> [!NOTE]
> **致谢与免责声明**
> 本项目的核心转换能力来自微软开源项目 [microsoft/markitdown](https://github.com/microsoft/markitdown)（MIT 许可证）。本仓库为**独立的非官方社区 Web 界面**，与微软公司（Microsoft Corporation）无任何隶属、赞助或官方背书关系。

## 界面截图

### 主工作台与渲染预览

左侧实时管理多格式转换队列，右侧提供 Markdown 渲染预览与源码编辑：

![主工作台与多格式队列渲染预览](docs/screenshots/preview.png)

### 初始拖拽画布

简洁的初始工作区，打开即可拖拽文件、文件夹或粘贴链接开始转换：

![初始拖拽画布](docs/screenshots/empty.png)

## 核心功能

- **拖拽文件与文件夹**：支持单个文件、多文件批量拖入，以及整目录拖入并保留原有文件夹层级结构。
- **网页与 YouTube 链接转换**：直接粘贴 `http://`、`https://` 或 YouTube 链接，抓取并转换为 Markdown。
- **实时 SSE 任务队列**：通过 Server-Sent Events（SSE）实时推送任务状态，支持转换中途取消当前文件进程、失败重试与队列清理。
- **渲染预览与源码编辑**：支持渲染预览（GFM 表格、KaTeX 数学公式、代码语法高亮）与可编辑 Markdown 源码模式自由切换。
- **编码覆盖重试**：当纯文本文件自动编码识别不准确时，可手动指定编码（`UTF-8` / `GB18030` / `GBK` / `Big5` / `Shift-JIS`）重新转换。
- **Data URI 开关**：可选开启或关闭 `keep_data_uris`，按需保留或省略内联 base64 图片数据。
- **灵活导出**：支持一键复制 Markdown、单文件 `.md` 下载，以及保留目录结构的 ZIP 批量打包导出。

## 快速开始

### 方式一：本地一键启动

**环境要求**：Python `3.10`–`3.14` 且 Node.js `>= 20`。

- **macOS**：在访达（Finder）中直接双击 `start.command`。
  *（如果首次运行提示缺少执行权限，在终端执行一次 `chmod +x start.command` 即可。）*
- **Windows**：直接双击 `start.bat`。
- **Linux / macOS 命令行**：

  ```bash
  ./start.sh
  ```

首次运行时，启动脚本会自动创建本地 `.venv` 虚拟环境、安装 Python 依赖，并在缺少前端产物时自动构建 `frontend/dist`。随后服务将启动于 `http://127.0.0.1:8765`（端口被占用时会自动顺延），并自动打开默认浏览器。

如需指定特定的 Python 解释器，可在启动前通过 `MARKITDOWN_PYTHON` 环境变量覆盖：

```bash
MARKITDOWN_PYTHON=/path/to/python3 ./start.sh
```

### 方式二：Docker 运行（无需本地安装 Python 或 Node）

```bash
docker compose up --build
```

容器启动完成后，在浏览器访问 [http://127.0.0.1:8765](http://127.0.0.1:8765)。

### 方式三：手动安装与开发模式

1. **安装后端依赖**：

   ```bash
   pip install -e .
   # 或：pip install -r requirements.txt
   ```

2. **启动后端服务**（默认监听 `127.0.0.1:8765`）：

   ```bash
   python -m backend.app
   # 或使用已安装的命令并自动打开浏览器：
   markitdown-gui --open
   ```

3. **启动前端开发服务器**（监听 `http://localhost:5173`，自动将 `/api` 代理到后端）：

   ```bash
   cd frontend
   pnpm install
   pnpm dev
   ```

   *（如习惯使用 `npm`，也可运行 `npm install && npm run dev`。）*

如需构建静态前端产物（构建后由后端直接托管，无需运行 Vite）：

```bash
cd frontend
pnpm build
# 或：npm run build
```

## 支持格式与局限性

基于 `markitdown` 内置转换器，支持以下格式：

- **办公文档**：PDF（`.pdf`）、Word（`.docx`）、PowerPoint（`.pptx`）、Excel（`.xlsx` / `.xls`）
- **网页与电子书**：HTML（`.html` / `.htm`）、EPUB（`.epub`）、HTTP/HTTPS 网页链接、YouTube 链接
- **纯文本与结构化数据**：CSV、JSON、XML、TXT
- **压缩包与邮件**：ZIP（递归提取包内受支持的文件）、Outlook 邮件（`.msg`）

**已知局限**：

- **不含 OCR 识别**：本工具仅封装 `markitdown` 内置转换器，不包含 OCR 能力。扫描版 PDF 或纯图片转换时不会识别文字，界面会给出空输出提示。
- **音视频与 EXIF 依赖外部工具**：音频转写与图片 EXIF 提取未随项目打包；如需要相关能力，请自行在系统 `PATH` 中安装 `ffmpeg` 和/或 `exiftool`。

## 隐私与安全

- **本地文件严格本地处理**：上传的文件仅在你的本机完成转换，服务退出时会自动清理临时上传文件。
- **URL 抓取由本机发起**：网页与 YouTube 链接转换会直接从你的本机发起外部网络请求。
- **默认仅绑定本机回环地址**：服务默认监听 `127.0.0.1`。

> [!WARNING]
> 请**不要**在未配置身份认证和网络隔离的情况下，通过 `--host 0.0.0.0` 将本服务暴露到不可信网络中。`/api/convert/url` 接口会在无鉴权状态下发起出站 HTTP 请求。

## 致谢与许可证

- 核心转换引擎基于 [microsoft/markitdown](https://github.com/microsoft/markitdown)（MIT 许可证），感谢微软及 MarkItDown 社区贡献者。
- 本项目采用 [MIT License](LICENSE) 开源 — Copyright (c) 2026 [brownieexiaoo](https://github.com/brownieexiaoo)。
- 第三方组件许可与声明请参阅 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
