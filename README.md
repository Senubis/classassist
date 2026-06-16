# 纯文字课堂提问检测与问题识别助手 MVP

这是一个面向大学文科 / 思政类课堂的本地学习辅助原型。系统启动后，前端通过 WebSocket 接收后端转写流：左侧持续追加课堂转写，右侧在检测到教师提问、考点提示或需要补充解释的概念时，显示短小的辅助学习卡片。

系统定位是辅助搜索、辅助理解、辅助提醒，不替代课堂学习，不用于学术不诚实。

## 技术栈

- 前端：React + TypeScript + Vite
- 后端：Node.js + TypeScript + Express + WebSocket
- 存储：内存缓冲区，不接数据库
- 默认 provider：全部使用 mock，无真实 API key 也能跑通

## 安装依赖

```bash
npm install
```

## 启动 mock demo

```bash
npm run dev
```

默认会同时启动：

- 前端：http://127.0.0.1:5173
- 后端：http://127.0.0.1:8787
- WebSocket：ws://127.0.0.1:8787/ws/classroom

打开前端后，`MockAsrProvider` 会自动播放模拟课堂文本。左侧会不断出现 `partial` 和 `final` 转写；当文本中出现“为什么”“如何理解”“重点是”“需要掌握”等触发词时，右侧会生成辅助卡片。右侧更新不会清空或中断左侧转写。

## 配置

复制 `.env.example` 为 `.env` 可调整 provider 和参数：

```env
ASR_PROVIDER=aliyun_gummy_asr
LLM_PROVIDER=mock
SEARCH_PROVIDER=mock
LLM_API_KEY=
SEARCH_API_KEY=
ASR_API_KEY=
ALIYUN_API_KEY=
DASHSCOPE_API_KEY=
ALIYUN_ASR_MODEL=gummy-realtime-v1
ALIYUN_ASR_WS_URL=wss://dashscope.aliyuncs.com/api-ws/v1/inference
ALIYUN_ASR_FORMAT=pcm
ALIYUN_ASR_SAMPLE_RATE=16000
ALIYUN_ASR_SOURCE_LANGUAGE=zh
ALIYUN_ASR_TRANSCRIPTION_ENABLED=true
ALIYUN_ASR_TRANSLATION_ENABLED=false
COOLDOWN_MS=10000
CONTEXT_WINDOW_SECONDS=60
PORT=8787
```

没有 `.env` 时默认使用 `aliyun_gummy_asr` 作为 ASR provider，LLM 和 Search 默认使用 mock provider。

## 三类 API 如何替换为真实服务

### ASR Provider

接口位置：`backend/src/providers/asr/IAsrProvider.ts`

- `AliyunGummyAsrProvider`：接入阿里云百炼 Gummy 实时语音识别 WebSocket，读取 `ALIYUN_API_KEY` / `DASHSCOPE_API_KEY`、`ALIYUN_ASR_MODEL`、`ALIYUN_ASR_WS_URL`
- `AliyunFunAsrProvider`：保留阿里云百炼 Fun-ASR 实时语音识别 WebSocket 接入
- `XfyunIatAsrProvider`：保留科大讯飞语音听写 WebSocket 接入
- `MockAsrProvider`：从本地模拟文本数组按间隔输出 `partial` 和 `final`

接入真实 ASR 时，只需要让 provider 输出统一的 `TranscriptEvent`，业务层无需改动。

### LLM Provider

接口位置：`backend/src/providers/llm/ILlmProvider.ts`

- `MockLlmProvider`：用规则模拟问题 / 考点 / 概念识别，并生成结构化 JSON 卡片
- `RealLlmProvider`：读取 `LLM_API_KEY`，保留真实 LLM 调用位置，当前不要求可用

真实 LLM 必须返回结构化 JSON，对应 `DetectionResult` 和 `StudyCard`，不要只返回自然语言字符串。

### Search Provider

接口位置：`backend/src/providers/search/ISearchProvider.ts`

- `MockSearchProvider`：返回固定模拟检索结果
- `RealSearchProvider`：读取 `SEARCH_API_KEY`，保留真实搜索服务接入位置

搜索结果结构固定为 `title`、`snippet`、`url`、`sourceType`。

## 为什么只保留 ASR、LLM、Search 三类 API

MVP 的核心链路是“课堂语音转写 -> 识别提问 / 考点 / 概念 -> 检索背景资料 -> 生成短卡片”。ASR、LLM、Search 正好覆盖这条链路的必要能力。数据库、向量库、说话人识别、语音合成、登录、权限、浏览器扩展和移动端都会显著增加复杂度，但不会提升当前 MVP 的可运行性，所以暂不接入。

## 隐私说明

- 默认不保存完整课堂录音
- 默认只维护最近 60 秒左右的内存转写上下文
- 默认不接数据库，不做长期存储
- 不提交真实 API key，`.env.example` 只保留空占位
- 不公开传播课堂内容

## 主要代码结构

```text
backend/src/
  server.ts
  websocket.ts
  config.ts
  types.ts
  providers/
  services/
  mock/

src/
  App.tsx
  types.ts
  components/
  hooks/
```

## 外部转写接入

后端提供本地接口，可接收 Cuflow 网页脚本、其他 ASR 服务或手动工具推送的转写文本：

```http
POST http://127.0.0.1:8787/api/transcript
Content-Type: application/json
```

```json
{
  "text": "请大家思考，这个问题说明了什么？",
  "type": "final",
  "source": "cuflow"
}
```

Tampermonkey 脚本模板见 `docs/cuflow-transcript-bridge.user.js`，详细说明见 `docs/external-transcript.md`。
