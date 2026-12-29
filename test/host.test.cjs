/**
 * Host-half checks that need no running DSH.
 *
 * The export route used to accept only POSIX paths and fall back to folders that
 * do not exist on Windows, so every export failed there. The directory
 * resolution is now a pure function, and this file pins its behaviour.
 */
const assert = require('node:assert/strict');
const os = require('node:os');
const fs = require('node:fs');
const { Readable, Writable } = require('node:stream');
const { EventEmitter } = require('node:events');
const path = require('node:path');

const existsIn = (set) => (dir) => set.includes(dir);

/** Exercise the same NDJSON route the browser uses, with a local model stub. */
async function testChat(handler, llm, defaultModel) {
  const send = async (payload, onFrame) => {
    const request = Readable.from([Buffer.from(JSON.stringify(payload))]);
    request.method = 'POST';
    request.url = '/chat-replica/chat';
    const frames = [];
    const res = Object.assign(new EventEmitter(), {
      writeHead(status, headers) { this.status = status; this.headers = headers; },
      write(line) {
        const frame = JSON.parse(line);
        frames.push(frame);
        if (onFrame) onFrame(frame, this);
      },
      end(body) { this.writableEnded = true; this.body = body && JSON.parse(body); },
    });
    await handler(request, res);
    assert(res.writableEnded, 'chat response ended');
    assert.equal(res.listenerCount('close'), 0, 'chat close listener released');
    return { res, frames };
  };
  const selection = defaultModel.currentSelection;
  const model = selection();
  const messages = [{ role: 'user', text: '你好' }];
  const calls = [];
  llm.stream = async function* (options) {
    calls.push(options);
    yield { type: 'reasoning-delta', text: '思考' };
    if (options.signal.aborted) return;
    yield { type: 'text-delta', text: '你好呀' };
    yield { type: 'usage', usage: { inputTokens: 123, outputTokens: 41 } };
    yield { type: 'finish', reason: { kind: 'stop' } };
  };
  const success = await send({ messages });
  assert.equal(success.res.status, 200);
  assert.match(success.res.headers['content-type'], /ndjson/);
  assert.deepEqual(success.frames.map((frame) => frame.type), ['model', 'context', 'reasoning', 'text', 'usage', 'done']);
  assert.equal(success.frames[0].contextWindow, 128000);
  assert.equal(success.frames[4].usage.outputTokens, 41);
  assert.equal(calls[0].messages[0].content[0].text, '你好');
  await send({ messages }, (frame, res) => {
    if (frame.type === 'reasoning') res.emit('close');
  });
  assert(calls.at(-1).signal.aborted, 'cancelling the response stops generation on the Host');

  defaultModel.currentSelection = () => undefined;
  assert.equal((await send({ messages, model })).res.status, 200, 'a known explicit choice works without a profile default');
  assert.equal((await send({ messages })).res.status, 503, 'a missing selection is reported');
  defaultModel.currentSelection = selection;
  assert.equal((await send(null)).res.status, 400, 'null payload is rejected cleanly');
  assert.equal((await send({ messages: [] })).res.status, 400);
  const tooLarge = await send({ messages: [{ role: 'user', text: 'A'.repeat(4 * 1024 * 1024) }] });
  assert.equal(tooLarge.res.status, 413, 'oversized requests are not misreported as malformed JSON');
  llm.stream = async function* () { throw new Error('model offline'); };
  const failure = await send({ messages });
  assert.equal(failure.frames.at(-2).message, 'model offline');
  assert.equal(failure.frames.at(-1).reason, 'error');
}

/** Exercise audio routes without opening a microphone or calling a service. */
async function testAudio(handler, services) {
  const post = async (name, input, onReady) => {
    const bytes = Buffer.isBuffer(input) ? input : Buffer.from(JSON.stringify(input));
    const request = Readable.from([bytes]);
    request.method = 'POST';
    request.url = '/chat-replica/' + name;
    const chunks = [];
    const response = new Writable({
      write(chunk, encoding, done) { chunks.push(chunk); done(); },
    });
    response.writeHead = (status, headers) => {
      response.status = status;
      response.headers = headers;
      response.headersSent = true;
    };
    if (onReady) onReady(response);
    await handler(request, response);
    return { status: response.status, headers: response.headers, data: Buffer.concat(chunks) };
  };
  const audio = Buffer.alloc(128);
  assert.equal((await post('transcribe', Buffer.alloc(20))).status, 400);
  let signal;
  let received;
  let close;
  services.speechToText = {
    resolve(spec) { return spec; },
    async transcribe(spec, abortSignal) {
      received = spec;
      signal = abortSignal;
      if (close) close();
      return { text: 'synthetic transcript' };
    },
  };
  const transcript = await post('transcribe?lang=en', audio);
  assert.equal(received.language, 'en');
  assert.equal(received.audio.length, audio.length);
  assert.equal(transcript.status, 200);
  assert.equal(JSON.parse(transcript.data).text, 'synthetic transcript');
  const cancelled = await post('transcribe?lang=en', audio, (res) => { close = () => res.emit('close'); });
  assert(signal.aborted, 'closing the response cancels an in-progress speech provider');
  assert.equal(cancelled.status, undefined, 'no late transcript is written after disconnect');
  delete services.speechToText;

  assert.equal((await post('tts', null)).status, 400);
  assert.equal((await post('tts', { text: ' ' })).status, 400);
  const missing = await post('tts', { text: 'hello' });
  assert.equal(missing.status, 503);
  assert.equal(JSON.parse(missing.data).error, 'no-key');
  const fetch = globalThis.fetch;
  const requests = [];
  const pcm = Buffer.from([0, 0, 10, 0]);
  services.credentials = { resolve: async () => ({ value: 'test-only' }) };
  try {
    globalThis.fetch = async (url, init) => {
      requests.push(JSON.parse(init.body));
      return new Response(pcm, { headers: { 'content-type': 'audio/pcm' } });
    };
    const played = await post('tts', { text: ' hello ', voice: 'tide' });
    assert.equal(played.status, 200);
    assert.equal(played.headers['x-sample-rate'], '24000');
    assert.deepEqual(played.data, pcm);
    assert.deepEqual(requests[0], { text: 'hello', voice_id: 'tide', format: 'pcm', filter_markdown: true });
    await post('tts', { text: 'fallback', voice: 'unknown' });
    assert.equal(requests[1].voice_id, 'stella');
    const abandoned = await post('tts', { text: 'cancel' }, (res) => {
      services.credentials.resolve = async () => { res.emit('close'); return { value: 'test-only' }; };
    });
    assert.equal(requests.length, 2, 'closing during setup never starts an obsolete synthesis request');
    assert.equal(abandoned.status, undefined);
  } finally {
    globalThis.fetch = fetch;
    delete services.credentials;
  }
  console.log('PASS: Host read-aloud, transcription and cancellation with isolated providers');
}

async function main() {
  const host = await import('../index.js');
  assert.equal(typeof host.apply, 'function', 'the Host half still exports apply()');
  assert.equal(typeof host.exportCandidates, 'function', 'exportCandidates is exported');

  // An existing absolute directory requested by the page wins.
  const requested = path.resolve(path.sep + 'tmp', 'dsh-export');
  assert.equal(
    host.exportCandidates(requested, existsIn([requested]))[0],
    requested,
    'an existing requested folder is used first',
  );

  // A missing (or stale) requested directory is skipped, never created blindly.
  const missing = host.exportCandidates(requested, existsIn([]));
  assert.ok(!missing.includes(requested), 'a missing requested folder is skipped');
  assert.ok(
    missing.includes(path.join(os.homedir(), 'Downloads')),
    'the platform Downloads folder is a fallback',
  );

  // An empty request means "let the Host choose".
  const auto = host.exportCandidates('', existsIn([]));
  assert.ok(!auto.includes(''), 'an empty request never becomes a directory');
  assert.ok(auto.length >= 2, 'there are fallbacks to try');

  // The Android layout participates only where it really exists.
  const android = host.exportCandidates('', existsIn(['/sdcard/Download']));
  assert.equal(android[0], '/sdcard/Download', 'the Android download folder leads where it exists');

  // Windows drive paths must be honoured on win32.
  if (process.platform === 'win32') {
    const windows = 'C:\\Users\\dsh\\Downloads';
    assert.equal(
      host.exportCandidates(windows, existsIn([windows]))[0],
      windows,
      'Windows drive paths are honoured',
    );
  }

  // End-to-end: one conversation through the real export route into a temp dir.
  const fakeLlm = {
    listProviders: () => [
      { id: 'deepseek', name: 'DeepSeek' },
      { id: 'broken', name: 'Broken' },
    ],
    listModels: async (provider) => {
      if (provider === 'broken') throw new Error('no catalog');
      return [{ id: provider + '-chat', name: 'DeepSeek Chat' }];
    },
    resolveModelInfo: async (provider, model) => {
      if (provider === 'deepseek' && model === 'deepseek-chat') {
        return { provider, id: model, name: 'DeepSeek Chat', context: { contextWindow: 128000 } };
      }
      throw new Error('unknown model');
    },
  };
  const fakeDefaultModel = {
    currentSelection: () => ({ provider: 'deepseek', model: 'deepseek-chat' }),
  };
  const routes = [];
  const services = {};
  host.apply({
    effect: (factory) => {
      factory();
    },
    webServer: {
      register: (route) => {
        routes.push(route);
        return () => {};
      },
    },
    get: (name) => {
      if (name === 'llm') return fakeLlm;
      if (name === 'agentDefaultModel') return fakeDefaultModel;
      return services[name];
    },
  });
  assert.equal(routes.length, 1, 'the export route is registered');
  await testChat(routes[0].handler, fakeLlm, fakeDefaultModel);
  await testAudio(routes[0].handler, services);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-export-'));
  process.env.DSH_HOME = dir; // Keep the export log out of any installed profile.
  const thread = {
    title: '单条导出',
    updatedAt: 1700000000000,
    pinnedAt: 1700000000500,
    messages: [
      { role: 'user', text: '你好', at: 1700000000001 },
      {
        role: 'assistant', text: '你好呀', at: 1700000000002,
        usage: { inputTokens: 1000, cacheReadTokens: 200, outputTokens: 356 },
        reasoning: '思考记录', elapsed: 3750, ttft: 700, contextWindow: 128000,
        context: { system: 25, messages: 360, tools: 0, extra: 'ignore' },
      },
    ],
  };
  const request = Readable.from([
    Buffer.from(JSON.stringify({ dir, threads: [thread] }), 'utf8'),
  ]);
  request.method = 'POST';
  request.url = '/chat-replica/export';
  const response = {
    writableEnded: false,
    statusCode: 0,
    body: '',
    writeHead(status, headers) {
      this.statusCode = status;
      this.headers = headers;
    },
    end(payload) {
      this.writableEnded = true;
      this.body = String(payload ?? '');
    },
  };
  await routes[0].handler(request, response);

  assert.equal(response.statusCode, 200, 'the export route answers 200: ' + response.body);
  const result = JSON.parse(response.body);
  assert.equal(result.count, 1, 'one conversation was exported');
  assert.ok(result.path.startsWith(dir), 'the file lands in the requested folder');
  assert.ok(fs.existsSync(result.path), 'the exported file exists');

  const saved = JSON.parse(fs.readFileSync(result.path, 'utf8'));
  assert.equal(saved.threads.length, 1, 'the file holds one conversation');
  assert.equal(saved.threads[0].pinnedAt, 1700000000500, 'the pin state survives the export');
  assert.equal(saved.threads[0].messages[0].at, 1700000000001, 'message timestamps survive the export');
  assert.equal(saved.threads[0].messages[1].usage.outputTokens, 356, 'token usage survives the JSON export');
  assert.equal(saved.threads[0].messages[1].usage.cacheReadTokens, 200, 'cache counters survive the JSON export');
  const answer = saved.threads[0].messages[1];
  assert.equal(answer.elapsed, 3750);
  assert.equal(answer.ttft, 700);
  assert.equal(answer.reasoning, '思考记录');
  assert.equal(answer.contextWindow, 128000);
  assert.deepEqual(answer.context, { system: 25, messages: 360, tools: 0 });

  // The same route can write a Markdown reading copy instead of JSON.
  const markdownRequest = Readable.from([
    Buffer.from(JSON.stringify({ dir, threads: [thread], format: 'markdown' }), 'utf8'),
  ]);
  markdownRequest.method = 'POST';
  markdownRequest.url = '/chat-replica/export';
  const markdownResponse = {
    writableEnded: false,
    writeHead(status, headers) {
      this.statusCode = status;
      this.headers = headers;
    },
    end(payload) {
      this.writableEnded = true;
      this.body = String(payload ?? '');
    },
  };
  await routes[0].handler(markdownRequest, markdownResponse);
  assert.equal(markdownResponse.statusCode, 200, 'the markdown export answers 200: ' + markdownResponse.body);
  const markdownResult = JSON.parse(markdownResponse.body);
  assert.ok(markdownResult.path.endsWith('.md'), 'the markdown export uses a .md file');
  assert.ok(markdownResult.path.startsWith(dir), 'the markdown file lands beside the JSON one');
  const markdown = fs.readFileSync(markdownResult.path, 'utf8');
  assert.ok(markdown.startsWith('# 单条导出'), 'the markdown starts with the conversation title');
  assert.ok(markdown.includes('## 用户'), 'the markdown has a user section');
  assert.ok(markdown.includes('## 助手'), 'the markdown has an assistant section');
  assert.ok(markdown.includes('你好呀'), 'the markdown keeps the assistant text');
  assert.ok(markdown.includes('用量：'), 'the markdown records token usage');
  assert.ok(markdown.includes('↓ 356'), 'the usage line carries the output count');
  assert.ok(markdown.includes('缓存命中 17%'), 'the usage line carries the cache-hit share');

  // The display-only token estimator mirrors the page heuristic.
  assert.equal(host.estimateTokens('你好'), 2, 'CJK characters count one token each');
  assert.equal(host.estimateTokens('hello'), 2, 'ASCII counts a quarter token per character');
  assert.equal(host.estimateTokens(''), 0, 'empty text has no tokens');

  fs.rmSync(dir, { recursive: true, force: true });

  // The folder shortcuts come from the Host and only list existing directories.
  const pathsResponse = {
    writableEnded: false,
    writeHead(status, headers) {
      this.statusCode = status;
      this.headers = headers;
    },
    end(payload) {
      this.writableEnded = true;
      this.body = String(payload ?? '');
    },
  };
  const pathsRequest = { method: 'GET', url: '/chat-replica/paths' };
  await routes[0].handler(pathsRequest, pathsResponse);
  assert.equal(pathsResponse.statusCode, 200, 'the paths route answers 200');
  const pathsBody = JSON.parse(pathsResponse.body);
  assert.ok(Array.isArray(pathsBody.dirs), 'the paths route returns a dirs array');
  for (const entry of pathsBody.dirs) {
    assert.ok(fs.existsSync(entry.path), 'a returned shortcut exists: ' + entry.path);
  }

  // The model catalog skips providers without a readable catalog.
  const modelsResponse = {
    writableEnded: false,
    writeHead(status, headers) {
      this.statusCode = status;
      this.headers = headers;
    },
    end(payload) {
      this.writableEnded = true;
      this.body = String(payload ?? '');
    },
  };
  await routes[0].handler({ method: 'GET', url: '/chat-replica/models' }, modelsResponse);
  assert.equal(modelsResponse.statusCode, 200, 'the models route answers 200');
  const catalog = JSON.parse(modelsResponse.body);
  assert.equal(catalog.providers.length, 1, 'only providers with a readable catalog are listed');
  assert.equal(catalog.providers[0].models[0].name, 'DeepSeek Chat', 'model names are listed');
  assert.equal(catalog.current.model, 'deepseek-chat', 'the current selection is reported');
  assert.equal(catalog.current.contextWindow, 128000, 'the current route reports its context window');

  // An explicit selection wins only when the provider knows that model.
  assert.deepEqual(
    await host.resolveRequestSelection(fakeLlm, { provider: 'deepseek', model: 'deepseek-chat' }, { provider: 'x', model: 'y' }),
    { provider: 'deepseek', model: 'deepseek-chat' },
    'a known selection is used',
  );
  assert.deepEqual(
    await host.resolveRequestSelection(fakeLlm, { provider: 'deepseek', model: 'nope' }, { provider: 'x', model: 'y' }),
    { provider: 'x', model: 'y' },
    'an unknown model falls back to the default',
  );
  assert.deepEqual(
    await host.resolveRequestSelection(fakeLlm, null, { provider: 'x', model: 'y' }),
    { provider: 'x', model: 'y' },
    'no selection falls back to the default',
  );

  // The official-format export route writes the page-built archive.
  const officialDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-official-'));
  process.env.DSH_HOME = officialDir;
  const officialZip = Buffer.from([0x50, 0x4b, 0x05, 0x06, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  const officialRequest = Readable.from([officialZip]);
  officialRequest.method = 'POST';
  officialRequest.url = '/chat-replica/export-official?dir=' + encodeURIComponent(officialDir);
  const officialResponse = {
    writableEnded: false,
    writeHead(status, headers) {
      this.statusCode = status;
      this.headers = headers;
    },
    end(payload) {
      this.writableEnded = true;
      this.body = String(payload ?? '');
    },
  };
  await routes[0].handler(officialRequest, officialResponse);
  assert.equal(officialResponse.statusCode, 200, 'the official export answers 200: ' + officialResponse.body);
  const officialResult = JSON.parse(officialResponse.body);
  assert.ok(
    /deepseek_data-\d{4}-\d{2}-\d{2}\.zip$/.test(officialResult.path),
    'the archive is named like the official export',
  );
  assert.ok(fs.existsSync(officialResult.path), 'the official archive is written');
  const secondCopies = await Promise.all(['second', 'third'].map(async (comment) => {
    const bytes = Buffer.concat([officialZip, Buffer.from(comment)]);
    bytes.writeUInt16LE(comment.length, 20);
    const req = Readable.from([bytes]);
    req.method = 'POST';
    req.url = officialRequest.url;
    const res = { ...officialResponse, writableEnded: false, body: '' };
    await routes[0].handler(req, res);
    assert.equal(res.statusCode, 200, 'concurrent export succeeds');
    const saved = JSON.parse(res.body);
    assert.equal(saved.path, path.join(officialDir, saved.name), 'response uses the actual path and name');
    assert.deepEqual(fs.readFileSync(saved.path), bytes, 'each export keeps its own bytes');
    return saved.path;
  }));
  assert.equal(new Set([officialResult.path, ...secondCopies]).size, 3, 'same-day ZIP exports get unique names');
  assert.deepEqual(fs.readFileSync(officialResult.path), officialZip, 'the first backup was never overwritten');
  fs.rmSync(officialDir, { recursive: true, force: true });

  // The update check degrades to `{ ok: false }` on any failure.
  const release = await host.checkLatestRelease(async () => ({
    ok: true,
    json: async () => ({ tag_name: 'v9.9.9', html_url: 'https://example.test/release' }),
  }));
  assert.equal(release.ok, true, 'a reachable release is reported');
  assert.equal(release.version, '9.9.9', 'the v prefix is stripped');
  assert.equal(release.url, 'https://example.test/release', 'the release page URL is passed through');
  assert.deepEqual(
    await host.checkLatestRelease(async () => ({ ok: false })),
    { ok: false },
    'an HTTP failure is reported as a failed check',
  );
  assert.deepEqual(
    await host.checkLatestRelease(async () => {
      throw new Error('offline');
    }),
    { ok: false },
    'a network error is reported as a failed check',
  );

  console.log('PASS: Host streaming, cancellation, models, backup formats, collision handling and directory resolution');
}

main().catch((error) => {
  console.error('FAIL: Host checks');
  console.error(error && error.stack ? error.stack : error);
  process.exitCode = 1;
});
