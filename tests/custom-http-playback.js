const dgram = require('node:dgram');
const http = require('node:http');
const assert = require('node:assert/strict');
const {
  createHttpPlaybackHeaders,
  createStreamServer,
  LowLatencyUdpProtocol,
  normalizeHttpPlaybackPath,
  registerProtocolAdapter,
} = require('../dist');

function closeServer(server) {
  return new Promise((resolve, reject) => {
    server.close((error) => {
      if (error) reject(error);
      else resolve();
    });
  });
}

function listen(server, port, host) {
  return new Promise((resolve) => server.listen(port, host, resolve));
}

function udpBind(socket, port, host) {
  return new Promise((resolve) => socket.bind(port, host, resolve));
}

function udpSend(port, host, message) {
  const socket = dgram.createSocket('udp4');
  return new Promise((resolve, reject) => {
    socket.send(message, port, host, (error) => {
      socket.close();
      if (error) reject(error);
      else resolve();
    });
  });
}

function httpGet(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => resolve({
        statusCode: response.statusCode,
        headers: response.headers,
        body: Buffer.concat(chunks),
      }));
    }).on('error', reject);
  });
}

class FixtureUdpAdapter {
  constructor(protocol) {
    this.protocol = protocol.protocol;
    this.protocolDeclaration = protocol;
    this.frames = new Map();
    this.udp = dgram.createSocket('udp4');
    this.httpServer = null;
  }

  async start() {
    this.udp.on('message', (message) => {
      const separator = message.indexOf(10);
      if (separator < 0) {
        return;
      }
      const streamPath = message.subarray(0, separator).toString('utf8');
      const frame = message.subarray(separator + 1);
      this.frames.set(streamPath, frame);
    });

    await udpBind(
      this.udp,
      this.protocolDeclaration.transport.port,
      this.protocolDeclaration.transport.bind || '127.0.0.1',
    );

    if (this.protocolDeclaration.httpPlayback && this.protocolDeclaration.httpPlayback.enabled) {
      this.httpServer = http.createServer((request, response) => {
        const streamPath = normalizeHttpPlaybackPath(request.url || '/');
        const frame = this.frames.get(streamPath);
        if (!frame) {
          response.writeHead(404);
          response.end();
          return;
        }
        response.writeHead(200, createHttpPlaybackHeaders());
        response.end(frame);
      });

      await listen(
        this.httpServer,
        this.protocolDeclaration.httpPlayback.port,
        this.protocolDeclaration.httpPlayback.bind || '127.0.0.1',
      );
    }
  }

  async stop() {
    const closing = [];
    closing.push(new Promise((resolve) => this.udp.close(resolve)));
    if (this.httpServer) {
      closing.push(closeServer(this.httpServer));
    }
    await Promise.all(closing);
  }
}

registerProtocolAdapter({
  protocol: 'fixture-udp',
  create(declaration) {
    const protocol = declaration.protocols.custom.find((entry) => entry.protocol === 'fixture-udp');
    return protocol ? new FixtureUdpAdapter(protocol) : null;
  },
});

async function main() {
  const fixtureProtocol = LowLatencyUdpProtocol.declare({
    protocol: 'fixture-udp',
    mediaPort: 29135,
    bind: '127.0.0.1',
    controlPort: 29137,
    httpPlaybackPort: 29136,
    lossToleranceRatio: 0.05,
    jitterBufferMs: 20,
    reorderWindowMs: 0,
    maxLatencyMs: 120,
    publish: true,
  });

  const declaration = {
    protocols: {
      custom: [{
        ...fixtureProtocol,
        shape: {
          ...fixtureProtocol.shape,
          packet: {
            streamIdentity: 'path',
            hasSequence: false,
            hasTimestamp: false,
          },
          media: {
            mode: 'immediate',
            cacheConfig: false,
            cacheLastKeyframe: false,
          },
        },
      }],
    },
  };

  const server = createStreamServer(declaration);
  const description = server.describe('127.0.0.1');
  assert.deepEqual(description.urls.publish, ['fixture-udp://127.0.0.1:29135/{app}/{stream}']);
  assert.deepEqual(description.urls.httpPlayback, ['http://127.0.0.1:29136/{app}/{stream}']);
  assert.equal(description.shapes[0].shape.control.kind, 'tcp');
  assert.equal(description.shapes[0].shape.routing.pathMode, 'arbitrary');

  await server.start();
  try {
    const frame = Buffer.from('fixture-http-playback-frame');
    await udpSend(29135, '127.0.0.1', Buffer.concat([Buffer.from('/z/abc\n'), frame]));

    const response = await httpGet('http://127.0.0.1:29136/z/abc');
    assert.equal(response.statusCode, 200);
    assert.equal(response.headers['content-disposition'], 'inline');
    assert.equal(response.body.toString('utf8'), frame.toString('utf8'));

    const missing = await httpGet('http://127.0.0.1:29136/not/published');
    assert.equal(missing.statusCode, 404);
  } finally {
    await server.stop();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
