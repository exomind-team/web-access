# CDP Proxy API 参考

## 基础信息

- 地址：`http://localhost:3456`
- 启动：`node ~/.claude/skills/web-access/scripts/cdp-proxy.mjs &`
- 启动后持续运行，不建议主动停止（重启需 Chrome 重新授权）
- 强制停止：`pkill -f cdp-proxy.mjs`

## API 端点

### GET /health
健康检查，返回连接状态。
```bash
curl -s http://localhost:3456/health
```

### GET /targets
列出所有已打开的页面 tab。返回数组，每项含 `targetId`、`title`、`url`。
```bash
curl -s http://localhost:3456/targets
```

### GET /new?url=URL
创建新后台 tab，自动等待页面加载完成。返回 `{ targetId }`.
```bash
curl -s "http://localhost:3456/new?url=https://example.com"
```

### GET /close?target=ID
关闭指定 tab。
```bash
curl -s "http://localhost:3456/close?target=TARGET_ID"
```

### GET /navigate?target=ID&url=URL
在已有 tab 中导航到新 URL，自动等待加载。
```bash
curl -s "http://localhost:3456/navigate?target=ID&url=https://example.com"
```

### GET /back?target=ID
后退一页。
```bash
curl -s "http://localhost:3456/back?target=ID"
```

### GET /info?target=ID
获取页面基础信息（title、url、readyState）。
```bash
curl -s "http://localhost:3456/info?target=ID"
```

### POST /bringToFront?target=ID
将**已有** target 的标签页置前，使用当前 proxy 会话的 `Page.bringToFront`。这会改变用户看到的活动标签页，须由当前任务明确需要。返回 `sent:true` 仅表示 CDP 命令被接受；不保证页面已加载或业务操作成功。
```bash
curl -s -X POST "http://localhost:3456/bringToFront?target=ID"
```

### POST /key?target=ID
向当前 target 发送受限的真实键盘事件。JSON body 的 `key` 只允许 `Tab`、`Enter`、`Space`、`Escape`；`shift:true` 只允许与 `Tab` 组合。使用 `Input.dispatchKeyEvent` 的按下/抬起序列，出错时尽力释放已按下的键。返回 `sent:true` 只说明整组命令被接受；调用方必须检查焦点、DOM、URL 或业务结果。
```bash
curl -s -X POST "http://localhost:3456/key?target=ID" -H "Content-Type: application/json" -d '{"key":"Tab","shift":true}'
```

### POST /hover?target=ID
POST body 是页面中已观察到的 CSS 选择器（1–512 字符）。端点滚动至元素、验证其可见且中心未被遮挡，仅发送一次 `Input.dispatchMouseEvent` 的 `mouseMoved`，不按下或点击。返回 `sent` 表示命令被接受，`hovered` 表示随后页面 `:hover` 状态的观察结果；`hovered:null` 表示导航等导致观察不可用。即使 `hovered:true`，仍须单独检查目标 UI 或业务结果。
```bash
curl -s -X POST "http://localhost:3456/hover?target=ID" -d 'button.menu'
```

### POST /viewport?target=ID 与 DELETE /viewport?target=ID
仅改变当前 target 的 CSS 视口，不改变操作系统窗口尺寸。POST JSON body 只允许整数 `width`、`height`（各 200–4096）；固定 `deviceScaleFactor:1`、`mobile:false`，使用 `Emulation.setDeviceMetricsOverride`。用 DELETE 调用 `Emulation.clearDeviceMetricsOverride` 恢复浏览器原本视口。`sent:true` 只表示命令被接受；请用页面读取或截图验证布局，并在结束后清除覆盖。
```bash
curl -s -X POST "http://localhost:3456/viewport?target=ID" -H "Content-Type: application/json" -d '{"width":375,"height":812}'
curl -s -X DELETE "http://localhost:3456/viewport?target=ID"
```

这四个端点只使用现有 target 与 proxy CDP 会话；不提供任意 CDP 方法或浏览器调试端口访问。输入不合法返回 400，CDP 协议错误返回 502，并保留方法名、错误码和原始协议错误消息。

### POST /eval?target=ID
执行 JavaScript 表达式，POST body 为 JS 代码。
```bash
curl -s -X POST "http://localhost:3456/eval?target=ID" -d 'document.title'
```

### POST /click?target=ID
JS 层面点击（`el.click()`），POST body 为 CSS 选择器。自动 scrollIntoView 后点击。简单快速，覆盖大多数场景。
```bash
curl -s -X POST "http://localhost:3456/click?target=ID" -d 'button.submit'
```

### POST /clickAt?target=ID
使用 CDP `Input.dispatchMouseEvent` 移动、按下和释放鼠标，POST body 为 CSS 选择器。滚动后先检查元素中心是否在视口内且命中该元素，再发送鼠标命令，并短暂监听目标元素的页面事件。不会回退到 DOM `click()`。
```bash
curl -s -X POST "http://localhost:3456/clickAt?target=ID" -d 'button.upload'
```
返回的 `sent` 表示移动、按下和释放三条 CDP 命令均被接受；`observed` 表示页面捕获到目标的 `click` 事件；仅捕获到可信事件时 `clicked` 才为 `true`。遮挡、不可见、CDP 错误、未收到事件会返回明确错误或 `clicked:false`。导航导致观察上下文消失时返回 `observed:null`，不能据此判断点击失败或成功。调用方始终要再检查目标 URL、DOM 或业务结果；`clicked:true` 不保证导航或业务操作成功。

### POST /setFiles?target=ID
给 file input 设置本地文件路径（`DOM.setFileInputFiles`），完全绕过文件对话框。POST body 为 JSON。
```bash
curl -s -X POST "http://localhost:3456/setFiles?target=ID" -d '{"selector":"input[type=file]","files":["/path/to/file1.png","/path/to/file2.png"]}'
```

### GET /scroll?target=ID&y=3000&direction=down
滚动页面。`direction` 可选 `down`（默认）、`up`、`top`、`bottom`。滚动后自动等待 800ms 供懒加载触发。
```bash
curl -s "http://localhost:3456/scroll?target=ID&y=3000"
curl -s "http://localhost:3456/scroll?target=ID&direction=bottom"
```

### GET /screenshot?target=ID&file=/tmp/shot.png
截图。指定 `file` 参数保存到本地文件；不指定则返回图片二进制。可选 `format=jpeg`。
```bash
curl -s "http://localhost:3456/screenshot?target=ID&file=/tmp/shot.png"
```

## /eval 使用提示

- POST body 为任意 JS 表达式，返回 `{ value }` 或 `{ error }`
- 支持 `awaitPromise`：可以写 async 表达式
- 返回值必须是可序列化的（字符串、数字、对象），DOM 节点不能直接返回，需要提取属性
- 提取大量数据时用 `JSON.stringify()` 包裹，确保返回字符串
- 根据页面实际 DOM 结构编写选择器，不要套用固定模板

## 错误处理

| 错误 | 原因 | 解决 |
|------|------|------|
| `Chrome 未开启远程调试端口` | Chrome 未开启远程调试 | 提示用户打开 `chrome://inspect/#remote-debugging` 并勾选 Allow |
| `attach 失败` | targetId 无效或 tab 已关闭 | 用 `/targets` 获取最新列表 |
| `CDP 命令超时` | 页面长时间未响应 | 重试或检查 tab 状态 |
| `端口已被占用` | 另一个 proxy 已在运行 | 已有实例可直接复用 |
