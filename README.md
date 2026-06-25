# @livesuite/stream-server

LiveSuite 的声明式流服务器接口。业务侧声明协议、端口、推流入口和拉流入口，然后调用 `start()` 即可启动对应协议的服务。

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
        routes: [{ app: 'live', name: 'stream' }],
      },
      play: {
        direction: 'play',
        routes: [{ app: 'live', name: 'stream' }],
      },
    },
    http: {
      enabled: true,
      port: 8000,
      playback: {
        kind: ['flv'],
        routes: [{ app: 'live', name: 'stream' }],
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

声明 `{ app: 'live', name: 'stream' }` 后，默认地址为：

- RTMP 推流：`rtmp://localhost:1935/live/stream`
- RTMP 拉流：`rtmp://localhost:1935/live/stream`
- HTTP-FLV 播放：`http://localhost:8000/live/stream.flv`

可通过 `server.describe(host)` 获取运行时地址列表，并把 `host` 替换为局域网 IP。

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
- `RtmpProtocolDeclaration`：RTMP 端口、推流和拉流能力声明。
- `HttpProtocolDeclaration`：HTTP 播放端口和 HTTP-FLV/WS-FLV 播放入口声明。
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
        routes: [{ app: 'live', name: 'stream' }],
      },
      play: {
        direction: 'play',
        routes: [{ app: 'live', name: 'stream' }],
      },
    }],
  },
};
```

运行时会拒绝 `transport.kind: 'udp'` 同时声明 `reliability.mode: 'reliable'` 的配置，避免把无重传协议误当作可靠流处理。
