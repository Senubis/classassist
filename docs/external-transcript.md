# 外部转写接入

课堂助手提供一个本地 HTTP 接口，任何外部 ASR 或网页脚本都可以把识别文本推入系统。

## HTTP 接口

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

`type` 可以是 `partial` 或 `final`，默认是 `final`。只有 `final` 会进入问题检测和右侧卡片生成。

## PowerShell 测试

```powershell
Invoke-RestMethod `
  -Uri http://127.0.0.1:8787/api/transcript `
  -Method POST `
  -ContentType "application/json" `
  -Body '{"text":"请大家思考，这个问题说明了什么？","type":"final","source":"manual"}'
```

## Cuflow + Tampermonkey

1. 安装 Tampermonkey。
2. 新建用户脚本。
3. 把 `docs/cuflow-transcript-bridge.user.js` 的内容复制进去。
4. 打开 Cuflow 网页，确认课堂助手后端正在运行。
5. 如果自动抓取不准，填写脚本里的 `TRANSCRIPT_SELECTOR`。

## 如何提供 Cuflow DOM

在 Cuflow 页面里：

1. 右键点击转写文字区域。
2. 选择“检查”。
3. 在 Elements 面板中确认高亮的是转写文字容器。
4. 右键该节点，选择 `Copy > Copy outerHTML`，发给 Codex。

也可以在 DevTools 控制台输入：

```js
copy($0.outerHTML)
```

其中 `$0` 是 Elements 面板当前选中的节点。

## Cuflow + Playwright 桥接脚本

先用调试端口启动 Edge 或 Chrome：

```powershell
& "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" --remote-debugging-port=9222 --user-data-dir="D:\forcodex\.browser-profile"
```

在这个浏览器里登录 Cuflow 并打开转写页面，然后启动课堂助手：

```powershell
.\.tools\node-v22.12.0-win-x64\npm.cmd run dev
```

再开一个终端运行桥接脚本：

```powershell
.\.tools\node-v22.12.0-win-x64\npm.cmd run bridge:cuflow
```

如果自动抓取不准，传入 Cuflow 转写区域 selector：

```powershell
$env:CUFLOW_TRANSCRIPT_SELECTOR=".your-transcript-selector"
.\.tools\node-v22.12.0-win-x64\npm.cmd run bridge:cuflow
```
