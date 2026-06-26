# @livesuite/stream-server

LiveSuite 的声明式流服务器接口。业务侧声明协议、端口、推流能力和拉流能力，然后调用 `start()` 即可启动对应协议的服务。流路径由客户端动态决定，例如 `/live/stream`、`/z/abc` 都不需要提前注册。

本包不依赖 `node-media-server`。协议实现通过 adapter 注册，RTMP 是内置 adapter；HTTP-FLV 是可声明的播放出口，适合把 ffplay 等工具无法直接播放的自定义协议转成通用拉流面。

## 安装与构建

```bash
npm install
npm run build
```

在 LiveSuite 中建议作为 submodule 放在 `stream-server/`，并通过 `file:stream-server` 依赖。

## 声明 RTMP 推流和拉流

```ts
import { createStreamServer, RtmpProtocol } from '@livesuite/stream-server';

const server = createStreamServer({
  name: 'LiveSuite RTMP',
  protocols: {
    rtmp: RtmpProtocol.declare({
      port: 1935,
      publish: true,
      play: true,
    }),
  },
});

server.on('published', (event) => {
  console.log(event.session.streamPath);
});

server.on('error', (event) => {
  console.error(event.error);
});

server.start();
```

## 地址规则

路径不做白名单限制，客户端推到哪里，服务端就按该路径创建流。比如：

- RTMP 推流：`rtmp://localhost:1935/live/stream`
- RTMP 拉流：`rtmp://localhost:1935/live/stream`
- 任意路径推流：`rtmp://localhost:1935/z/abc`

可通过 `server.describe(host)` 获取运行时地址模板，并把 `host` 替换为局域网 IP。

## FFmpeg 测试

本机 FFmpeg 工具位于 `D:\feverapps\dwrg2\ffmpeg`：

```powershell
$ffmpegDir = 'D:\feverapps\dwrg2\ffmpeg'
$ffmpeg = Join-Path $ffmpegDir 'ffmpeg.exe'
$ffplay = Join-Path $ffmpegDir 'ffplay.exe'
$ffprobe = Join-Path $ffmpegDir 'ffprobe.exe'
```

推测试源：

```powershell
& $ffmpeg -re -f lavfi -i testsrc=size=1280x720:rate=30 -f lavfi -i sine=frequency=1000 -c:v libx264 -preset veryfast -tune zerolatency -c:a aac -f flv rtmp://localhost:1935/live/stream
```

也可以推到任意路径：

```powershell
& $ffmpeg -re -f lavfi -i testsrc=size=1280x720:rate=30 -f lavfi -i sine=frequency=1000 -c:v libx264 -preset veryfast -tune zerolatency -c:a aac -f flv rtmp://localhost:1935/z/abc
```

RTMP 拉流：

```powershell
& $ffplay rtmp://localhost:1935/live/stream
```

## 接口说明

- `StreamServerDeclaration`：完整服务声明，包含要启动的协议。
- `RtmpProtocolDeclaration`：RTMP 端口、推流和拉流能力声明；不限制流路径。
- `HttpProtocolDeclaration`：顶层 HTTP 播放端口和 HTTP-FLV 播放能力声明；用于需要全局 HTTP 出口的内置协议组合。
- `ProtocolShapeDeclaration`：自定义协议形态声明，包含 transport、framing、reliability 和运行时 shape。
- `ProtocolRuntimeShapeDeclaration`：声明协议服务能跑起来所需的最小语义，包括路由、控制协商、包字段、媒体启动和实时策略。
- `HttpPlaybackDeclaration`：协议级 HTTP 拉流出口声明；自定义协议可以用它把私有传输暴露成 HTTP-FLV 等通用格式。
- `registerProtocolAdapter()`：注册自定义协议 adapter，运行时会按 `protocol` 名称匹配。
- `createStreamServer()`：创建控制器，业务层只需要使用这个工厂函数。
- `DeclarativeStreamServer.start()`：启动声明中启用的协议服务。
- `DeclarativeStreamServer.stop()`：停止服务并释放端口。
- `DeclarativeStreamServer.on()`：监听指定事件，例如 `published`、`publish-ended`、`player-connected`、`player-disconnected`、`error`。
- `DeclarativeStreamServer.off()`：移除指定事件监听器。
- `DeclarativeStreamServer.once()`：只监听一次指定事件。
- `DeclarativeStreamServer.snapshot()`：获取当前推流端和播放端连接快照。
- `DeclarativeStreamServer.describe()`：根据声明生成推流、拉流、HTTP 播放地址。
- `RtmpProtocol`：内置 RTMP 协议声明类，可直接 `RtmpProtocol.declare()` 生成声明。
- `CustomProtocol`：通用自定义协议声明类，用于把调用者自己的协议形态整理成运行时声明。
- `LowLatencyUdpProtocol`：内网低延迟 UDP 协议预设类，默认生成 UDP 媒体面和可选 TCP 控制面声明。
- `RtmpProtocolAdapter`：内置 RTMP adapter 类；通常不需要手动实例化，但可供上层服务或测试直接导入。

## 自定义 UDP 协议形态

自定义协议面向内网低延迟场景，默认假设可信网络、不加密、实时优先、UDP 媒体面优先。UDP 媒体面可以没有天然连接状态，但协议可以先通过 TCP 控制/协商面建立会话，再把媒体包交给 UDP 端口发送；声明里的 `shape.control` 就用于表达这个设计。

UDP 协议可能没有重传机制，所以声明中必须显式描述可靠性和实时策略：

```ts
import { LowLatencyUdpProtocol } from '@livesuite/stream-server';

const declaration = {
  protocols: {
    custom: [LowLatencyUdpProtocol.declare({
      protocol: 'livesuite-low-latency-v1',
      mediaPort: 25000,
      controlPort: 25002,
      httpPlaybackPort: 25001,
      publish: true,
      play: true,
    })],
  },
};
```

这些字段的作用：

- `routing`：声明流路径语义。`arbitrary` 表示 `/z/abc` 这类任意路径都由协议声明或协商决定，不做白名单限制。
- `control`：声明控制/协商面。内网低延迟 UDP 可以用 `kind: 'tcp'` 先协商 publish/play、会话 id、stream id 和心跳，再用 UDP 发媒体包。
- `packet`：声明媒体包里必须能读到哪些字段，例如 session、track、sequence、timestamp、keyframe/config 标记。
- `media`：声明新拉流端从 config 和关键帧开始，避免中途加入时解码器缺少初始化信息。
- `realtime`：声明低延迟策略。积压时默认丢旧包，而不是为了完整性无限缓存。

运行时会拒绝 `transport.kind: 'udp'` 同时声明 `reliability.mode: 'reliable'` 的配置，避免把无重传协议误当作可靠流处理。若 UDP 协议没有 TCP 控制面，也必须在 packet 里携带 session id 或直接携带 path identity，保证服务端能把媒体包绑定到流。

`httpPlayback` 是协议级出口，不会限制流路径。上面的声明会生成类似 `http://localhost:25001/{app}/{stream}` 的地址模板；adapter 可以按自己的协议形态把 `/z/abc` 这样的任意流路径转成 HTTP 响应。HTTP 响应建议使用 `createHttpPlaybackHeaders()`，其中 `Content-Disposition: inline` 会提示浏览器不要按附件下载。

RTMP 也会被运行时描述成同一套 shape：TCP 可靠传输、RTMP framing、同连接控制面、`config-then-keyframe` 媒体启动策略。当前 RTMP 编解码仍由内置 adapter 处理，但对外描述和自定义协议保持一致，方便后续逐步迁移共享的会话、路由和缓存逻辑。

## 自定义协议 HTTP 拉流测试

仓库包含一个最小 UDP fixture adapter，用来验证“自定义协议声明 HTTP 拉流出口”：

```bash
npm run test:custom-http
```

测试会启动 UDP 自定义协议端口，向 `/z/abc` 推入一帧数据，然后通过 `http://127.0.0.1:29136/z/abc` 拉回并校验内容和 inline 响应头，同时确认未发布路径返回 404。
