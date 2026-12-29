# AL 工作台

基于 **Tauri v2 + React / TypeScript / Vite + FastAPI** 的本地全能 AI 桌面工作台。

## 核心功能
- **多模型对话与 Prompt 模板库**：支持 OpenAI 兼容协议（GPT / DeepSeek / 通义千问等）、Google Gemini API (`google-genai`)、本地模型（Ollama），支持 SSE 流式输出与动态变量模板。
- **Canvas / Artifacts 工作区**：代码块一键送入右侧工作区，支持 HTML 沙箱预览、SVG、Mermaid 图表、Markdown 实时编辑与导出。
- **本地知识库（RAG）**：支持导入 `.pdf`、`.docx`、`.md`、`.txt` 等本地文档，自动切片与向量检索，并在对话中附带引用来源。
- **可视化工作流 / Agent 编排**：基于 React Flow 的拖拽式 DAG 编排画布，支持 Input / RAG / LLM / Condition / Output 节点与实时运行日志。

## 启动方式

### 1. 快速开发模式（Web 工作台）
```powershell
.\start-dev.ps1
```
启动后访问 `http://localhost:5173`。

### 2. 桌面端模式（Tauri v2）
```powershell
cd src-tauri
cargo run
```
（首次运行会自动编译 Rust 桌面壳并拉起前端与 FastAPI 后端。）
