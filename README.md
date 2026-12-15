# 文本阅读器

在线地址：<https://xllll67.github.io/text-reader/>

一个纯静态（可放 GitHub Pages）的文本阅读器：

- 左侧贴边的可折叠目录栏，目录随滚动高亮；
- 独立的书架页，自动扫描 `books/` 目录里的 Markdown / TXT / HTML；
- 阅读进度、当前书籍、排版设置保存在浏览器本地；
- 支持 LaTeX（MathJax）、移动端目录抽屉、PWA 离线缓存。

## 本地预览

需要 Python 3（任意 3.8+）：

```bash
python scripts/build_manifest.py
python -m http.server 8765 --bind 127.0.0.1
```

然后打开 <http://127.0.0.1:8765/>。Windows 下也可以直接双击 `preview.bat`。
（不要直接双击 `index.html` 用 `file://` 打开，浏览器会拦截 `books.json` 的读取。）

## 添加书籍

把 `.md`、`.txt`、`.html` 文件放进 `books/`（支持子目录），重新运行 `python scripts/build_manifest.py`，刷新页面后书架自动出现新书。

### 元数据（可选）

Markdown / TXT 在文件开头写：

```yaml
---
title: 书名
author: 作者
order: 10
---
```

HTML 用文件开头的注释：

```html
<!--
title: 书名
order: 1
-->
```

- `order` 越小越靠前，默认 `100`；
- 不写 `title` 时使用文件名；
- TXT 自动识别 UTF-8 / GB18030 / UTF-16，并按「第一章」「第 1 节」「Chapter 1」等行自动分章。

## 部署到 GitHub Pages

本仓库已启用 GitHub Actions 部署：推送到 `main` 后会自动发布到 <https://xllll67.github.io/text-reader/>。新仓库可按下面步骤操作：

1. 在 GitHub 新建一个公开仓库（例如 `text-reader`），把本目录所有文件上传上去，保持目录结构不变。
2. 打开仓库 `Settings → Pages`，把 `Build and deployment → Source` 设为 **GitHub Actions**。
3. 推送到 `main` 分支后，`.github/workflows/deploy.yml` 会自动：运行 `scripts/build_manifest.py` 生成书单 → 打包静态文件 → 部署到 Pages。
4. 部署完成后页面地址形如 `https://<用户名>.github.io/<仓库名>/`；在安卓/Windows 的 Edge/Chrome 里打开即可，也可以「添加到主屏幕 / 安装应用」。

## 目录结构

```text
index.html                 页面壳与 Aa 设置面板
assets/style.css           样式
assets/app.js              路由、书架、渲染、目录、进度、Aa 交互
books/                     书籍文件（要读的文件放这里）
scripts/build_manifest.py  扫描 books/ 生成 books.json
vendor/                    markdown-it、DOMPurify、MathJax（本地化，离线可用）
manifest.webmanifest, sw.js, icons/   PWA 与离线缓存
.github/workflows/deploy.yml         GitHub Actions 自动部署
preview.bat                Windows 本地预览脚本
```

## 字体与版式

- Aa 面板中的字号、行距、字距、段距与文本框宽度都是数值输入，超出上下限时会自动取最近的边界值；桌面端和手机端分别保存。
- 文本框宽度默认为 `40rem`（约 640px），可调范围 `20–64rem`，窄屏自动适配。
- 字体通过下拉菜单选择：宋体、黑体、楷体、仿宋、圆体、等线、霞鹜文楷、等宽、系统默认；使用设备本地字体，未安装时会自动回退到相近字体。

## 第三方库

- [markdown-it](https://github.com/markdown-it/markdown-it) 14.1.0 — MIT
- [DOMPurify](https://github.com/cure53/DOMPurify) 3.2.4 — Apache-2.0 / MIT
- [MathJax](https://www.mathjax.org/) 3 — Apache-2.0
