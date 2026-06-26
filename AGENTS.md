# AGENTS.md

This file is the operating guide for agents working inside the `@livesuite/stream-server` submodule. Treat it as package-local system context.

## Package Purpose

`@livesuite/stream-server` is a TypeScript declarative media server package for LiveSuite.

It exists to replace Node Media Server completely and to provide reusable protocol declarations for upper services. Do not add `node-media-server`, `better-node-media-server`, or NMS-compatible lifecycle APIs.

The package should let callers:

- import protocol declaration classes;
- declare publish/play protocol shape;
- start the matching stream services;
- keep stream paths dynamic and unrestricted;
- register custom protocol adapters;
- optionally expose HTTP playback for protocols that common tools cannot play directly.

## Commands

Run from this directory:

```powershell
npm run build
npm run test:custom-http
```

After submodule changes, also run the root build:

```powershell
cd ..
npm run build
```

`npm run test:custom-http` builds the package and runs the custom protocol HTTP playback fixture.

## Public API Expectations

The package should expose upper-service friendly imports from `src/index.ts`.

Important exports:

- `createStreamServer()`
- `DeclarativeStreamServer`
- `registerProtocolAdapter()`
- `ProtocolAdapter`
- `ProtocolAdapterContext`
- `ProtocolAdapterFactory`
- `RtmpProtocol`
- `CustomProtocol`
- `LowLatencyUdpProtocol`
- `RtmpProtocolAdapter`
- declaration/event types from `types.ts`
- HTTP helpers such as `createHttpPlaybackHeaders()` and `normalizeHttpPlaybackPath()`

Protocol declaration classes should be the preferred upper-layer interface:

```ts
import {
  createStreamServer,
  LowLatencyUdpProtocol,
  RtmpProtocol,
} from '@livesuite/stream-server';

const server = createStreamServer({
  protocols: {
    rtmp: RtmpProtocol.declare({
      port: 1935,
      publish: true,
      play: true,
    }),
    custom: [
      LowLatencyUdpProtocol.declare({
        protocol: 'lan-live',
        mediaPort: 25000,
        controlPort: 25002,
        httpPlaybackPort: 25001,
        publish: true,
        play: true,
      }),
    ],
  },
});
```

## Event API

Use named event methods:

```ts
server.on('published', (event) => {});
server.off('published', handler);
server.once('error', (event) => {});
```

Do not introduce `onEvent` as the primary API. If a catch-all event stream is ever added, the named `on/off/once` API must remain first-class.

## Protocol Shape Model

Do not treat custom protocol declaration as just protocol name and port. The declaration must describe enough semantics for the service to run.

Required model:

- `transport`: TCP or UDP listener details.
- `framing`: packet/frame boundary expectations.
- `reliability`: reliable, best-effort, selective retransmit, or FEC behavior.
- `shape.routing`: path model and duplicate publisher policy.
- `shape.control`: control/negotiation channel.
- `shape.packet`: fields available in media packets.
- `shape.media`: startup/cache behavior for late subscribers.
- `shape.realtime`: jitter, reorder, latency, and overflow policy.
- optional `httpPlayback`: HTTP outlet for protocols that cannot be played directly.

Use `CustomProtocol.declare()` for fully custom protocols and `LowLatencyUdpProtocol.declare()` for the built-in LAN low-latency UDP preset.

## LAN Low-Latency Scope

The first custom protocol target is trusted LAN low-latency streaming.

Assumptions:

- no encryption by default;
- UDP media transport preferred;
- realtime behavior preferred over perfect delivery;
- dropping old data is usually better than accumulating latency;
- RTMP remains acceptable for public internet or latency-tolerant use cases.

UDP has no native connection state, but this framework must support TCP control negotiation before UDP media starts.

TCP control can:

- establish publish/play sessions;
- assign `sessionId` or `streamId`;
- carry heartbeat and close semantics;
- bind UDP datagrams back to negotiated sessions.

If a UDP protocol has no TCP control channel, packet declarations must still expose enough identity to bind datagrams to streams, such as path identity or session id.

## RTMP Rules

RTMP is built in and implemented natively in TypeScript under `src/rtmp.ts`.

Do not depend on Node Media Server.

RTMP should continue migrating toward the same framework as custom protocols:

- declare through `RtmpProtocol.declare()`;
- describe through `createRtmpProtocolDescription()`;
- expose a common runtime shape;
- honor common routing and publish conflict policies where possible;
- keep RTMP-specific handshake, chunking, AMF, and FLV details inside the RTMP adapter until shared abstractions are ready.

Expected RTMP behavior:

- FFmpeg can push FLV/RTMP streams;
- FFplay can pull RTMP streams;
- dynamic paths work for push and play;
- duplicate publisher behavior follows `shape.routing.publishConflict`;
- HTTP-FLV is optional and only enabled when declared.

Manual test commands:

```powershell
$ffmpegDir = 'D:\feverapps\dwrg2\ffmpeg'
$ffmpeg = Join-Path $ffmpegDir 'ffmpeg.exe'
$ffplay = Join-Path $ffmpegDir 'ffplay.exe'

& $ffmpeg -re -f lavfi -i testsrc=size=1280x720:rate=30 -f lavfi -i sine=frequency=1000 -c:v libx264 -preset veryfast -tune zerolatency -c:a aac -f flv rtmp://localhost:1935/z/abc
& $ffplay rtmp://localhost:1935/z/abc
```

If no real video file is available, use FFmpeg `lavfi` sources such as `testsrc` and `sine`.

## Routing and HTTP Playback

Do not restrict stream paths. The server must allow arbitrary client-declared paths such as:

- `/live/stream`
- `/z/abc`
- any other protocol-expressible path

Do not force suffixes like `.flv` onto HTTP playback URLs.

Use:

```text
http://localhost:25001/z/abc
```

not:

```text
http://localhost:25001/z/abc.flv
```

HTTP playback should avoid browser download behavior. Use `createHttpPlaybackHeaders()`, which includes `Content-Disposition: inline`.

HTTP playback is not required for every protocol. It exists for protocols that cannot be played directly by common tools or browsers.

## Parsing and Regex

Avoid regular expressions where practical, especially in:

- protocol parsing;
- routing;
- packet framing;
- arbitrary network input;
- HTTP path handling.

Prefer structured parsers, explicit byte reads, linear scans, `URL` where appropriate, and simple string operations with clear complexity.

If a regex is necessary:

- keep it small and anchored;
- avoid nested quantifiers and ambiguous backtracking;
- consider worst-case input complexity;
- add a comment explaining why it is safe.

Do not use regex as a protocol parser.

## TypeScript Style

- strict mode;
- CommonJS modules;
- 2-space indentation;
- single quotes;
- semicolons;
- exported APIs should have explicit interfaces/types;
- public declarations in `types.ts` should have concise comments explaining interface purpose.

## Editing Rules

- Keep public API changes documented in `README.md`.
- Keep root docs in `../docs/stream-server.md` aligned when changing declaration APIs.
- Do not silently break upper-layer imports.
- Do not reintroduce NMS.
- Do not add route whitelists.
- Do not make HTTP playback mandatory.
- Do not hide adapter capability behind unexported helpers if upper services need to declare or compose it.
- Prefer linear parsing and clear bounds checks over cleverness.

## Verification

For any TypeScript change in this submodule:

```powershell
npm run test:custom-http
cd ..
npm run build
```

For RTMP behavior changes, manually validate when practical:

- start a server harness or the Electron app;
- push with FFmpeg;
- play with FFplay;
- test an arbitrary path such as `/z/abc`;
- test duplicate publisher behavior if routing changed.

For declaration/API changes:

- update `README.md`;
- update `../docs/stream-server.md`;
- ensure `src/index.ts` exports the intended classes/types/helpers;
- ensure generated `.d.ts` output includes the new API after `npm run build`.
