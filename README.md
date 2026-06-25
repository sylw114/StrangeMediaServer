# @livesuite/stream-server

LiveSuite 的声明式流服务器接口。业务侧声明协议、端口、推流能力和拉流能力，然后调用 `start()` 即可启动对应协议的服务。流路径由客户端动态决定，例如 `/live/stream`、`/z/abc` 都不需要提前注册。

本包不依赖 `node-media-server`。协议实现通过 adapter 注册，RTMP/HTTP-FLV 是内置 adapter；未来自定义 TCP/UDP 协议只需要声明协议形态并注册同名 adapter。

## 安装与构建

```bash
npm install
npm run build
```

在 LiveSuite 中建议作为 submodule 放在 `stream-server/`，并通过 `file:stream-server` 依赖。

## 声明 RTMP 推流和拉流

```ts
import { createStreamServer } from '@livesuite/stream-server';

const server = createStreamServer({
  name: 'LiveSuite RTMP',
  protocols: {
    rtmp: {
      enabled: true,
      port: 1935,
      publish: {
        direction: 'publish',
      },
      play: {
        direction: 'play',
      },
    },
    http: {
      enabled: true,
      port: 8000,
      playback: {
        kind: ['flv'],
      },
    },
  },
});

server.onEvent((event) => {
  console.log(event.type, event);
});

server.start();
```

## 地址规则

路径不做白名单限制，客户端推到哪里，服务端就按该路径创建流。比如：

- RTMP 推流：`rtmp://localhost:1935/live/stream`
- RTMP 拉流：`rtmp://localhost:1935/live/stream`
- HTTP-FLV 播放：`http://localhost:8000/live/stream.flv`
- 任意路径推流：`rtmp://localhost:1935/z/abc`
- 任意路径 HTTP-FLV：`http://localhost:8000/z/abc.flv`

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

HTTP-FLV 播放：

```powershell
& $ffplay http://localhost:8000/live/stream.flv
```

## 接口说明

- `StreamServerDeclaration`：完整服务声明，包含要启动的协议。
- `RtmpProtocolDeclaration`：RTMP 端口、推流和拉流能力声明；不限制流路径。
- `HttpProtocolDeclaration`：HTTP 播放端口和 HTTP-FLV 播放能力声明；按请求路径动态拉取。
- `ProtocolShapeDeclaration`：自定义协议形态声明，包含 transport、framing、reliability。
- `registerProtocolAdapter()`：注册自定义协议 adapter，运行时会按 `protocol` 名称匹配。
- `createStreamServer()`：创建控制器，业务层只需要使用这个工厂函数。
- `DeclarativeStreamServer.start()`：启动声明中启用的协议服务。
- `DeclarativeStreamServer.stop()`：停止服务并释放端口。
- `DeclarativeStreamServer.onEvent()`：监听推流、断流、播放连接、播放断开和错误。
- `DeclarativeStreamServer.snapshot()`：获取当前推流端和播放端连接快照。
- `DeclarativeStreamServer.describe()`：根据声明生成推流、拉流、HTTP 播放地址。

## 自定义 UDP 协议形态

UDP 协议可能没有重传机制，所以声明中必须显式描述可靠性策略：

```ts
const declaration = {
  protocols: {
    custom: [{
      protocol: 'livesuite-low-latency-v1',
      transport: { kind: 'udp', port: 25000 },
      framing: { kind: 'datagram', maxFrameBytes: 1200 },
      reliability: {
        mode: 'best-effort',
        lossToleranceRatio: 0.03,
        jitterBufferMs: 30,
        reorderWindowMs: 12,
        dropLatePackets: true,
      },
      publish: {
        direction: 'publish',
      },
      play: {
        direction: 'play',
      },
    }],
  },
};
```

运行时会拒绝 `transport.kind: 'udp'` 同时声明 `reliability.mode: 'reliable'` 的配置，避免把无重传协议误当作可靠流处理。
