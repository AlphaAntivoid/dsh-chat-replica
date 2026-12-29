/**
 * Headless render test for the plugin's browser bundle (client.js).
 *
 * The bundle is a browser module that calls window.__ModuleLoader__.load and
 * uses a small React subset, so this script provides a minimal hook runtime,
 * a fake DOM, and a fake Cordis context, then drives real click handlers.
 */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const FILE = process.env.PLUGIN_FILE || path.join(__dirname, '..', 'client.js');
const SOURCE = fs.readFileSync(FILE, 'utf8');

/* ------------------------------------------------------------- React subset */

let instances = new Map();
let domCache = new Map();
let classInstances = new Map();
let currentInst = null;
let renderRoot = null;
let dirty = false;
let rendering = false;

function sameDeps(a, b) {
  if (a === undefined || a === null || b === undefined || b === null) return false;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (!Object.is(a[i], b[i])) return false;
  return true;
}

/** Minimal class-component base, enough for an error boundary under test. */
class Component {
  constructor(props) {
    this.props = props || {};
    this.state = {};
  }
  setState(partial) {
    const next = typeof partial === 'function' ? partial(this.state, this.props) : partial;
    this.state = Object.assign({}, this.state, next || {});
    dirty = true;
    if (!rendering) rerender();
  }
}
Component.prototype.isReactComponent = {};

const React = {
  Component,
  createElement(type, props, ...children) {
    const flat = [];
    const push = (child) => {
      if (Array.isArray(child)) child.forEach(push);
      else if (child !== undefined) flat.push(child);
    };
    children.forEach(push);
    const next = props ? Object.assign({}, props) : {};
    if (flat.length === 1) next.children = flat[0];
    else if (flat.length > 1) next.children = flat;
    return { type, props: next };
  },
  useState(init) {
    const inst = currentInst;
    const index = inst.index++;
    if (!(index in inst.hooks)) inst.hooks[index] = typeof init === 'function' ? init() : init;
    const setter = (value) => {
      const next = typeof value === 'function' ? value(inst.hooks[index]) : value;
      if (Object.is(next, inst.hooks[index])) return;
      inst.hooks[index] = next;
      dirty = true;
      if (!rendering) rerender();
    };
    return [inst.hooks[index], setter];
  },
  useEffect(fn, deps) {
    const inst = currentInst;
    const index = inst.index++;
    const prev = inst.effects[index];
    if (!prev || !sameDeps(prev.deps, deps)) inst.pending.push({ index, fn, deps });
  },
  useMemo(fn, deps) {
    const inst = currentInst;
    const index = inst.index++;
    const prev = inst.memos[index];
    if (!prev || !sameDeps(prev.deps, deps)) inst.memos[index] = { value: fn(), deps };
    return inst.memos[index].value;
  },
  useCallback(fn, deps) {
    return React.useMemo(() => fn, deps);
  },
  useRef(init) {
    const inst = currentInst;
    const index = inst.index++;
    if (!(index in inst.hooks)) inst.hooks[index] = { current: init === undefined ? null : init };
    return inst.hooks[index];
  },
};

/* ------------------------------------------------------------------ fake DOM */

const pageDom = {
  style: {},
  className: 'cd-page',
  scrollHeight: 900,
  scrollTop: 0,
  focus() {},
  select() {},
  closest() {
    return pageDom;
  },
  getBoundingClientRect() {
    return { left: 0, top: 0, right: 1280, bottom: 900, width: 1280, height: 900 };
  },
  contains() {
    return false;
  },
};

function makeDom(element) {
  const dom = {
    element,
    style: {},
    className: typeof element.props.className === 'string' ? element.props.className : '',
    scrollHeight: 120,
    scrollTop: 0,
    focused: false,
    selected: false,
    focus() {
      dom.focused = true;
    },
    select() {
      dom.selected = true;
    },
    closest(selector) {
      if (selector !== '.cd-page') return null;
      return pageDom;
    },
    getBoundingClientRect() {
      return { left: 12, top: 240, right: 249, bottom: 280, width: 237, height: 40 };
    },
    contains() {
      return false;
    },
  };
  return dom;
}

/* --------------------------------------------------------------- render core */

function renderTree(node, pathKey) {
  if (node === null || node === undefined || typeof node === 'boolean') return null;
  if (typeof node === 'string' || typeof node === 'number') return { kind: 'text', text: String(node) };
  if (Array.isArray(node)) {
    return node.map((child, index) => renderTree(child, pathKey + '/' + index)).filter(Boolean);
  }
  const type = node.type;
  if (typeof type === 'function') {
    if (type.prototype && type.prototype.isReactComponent) {
      const classKey = pathKey + ':' + (type.name || 'class');
      let instance = classInstances.get(classKey);
      if (!instance) {
        instance = new type(node.props);
        classInstances.set(classKey, instance);
      } else {
        instance.props = node.props;
      }
      const previousInst = currentInst;
      currentInst = null;
      let output;
      try {
        output = instance.render();
      } finally {
        currentInst = previousInst;
      }
      return renderTree(output, classKey);
    }
    const key = pathKey + ':' + (type.name || 'anon');
    let inst = instances.get(key);
    if (!inst) {
      inst = { hooks: [], effects: [], memos: [], index: 0, pending: [], key };
      instances.set(key, inst);
    }
    const previous = currentInst;
    currentInst = inst;
    inst.index = 0;
    let output;
    try {
      output = type(node.props);
    } finally {
      currentInst = previous;
    }
    return renderTree(output, key);
  }
  const children = node.props.children === undefined ? [] : renderTree(node.props.children, pathKey + '/c');
  const list = Array.isArray(children) ? children : children ? [children] : [];
  const element = { kind: 'host', type, props: node.props, children: list };
  // DOM nodes keep identity across renders, like the real reconciler.
  let dom = domCache.get(pathKey);
  if (!dom) {
    dom = makeDom(element);
    domCache.set(pathKey, dom);
  }
  dom.element = element;
  dom.className = typeof node.props.className === 'string' ? node.props.className : '';
  element.dom = dom;
  if (typeof node.props.ref === 'function') node.props.ref(dom);
  else if (node.props.ref) node.props.ref.current = dom;
  return element;
}

function commitEffects() {
  for (const inst of instances.values()) {
    if (!inst.pending || inst.pending.length === 0) continue;
    const pending = inst.pending;
    inst.pending = [];
    for (const job of pending) {
      const prev = inst.effects[job.index];
      if (prev && typeof prev.cleanup === 'function') {
        try {
          prev.cleanup();
        } catch (error) {
          /* cleanup failures must not hide the render result */
        }
      }
      const cleanup = job.fn();
      inst.effects[job.index] = { deps: job.deps, cleanup };
    }
  }
}

function rerender() {
  if (!renderRoot) throw new Error('nothing mounted');
  rendering = true;
  try {
    let tree = null;
    let guard = 0;
    do {
      dirty = false;
      for (const inst of instances.values()) inst.pending = [];
      tree = renderTree(renderRoot.element, 'root');
      commitEffects();
      guard += 1;
    } while (dirty && guard < 60);
    if (dirty) throw new Error('render did not settle (possible state loop)');
    return tree;
  } finally {
    rendering = false;
  }
}

/* ------------------------------------------------------------- tree utilities */

function walk(node, visit) {
  if (!node) return;
  if (Array.isArray(node)) {
    node.forEach((child) => walk(child, visit));
    return;
  }
  visit(node);
  if (node.children) node.children.forEach((child) => walk(child, visit));
}

function collect(tree, predicate) {
  const out = [];
  walk(tree, (node) => {
    if (predicate(node)) out.push(node);
  });
  return out;
}

function hasClass(node, name) {
  return (
    node.kind === 'host' &&
    typeof node.props.className === 'string' &&
    node.props.className.split(/\s+/).indexOf(name) >= 0
  );
}

const byClass = (tree, name) => collect(tree, (node) => hasClass(node, name));

function textOf(node) {
  let text = '';
  walk(node, (child) => {
    if (child.kind === 'text') text += child.text;
  });
  return text;
}

function findByText(tree, text) {
  return collect(tree, (node) => node.kind === 'host' && textOf(node).trim() === text);
}

function click(node, extra) {
  if (!node.props.onClick) throw new Error('no onClick on <' + node.type + '>');
  node.props.onClick(
    Object.assign(
      {
        preventDefault() {},
        stopPropagation() {},
        currentTarget: node.dom,
        target: node.dom,
      },
      extra || {},
    ),
  );
}

/* ------------------------------------------------------------------- mounting */

let documentListeners = new Map();

function makeDocument() {
  documentListeners = new Map();
  return {
    visibilityState: 'visible',
    addEventListener(name, handler) {
      if (!documentListeners.has(name)) documentListeners.set(name, []);
      documentListeners.get(name).push(handler);
    },
    removeEventListener(name, handler) {
      const list = documentListeners.get(name) || [];
      const index = list.indexOf(handler);
      if (index >= 0) list.splice(index, 1);
    },
  };
}

function emitDocument(name, event) {
  (documentListeners.get(name) || []).slice().forEach((handler) => handler(event));
}

function mount(storageSeed, options) {
  instances = new Map();
  domCache = new Map();
  classInstances = new Map();
  currentInst = null;
  renderRoot = null;
  dirty = false;
  rendering = false;

  const failWrites = Boolean(options && options.failWrites);
  const timerDelays = [];
  const storage = new Map(Object.entries(storageSeed || {}));
  const localStorage = {
    getItem(key) {
      return storage.has(key) ? storage.get(key) : null;
    },
    setItem(key, value) {
      if (failWrites) throw new Error('QuotaExceededError');
      storage.set(key, String(value));
    },
    removeItem(key) {
      storage.delete(key);
    },
  };

  let captured = null;
  const windowListeners = new Map();
  const window = {
    __ModuleLoader__: {
      load(definition) {
        captured = definition;
      },
    },
    localStorage,
    innerWidth: 1280,
    innerHeight: 900,
    matchMedia() {
      return { matches: true, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} };
    },
    addEventListener(name, handler) {
      windowListeners.set(name, (windowListeners.get(name) || []).concat([handler]));
    },
    removeEventListener(name, handler) {
      windowListeners.set(name, (windowListeners.get(name) || []).filter((item) => item !== handler));
    },
    AudioContext: options?.AudioContext,
  };
  const sandbox = {
    window,
    document: makeDocument(),
    console,
    setTimeout: (fn, ms) => {
      timerDelays.push(ms);
      return setTimeout(fn, ms);
    },
    clearTimeout,
    fetch: options && typeof options.fetch === 'function'
      ? (...args) => options.fetch(...args)
      : async () => ({ ok: true, json: async () => ({}), text: async () => '{}' }),
    Blob,
    AbortController,
    TextDecoder,
    TextEncoder,
    URL,
    navigator: options?.navigator || {},
    indexedDB: options?.indexedDB,
    Date: options?.Date || Date,
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  // Match module execution, including errors for accidentally undeclared variables.
  vm.runInContext("'use strict';\n" + SOURCE, sandbox, { filename: FILE });
  if (!captured) throw new Error('module loader was never called');

  const plugin = captured.factory((id) => {
    if (id === 'react') return React;
    throw new Error('unexpected module request: ' + id);
  });
  if (typeof plugin.apply !== 'function') throw new Error('plugin has no apply()');

  const registered = new Map();
  const ctx = {
    locale: {
      register: () => () => {},
      bind: () => (key) => key,
    },
    slots: {
      inject: (name, factory) => factory(),
      register: (meta, component) => {
        registered.set((meta.name || '') + '|' + (meta.key || meta.id || ''), component);
        return () => {};
      },
    },
    get: () => null,
    effect: (fn) => {
      const result = fn();
      return typeof result === 'function' ? result : () => {};
    },
  };
  plugin.apply(ctx);

  return {
    registered,
    locale: options?.locale ? { getSnapshot: () => ({ active: options.locale }), subscribe: () => () => {} } : null,
    storage,
    timerDelays,
    /** Dispatch a window-level event, e.g. the Ctrl+F / Escape listeners. */
    emitWindow(name, event) {
      (windowListeners.get(name) || []).slice().forEach((handler) => handler(event));
    },
  };
}

function renderPanel(session) {
  const ChatReplica = session.registered.get('main|deepseek-chat-ui');
  if (!ChatReplica) throw new Error('main panel was not registered');
  renderRoot = {
    element: React.createElement(ChatReplica, {
      getTheme: () => null,
      getLocale: () => session.locale,
      getWorkspace: () => null,
    }),
  };
  return rerender();
}

/** Run every mounted effect cleanup, like switching away from the panel. */
function unmount() {
  for (const inst of instances.values()) {
    for (const effect of inst.effects) {
      if (effect && typeof effect.cleanup === 'function') {
        try {
          effect.cleanup();
        } catch (error) {
          /* an unmount cleanup failure must not mask the assertion */
        }
      }
    }
  }
  renderRoot = null;
}

function snapshot(session) {
  const storage = {};
  session.storage.forEach((value, key) => {
    storage[key] = value;
  });
  return storage;
}

/* --------------------------------------------------------------------- tests */

let checks = 0;
function assert(condition, message) {
  checks += 1;
  if (!condition) throw new Error('ASSERT FAILED: ' + message);
}

function itemTitles(tree) {
  return byClass(tree, 'cd-item').map((item) => textOf(byClass(item, 'cd-item-title')[0]).trim());
}

function groupHeaders(tree) {
  return byClass(tree, 'cd-section-header').map((node) => textOf(node).trim());
}

function menuItems(tree) {
  return byClass(tree, 'cd-session-menu-item');
}

function storedThreads(storage) {
  const raw = storage.get('deepseek-chat-ui.threads.v1');
  return raw ? JSON.parse(raw) : null;
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const settle = () => new Promise((resolve) => setImmediate(resolve));

function sendText(text) {
  byClass(rerender(), 'cd-ta')[0].props.onChange({ target: { value: text } });
  click(byClass(rerender(), 'cd-send')[0]);
}

function savedSession(session) {
  session.emitWindow('pagehide', {});
  return storedThreads(session.storage).find((item) => item.id === session.storage.get('deepseek-chat-ui.active.v1'));
}

/** Feed real UTF-8 chunks through the client reader, without a model or network. */
function streamResponse(...chunks) {
  const stream = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
      controller.close();
    },
  });
  return { ok: true, body: stream };
}

function chatFetch(chat) {
  return async (url, init) => {
    if (url === '/chat-replica/chat') return chat(JSON.parse(init.body), init.signal);
    return { ok: true, json: async () => ({}) };
  };
}

/** Build a minimal stored-entry ZIP so the official-export importer can be tested. */
function makeStoredZip(entries) {
  const encoder = new TextEncoder();
  const parts = [];
  const central = [];
  let offset = 0;
  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const data = entry.bytes !== undefined ? new Uint8Array(entry.bytes) : encoder.encode(entry.text || '');
    const local = new Uint8Array(30 + nameBytes.length);
    const localView = new DataView(local.buffer);
    localView.setUint32(0, 0x04034b50, true);
    localView.setUint16(4, 20, true);
    localView.setUint16(6, 0x0800, true);
    localView.setUint32(18, data.length, true);
    localView.setUint32(22, data.length, true);
    localView.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    parts.push(local, data);

    const record = new Uint8Array(46 + nameBytes.length);
    const recordView = new DataView(record.buffer);
    recordView.setUint32(0, 0x02014b50, true);
    recordView.setUint16(4, 20, true);
    recordView.setUint16(6, 20, true);
    recordView.setUint16(8, 0x0800, true);
    recordView.setUint16(10, 0, true);
    recordView.setUint32(20, data.length, true);
    recordView.setUint32(24, data.length, true);
    recordView.setUint16(28, nameBytes.length, true);
    recordView.setUint32(42, offset, true);
    record.set(nameBytes, 46);
    central.push(record);
    offset += local.length + data.length;
  }
  const centralSize = central.reduce((sum, record) => sum + record.length, 0);
  const eocd = new Uint8Array(22);
  const eocdView = new DataView(eocd.buffer);
  eocdView.setUint32(0, 0x06054b50, true);
  eocdView.setUint16(8, entries.length, true);
  eocdView.setUint16(10, entries.length, true);
  eocdView.setUint32(12, centralSize, true);
  eocdView.setUint32(16, offset, true);
  const total = new Uint8Array(offset + centralSize + 22);
  let cursor = 0;
  for (const part of parts.concat(central)) {
    total.set(part, cursor);
    cursor += part.length;
  }
  total.set(eocd, cursor);
  return total.buffer;
}

async function testTurns() {
  // A multibyte character can straddle packets. The final line need not end in LF.
  {
    const speech = [];
    const data = Buffer.from('{"type":"reasoning","text":"分析"}\r\n{"type":"text","text":"你好"}\n');
    const split = data.indexOf('你') + 1;
    const session = mount({ 'deepseek-chat-ui.tts.v1': '{"auto":true}' }, {
      AudioContext: class {
        currentTime = 0;
        createBuffer() { return { duration: 1 / 24000, copyToChannel() {} }; }
        createBufferSource() { return { connect() {}, start() {} }; }
        close() { this.state = 'closed'; }
      },
      fetch: async (url, init) => {
        if (url === '/chat-replica/tts') {
          speech.push(JSON.parse(init.body).text);
          return streamResponse(Uint8Array.of(0, 0));
        }
        if (url === '/chat-replica/chat') {
          return streamResponse(data.subarray(0, split), data.subarray(split),
            '{"type":"text","text":"！"}\n{"type":"usage","usage":{"outputTokens":3}}\n{"type":"done"}');
        }
        return { ok: true, json: async () => ({}) };
      },
    });
    renderPanel(session);
    sendText('请回答');
    await settle();
    const answer = savedSession(session).messages.at(-1);
    assert(!answer.error, 'a successful stream never produces an error: ' + answer.error);
    assert(answer.text === '你好！' && answer.reasoning === '分析', 'split UTF-8 and reasoning are preserved');
    assert(answer.usage.outputTokens === 3, 'the usage frame survives');
    assert(speech.length === 1 && speech[0] === '你好！', 'auto-read speaks exactly the completed answer');
    assert(!byClass(rerender(), 'cd-toast').length, 'a valid read-aloud response does not produce an error toast');
    unmount();
  }

  {
    const session = mount({}, {
      fetch: chatFetch(() => streamResponse('{"type":"text","text":"部分内容"}\n{"type":"error","message":"连接中断"}')),
    });
    renderPanel(session);
    sendText('出错');
    await settle();
    const answer = savedSession(session).messages.at(-1);
    assert(answer.text === '部分内容' && answer.error === '连接中断', 'a final error without LF keeps partial text');
    assert(byClass(rerender(), 'cd-retry').length === 1, 'an interrupted turn can be retried');
    unmount();
  }

  {
    const calls = [];
    const session = mount({}, {
      fetch: chatFetch((payload, signal) => new Promise((resolve) => calls.push({ resolve, signal }))),
    });
    renderPanel(session);
    sendText('旧请求');
    await settle();
    click(byClass(rerender(), 'cd-send')[0]);
    sendText('新请求');
    await settle();
    assert(calls.length === 2 && calls[0].signal.aborted, 'stop allows a new request before the old fetch settles');
    calls[0].resolve(streamResponse('{"type":"text","text":"过期响应"}\n{"type":"done"}\n'));
    await settle();
    const messages = savedSession(session).messages;
    assert(messages[1].stopped && !messages[1].text, 'late data does not revive an aborted answer');
    assert(byClass(rerender(), 'cd-send')[0].props.title === '停止生成', 'late cleanup keeps the new stop button');
    click(byClass(rerender(), 'cd-send')[0]);
    assert(calls[1].signal.aborted, 'stop still reaches the current request');
    calls[1].resolve(streamResponse());
    await settle();
    unmount();
  }
  console.log('PASS: streaming, auto-read, error frames and rapid stop/resend');

  {
    const session = mount({}, {
      fetch: chatFetch(() => ({ ok: false, status: 503, json: async () => ({ error: 'model-unavailable' }) })),
    });
    renderPanel(session);
    sendText('尚未配置模型');
    await settle();
    assert(textOf(byClass(rerender(), 'cd-error')[0]).includes('选择可用模型'), 'missing models prompt a concrete next step');
    unmount();
  }

  // An earlier answer has its own usage and prompt. Retrying it must not cut
  // later questions out of the original conversation.
  for (const failed of [false, true]) {
    const requests = [];
    const source = {
      id: 'original', title: '多轮测试', updatedAt: 1700000000000, pinnedAt: 1700000000000,
      messages: [
        { id: 'q1', role: 'user', text: '第一问' },
        { id: 'a1', role: 'assistant', text: '第一答', usage: { inputTokens: 123, outputTokens: 45 },
          ...(failed ? { error: '中断' } : {}) },
        { id: 'q2', role: 'user', text: '第二问' },
        { id: 'a2', role: 'assistant', text: '第二答', usage: { inputTokens: 720, outputTokens: 78 } },
      ],
    };
    const session = mount({
      'deepseek-chat-ui.threads.v1': JSON.stringify([source]),
      'deepseek-chat-ui.active.v1': source.id,
      'deepseek-chat-ui.context-window.v1': '1000',
    }, {
      fetch: chatFetch((payload) => {
        requests.push(payload);
        return streamResponse('{"type":"text","text":"新版回答"}\n{"type":"done"}\n');
      }),
    });
    let tree = renderPanel(session);
    click(byClass(tree, 'cd-turn-usage')[0]);
    const panel = textOf(byClass(rerender(), 'cd-usage-panel')[0]);
    assert(panel.includes('123') && panel.includes('45') && !panel.includes('720'), 'the clicked turn owns its panel: ' + panel);
    session.emitWindow('keydown', { key: 'Escape' });
    tree = rerender();
    assert(byClass(tree, 'cd-meter')[0]?.props.title?.includes('80%'), 'context still follows the latest turn');
    const first = byClass(tree, 'cd-assistant')[0];
    click(failed ? byClass(first, 'cd-retry')[0] : byClass(first, 'cd-act').at(-1));
    await settle();
    const fork = savedSession(session);
    assert(requests.length === 1 && requests[0].messages.length === 1 && requests[0].query === '第一问',
      'retry sends only the history leading to this answer');
    assert(fork.id !== source.id && !fork.pinnedAt && fork.messages.length === 2, 'a historical retry makes an unpinned fork');
    assert(fork.messages[1].text === '新版回答', 'the new answer arrives in the fork');
    const original = storedThreads(session.storage).find((item) => item.id === source.id);
    assert(JSON.stringify(original) === JSON.stringify(source), 'all later turns remain intact in the source');
    click(byClass(byClass(rerender(), 'cd-assistant')[0], 'cd-act').at(-1));
    await settle();
    assert(savedSession(session).id === fork.id && storedThreads(session.storage).length === 2,
      'regenerating the latest answer keeps the conversation');
    unmount();
  }
  console.log('PASS: per-turn usage, historical regenerate/retry and latest-answer regeneration');

  {
    let feed;
    const session = mount({}, {
      fetch: chatFetch(() => ({ ok: true, body: new ReadableStream({ start(c) { feed = c; } }) })),
    });
    renderPanel(session);
    sendText('长回答');
    await settle();
    const body = byClass(rerender(), 'cd-body')[0];
    Object.assign(body.dom, { scrollHeight: 2000, clientHeight: 500, scrollTop: 300 });
    body.props.onScroll({ currentTarget: body.dom });
    feed.enqueue(Buffer.from('{"type":"text","text":"正文"}\n'));
    await settle();
    assert(body.dom.scrollTop === 300, 'a new token does not pull the reader away from an earlier message');
    assert(hasClass(byClass(rerender(), 'cd-jump')[0], 'cd-jump-on'), 'jump to bottom remains available');
    click(byClass(rerender(), 'cd-jump')[0]);
    body.dom.scrollHeight += 60;
    feed.enqueue(Buffer.from('{"type":"text","text":"继续"}\n'));
    await settle();
    assert(body.dom.scrollTop >= 1560, 'jump to bottom resumes following the stream');
    feed.close();
    await settle();
    const partial = savedSession(session).messages.at(-1);
    assert(partial.text === '正文继续' && partial.error?.includes('中断'), 'EOF before done preserves and marks partial output');
    unmount();
  }
  console.log('PASS: reading earlier messages during a stream and detecting unexpected EOF');
  {
    const session = mount({}, { locale: 'en-US' });
    click(byClass(renderPanel(session), 'cd-item')[0]);
    const rounds = byClass(rerender(), 'cd-stats-btn')[0];
    assert(textOf(rounds) === '1 round', 'the English counter uses the singular for one round');
    click(rounds);
    assert(textOf(byClass(rerender(), 'cd-usage-summary')[0]) === '1 round · 2 messages',
      'the English details use the same round count as the status bar');
    unmount();
  }
}

function pickFiles(files) {
  byClass(rerender(), 'cd-file-input')[0].props.onChange({ target: { files, value: '' } });
}

async function testDrafts() {
  const calls = [];
  const session = mount({}, {
    fetch: chatFetch((payload) => {
      calls.push(payload);
      return streamResponse('{"type":"text","text":"好"}\n{"type":"done"}\n');
    }),
  });
  renderPanel(session);
  const select = (index) => click(byClass(rerender(), 'cd-item')[index]);
  const textFile = (name, text) => ({ name, type: 'text/plain', size: 10, text });
  const chipNames = () => byClass(byClass(rerender(), 'cd-composer')[0], 'cd-chip-name').map(textOf);
  const composition = { key: 'Enter', nativeEvent: { keyCode: 229 }, preventDefault() {} };
  byClass(rerender(), 'cd-ta')[0].props.onChange({ target: { value: '拼音选词' } });
  byClass(rerender(), 'cd-ta')[0].props.onKeyDown(composition);
  byClass(rerender(), 'cd-filter-input')[0].props.onKeyDown({ ...composition, nativeEvent: { isComposing: true } });
  await settle();
  assert(!calls.length && byClass(rerender(), 'cd-ta')[0].props.value === '拼音选词',
    'confirming IME input neither sends the draft nor selects a conversation');
  select(0);
  let finishRead;
  pickFiles([textFile('慢文件.txt', () => new Promise((resolve) => { finishRead = resolve; }))]);
  byClass(rerender(), 'cd-ta')[0].props.onChange({ target: { value: '问题 A' } });
  const enter = () => byClass(rerender(), 'cd-ta')[0].props.onKeyDown({ key: 'Enter', preventDefault() {} });
  enter();
  await settle();
  assert(!calls.length && byClass(rerender(), 'cd-send')[0].props.disabled,
    'neither Enter nor the send button can omit a file still being read');
  select(1);
  finishRead('仅属于 A');
  await settle();
  assert(chipNames().length === 0, 'a slow attachment never lands in the next conversation');
  sendText('问题 B');
  await settle();
  assert(!JSON.stringify(calls[0]).includes('仅属于 A'), 'the second request excludes the first attachment');
  click(byClass(rerender(), 'cd-item').find((item) => textOf(item).includes('防抖函数')));
  assert(chipNames().join() === '慢文件.txt', 'switching back restores the attachment');
  enter();
  await settle();
  assert(calls[1].messages.at(-1).text.includes('仅属于 A'), 'the original draft sends its file');
  assert(!chipNames().length, 'sending clears that draft');

  let completeCancelled;
  pickFiles([textFile('不发送.txt', () => new Promise((resolve) => { completeCancelled = resolve; }))]);
  click(byClass(byClass(rerender(), 'cd-composer')[0], 'cd-chip-x')[0]);
  completeCancelled('已取消');
  await settle();
  assert(!chipNames().length, 'removing a pending file cannot resurrect its chip');
  pickFiles([textFile('可撤销.txt', async () => '保留')]);
  await settle();
  click(byClass(rerender(), 'cd-item-menu')[0]);
  click(menuItems(rerender())[5]);
  click(byClass(rerender(), 'cd-confirm-pill-danger')[0]);
  assert(!chipNames().length, 'deletion does not transfer draft attachments to a new chat');
  click(byClass(rerender(), 'cd-undo-btn')[0]);
  assert(chipNames().join() === '可撤销.txt', 'undo restores the deleted attachment draft');
  click(byClass(byClass(rerender(), 'cd-composer')[0], 'cd-chip-x')[0]);

  let reads = 0;
  const files = Array.from({ length: 51 }, (_, i) => textFile(i + '.txt', async () => { reads++; return 'ok'; }));
  pickFiles(files.slice(0, 30));
  pickFiles(files.slice(30));
  await settle();
  assert(reads === 50 && chipNames().length === 50, 'concurrent selections reserve slots before reading file bodies');
  assert(chipNames().every((name, i) => name === i + '.txt'), 'mixed read speeds preserve selection order');
  assert(textOf(byClass(rerender(), 'cd-toast')[0]).includes('50'), 'the file limit is visible');
  unmount();
  console.log('PASS: draft attachments, pending reads, selection order and the 50-file limit');
}

/** Keep the backing stores alive across fresh client instances, like a desktop restart. */
async function testDraftReload() {
  const stores = { files: new Map(), images: new Map() };
  const request = (result) => {
    const pending = { result };
    queueMicrotask(() => pending.onsuccess());
    return pending;
  };
  const indexedDB = {
    open: () => request({
      transaction(name) {
        const store = stores[name];
        const tx = {
          objectStore: () => ({
            put(value, key) { store.set(key, value); queueMicrotask(() => tx.oncomplete()); },
            count: (key) => request(Number(store.has(key))),
            get: (key) => request(store.get(key)),
          }),
        };
        return tx;
      },
    }),
  };
  const calls = [];
  const options = {
    indexedDB,
    fetch: chatFetch((payload) => {
      calls.push(payload);
      return streamResponse('{"type":"text","text":"ok"}\n{"type":"done"}\n');
    }),
  };
  const start = (seed) => {
    const session = mount(seed, options);
    renderPanel(session);
    return session;
  };
  const names = () => byClass(byClass(rerender(), 'cd-composer')[0], 'cd-chip-name').map(textOf);
  const disabled = () => byClass(rerender(), 'cd-send')[0].props.disabled;
  const input = () => byClass(rerender(), 'cd-ta')[0];
  const key = 'deepseek-chat-ui.draft-files.v1';
  const first = start();
  pickFiles([{ name: '新问题.txt', type: 'text/plain', text: async () => 'new-draft-only' }]);
  await settle();
  click(byClass(rerender(), 'cd-item')[0]);
  input().props.onChange({ target: { value: '读附件' } });
  pickFiles([
    { name: '资料.txt', type: 'text/plain', text: async () => 'only-in-indexeddb' },
    Object.assign(new Blob(['pixels'], { type: 'image/png' }), { name: '样例.png' }),
  ]);
  await settle();
  first.emitWindow('pagehide', {});
  const saved = snapshot(first);
  unmount();
  const second = start(saved);
  assert(names().length === 2 && disabled(), 'restored attachments are visible and gated while their keys are checked');
  await settle();
  assert(names().join() === '资料.txt,样例.png' && input().props.value === '读附件' && !disabled(),
    'a cold start restores the active draft, attachment order and ready state');
  assert(!JSON.stringify(saved).includes('only-in-indexeddb') && JSON.parse(saved[key]).length === 3,
    'draft storage contains small references for both drafts, never attachment bodies');
  click(byClass(rerender(), 'cd-send')[0]);
  await settle();
  const sent = calls[0].messages.at(-1).text;
  assert(sent.includes('only-in-indexeddb') && sent.includes('样例.png') && !sent.includes('new-draft-only'),
    'a restored draft sends the correct file content and image label');
  unmount();
  assert(JSON.parse(second.storage.get(key)).length === 1, 'sending clears only the submitted draft references');
  const other = snapshot(second);
  delete other['deepseek-chat-ui.active.v1'];
  const third = start(other);
  await settle();
  assert(names().join() === '新问题.txt' && !disabled(), 'an attachment-only new-chat draft survives reload');
  unmount();

  stores.files.clear();
  const missing = start(snapshot(third));
  await settle();
  assert(disabled() && names().some((name) => name.includes('失效')), 'lost local content keeps a visible, blocked chip');
  input().props.onChange({ target: { value: '仍在编辑中' } });
  input().props.onKeyDown({ key: 'Enter', preventDefault() {} });
  await settle();
  assert(calls.length === 1 && disabled(), 'Enter cannot silently send a message without its restored attachment');
  click(byClass(rerender(), 'cd-chip-x')[0]);
  assert(!disabled(), 'removing an unavailable attachment re-enables the remaining draft');
  unmount();
  assert(!missing.storage.has(key), 'removing the last attachment clears the saved references on unmount');

  const mixed = start(saved);
  await settle();
  assert(names()[0].includes('失效') && names()[1] === '样例.png', 'a missing file is reachable alongside a usable thumbnail');
  unmount();
  const removed = start(saved);
  click(byClass(rerender(), 'cd-chip-x')[0]);
  await settle();
  assert(names().join() === '样例.png' && !disabled(), 'late availability checks never restore a removed chip');
  unmount();
  assert(!removed.storage.get(key).includes('资料.txt'), 'the removed chip stays removed across restarts');

  const interrupted = start();
  pickFiles([{ name: '读取中.txt', type: 'text/plain', text: () => new Promise(() => {}) }]);
  unmount();
  start(snapshot(interrupted));
  await settle();
  assert(names()[0]?.includes('失效') && disabled(), 'an interrupted read is removable after a restart instead of loading forever');
  unmount();

  const rows = JSON.parse(saved[key]);
  const card = rows[0];
  const malformed = start({ [key]: JSON.stringify([null, {}, { ...card, draftKey: 'removed' }, card, card]) });
  unmount();
  assert(JSON.parse(malformed.storage.get(key)).length === 1, 'invalid, duplicate and orphaned attachment references are discarded');
  console.log('PASS: draft text, files and images across restart, missing storage and interrupted reads');
}

function testSettingsKeyboard() {
  const session = mount();
  click(byClass(renderPanel(session), 'cd-settings')[0]);
  const tabs = () => byClass(rerender(), 'cd-tab');
  const panes = () => byClass(rerender(), 'cd-pane-slot');
  const escape = () => emitDocument('keydown', { key: 'Escape', preventDefault() {} });
  for (const index of [1, 0]) {
    const trigger = byClass(rerender(), 'cd-select')[index];
    click(trigger);
    assert(byClass(rerender(), 'cd-select-menu').length === 1, 'settings option list opens');
    escape();
    assert(byClass(rerender(), 'cd-sheet').length === 1 && !byClass(rerender(), 'cd-select-menu').length,
      'Escape closes the topmost list without closing settings');
    assert(trigger.dom.focused, 'focus returns to the list trigger');
  }
  assert(tabs()[0].props.tabIndex === 0 && tabs()[1].props.tabIndex === -1, 'only the selected settings tab is tabbable');
  assert(panes()[1].dom.inert && panes()[1].props['aria-hidden'] === 'true', 'the off-screen data controls are inert');
  const press = (i, key) => tabs()[i].props.onKeyDown({ key, preventDefault() {} });
  press(0, 'ArrowRight');
  assert(tabs()[1].dom.focused && tabs()[1].props['aria-selected'] === 'true', 'Right moves focus and activates Data');
  assert(panes()[0].dom.inert && !panes()[1].dom.inert && panes()[1].props['aria-labelledby'] === tabs()[1].props.id,
    'the data tab exposes just its own panel');
  assert(tabs()[1].props['aria-controls'] === panes()[1].props.id, 'the selected tab points at its panel');
  press(1, 'Home');
  assert(tabs()[0].props['aria-selected'] === 'true', 'Home returns to General');
  press(0, 'End');
  press(1, 'ArrowLeft');
  assert(!panes()[0].dom.inert && panes()[1].dom.inert, 'Left restores the General controls');
  escape();
  assert(!byClass(rerender(), 'cd-sheet').length, 'a final Escape closes settings');
  unmount();
  console.log('PASS: settings keyboard tabs, hidden actions and nested Escape');
}

async function testReadAloud() {
  const samples = [];
  const calls = [];
  let closed = 0;
  class AudioContext {
    currentTime = 0;
    createBuffer(channels, frames, rate) {
      return { duration: frames / rate, copyToChannel(data) { samples.push(...data); } };
    }
    createBufferSource() { return { connect() {}, start() {} }; }
    close() { this.state = 'closed'; closed++; }
  }
  const chat = chatFetch(() => streamResponse('{"type":"text","text":"朗读测试"}\n{"type":"done"}\n'));
  const session = mount({}, {
    AudioContext,
    fetch: (url, init) => url !== '/chat-replica/tts' ? chat(url, init)
      : new Promise((resolve) => calls.push({ resolve, signal: init.signal })),
  });
  renderPanel(session);
  sendText('语音检查');
  await settle();
  const action = (title) => byClass(rerender(), 'cd-act').find((button) => button.props.title === title);
  click(action('朗读'));
  calls[0].resolve({ ok: false, json: async () => ({ error: 'no-key', message: '没有可用的 DeepSeek API Key' }) });
  await settle();
  assert(textOf(byClass(rerender(), 'cd-toast')[0]).includes('API Key') && closed === 1,
    'the Host error code selects the missing-key hint even with a localized message');
  click(action('朗读'));
  calls[1].resolve(streamResponse());
  await settle();
  assert(textOf(byClass(rerender(), 'cd-toast')[0]).includes('朗读失败') && closed === 2,
    'an empty successful audio response reports a failure and releases the player');
  click(action('朗读'));
  click(action('停止朗读'));
  click(action('朗读'));
  calls[2].resolve({ ok: false, json: async () => ({ error: 'no-key' }) });
  calls[3].resolve(streamResponse(Uint8Array.of(0), Uint8Array.of(128, 0), Uint8Array.of(64)));
  await settle();
  assert(samples.join() === '-1,0.5', 'split little-endian PCM samples keep their original values');
  assert(calls[2].signal.aborted && !calls[3].signal.aborted && action('停止朗读'),
    'an old cancelled read cannot stop the current one');
  unmount();
  assert(calls[3].signal.aborted && closed === 4, 'unmount stops outstanding speech and closes its audio context');
  console.log('PASS: read-aloud errors, empty audio, split PCM and cancellation');
}

async function testVoice() {
  let now = 1700000000000;
  let finishAsr;
  let stopped = 0;
  let closed = 0;
  const stream = { getTracks: () => [{ stop() { stopped++; } }] };
  const node = { connect() {}, disconnect() {}, gain: {} };
  const mediaDevices = { getUserMedia: async () => stream };
  class AudioContext {
    sampleRate = 16000;
    createMediaStreamSource() { return node; }
    createScriptProcessor() { return node; }
    createGain() { return node; }
    async close() { closed++; }
  }
  const session = mount({}, {
    AudioContext,
    Date: class extends Date { static now() { return now; } },
    navigator: { mediaDevices },
    fetch: async (url) => {
      if (url.startsWith('/chat-replica/transcribe')) return new Promise((resolve) => { finishAsr = resolve; });
      return { ok: true, json: async () => ({}) };
    },
  });
  renderPanel(session);
  const mic = () => collect(rerender(), (n) => n.props?.title === '语音输入')[0];
  const select = (index) => click(byClass(rerender(), 'cd-item')[index]);
  const field = () => byClass(rerender(), 'cd-ta')[0];
  select(0);
  click(mic());
  await settle();
  now += 1200;
  click(byClass(rerender(), 'cd-mic-live')[0]);
  await settle();
  select(1);
  field().props.onChange({ target: { value: '其他草稿' } });
  finishAsr({ ok: true, json: async () => ({ text: '转写结果' }) });
  await settle();
  assert(field().props.value === '其他草稿', 'late speech recognition does not append to the wrong draft');
  select(0);
  assert(field().props.value === '转写结果', 'speech returns to the draft that started recording');
  click(mic());
  await settle();
  select(1);
  await settle();
  assert(stopped === 2 && closed === 2, 'leaving the recording conversation releases the microphone');
  let grant;
  mediaDevices.getUserMedia = () => new Promise((resolve) => { grant = resolve; });
  click(mic());
  select(0);
  grant(stream);
  await settle();
  assert(stopped === 3 && !byClass(rerender(), 'cd-mic-live').length, 'late microphone permission cannot revive recording');
  unmount();
  console.log('PASS: voice draft ownership and microphone cleanup on navigation');
}

async function testBackups() {
  const answer = {
    id: 'a', role: 'assistant', text: '回答', reasoning: '思考记录', elapsed: 3500, ttft: 500,
    usage: { inputTokens: 12, outputTokens: 48 }, context: { system: 8, messages: 4, tools: 0 },
    contextWindow: 1000,
  };
  const original = { id: 't', title: '备份', updatedAt: 1700000000000,
    messages: [{ id: 'q', role: 'user', text: '同样的提问' }, answer] };
  let backup;
  const source = mount({ 'deepseek-chat-ui.threads.v1': JSON.stringify([original]) }, {
    fetch: async (url, init) => {
      if (url === '/chat-replica/export') backup = JSON.parse(init.body);
      return { ok: true, json: async () => ({}), text: async () => '{"path":"backup.json"}' };
    },
  });
  click(byClass(renderPanel(source), 'cd-item-menu')[0]);
  click(menuItems(rerender())[3]);
  await settle();
  assert(backup.threads[0].messages[1].reasoning === answer.reasoning, 'JSON export keeps the reasoning block');
  unmount();

  const other = structuredClone(backup.threads[0]);
  other.messages[1] = { ...answer, text: '另一条回答', ttft: -2, elapsed: '1', context: { system: -5 } };
  const file = { name: 'backup.json', text: async () => JSON.stringify({ threads: [...backup.threads, other, other] }) };
  const restore = async () => {
    const input = byClass(byClass(rerender(), 'cd-modal')[0], 'cd-file-input')[0];
    input.props.onChange({ target: { files: [file], value: '' } });
    await settle();
    return byClass(rerender(), 'cd-status')[0];
  };
  const empty = { 'deepseek-chat-ui.threads.v1': '[]' };
  const restored = mount(empty);
  click(byClass(renderPanel(restored), 'cd-settings')[0]);
  await restore();
  const imported = storedThreads(restored.storage);
  assert(imported.length === 2, 'different answers with the same title, timestamp and first question both survive');
  const a = imported[0].messages[1];
  assert(a.reasoning === answer.reasoning && a.ttft === 500 && a.elapsed === 3500, 'timing and reasoning round trip');
  assert(a.context?.messages === 4 && a.contextWindow === 1000, 'the original model window and breakdown round trip');
  const b = imported[1].messages[1];
  assert(!('ttft' in b) && !('elapsed' in b) && !b.context, 'invalid timing and context are dropped');
  await restore();
  assert(storedThreads(restored.storage).length === 2, 'reimporting an identical backup adds nothing');
  unmount();

  const full = mount(empty, { failWrites: true });
  click(byClass(renderPanel(full), 'cd-settings')[0]);
  const status = await restore();
  assert(hasClass(status, 'cd-status-error') && textOf(status).includes('存储'), 'a failed save cannot report a successful import');
  assert(!byClass(rerender(), 'cd-item').length, 'quota failure leaves the current list unchanged');
  unmount();
  console.log('PASS: JSON backup round trip, duplicate detection and failed writes');
}

async function testRequestSize() {
  const requests = [];
  const session = mount({}, {
    fetch: chatFetch((payload) => {
      requests.push(payload);
      return streamResponse('{"type":"text","text":"收到"}\n{"type":"done"}\n');
    }),
  });
  renderPanel(session);
  const unicode = '附件📝'.repeat(42000);
  const source = (name, text) => ({ name, type: 'text/plain', size: Buffer.byteLength(text), text: async () => text });
  pickFiles([source('中文.txt', unicode)]);
  await settle();
  sendText('第一问');
  await settle();
  const clipped = requests[0].messages[0].text.split('\n')[1];
  assert(Buffer.byteLength(clipped) > 200 * 1024 - 4 && Buffer.byteLength(clipped) <= 200 * 1024 && unicode.startsWith(clipped),
    'the per-file cap counts UTF-8 bytes and never splits a code point');
  const escaped = '"\\\n\r\b\t\f\u0001\ud800'.repeat(22000);
  pickFiles(Array.from({ length: 24 }, (_, i) => source(i + '.txt', escaped)));
  await settle();
  sendText('第二问');
  await settle();
  const body = requests[1];
  assert(Buffer.byteLength(JSON.stringify(body)) <= 4 * 1024 * 1024, 'escaped JSON and older attachments fit the Host limit');
  assert(body.messages.length === 3 && body.messages[0].text.endsWith('第一问') && body.messages[2].text.endsWith('第二问'),
    'request budgeting preserves the questions and earlier turns');
  assert((body.messages[2].text.match(/【附件结束】/g) || []).length === 24 && body.messages[2].text.includes('已截断'),
    'each file keeps its label and a truncation notice');
  assert(textOf(byClass(rerender(), 'cd-toast')[0]).includes('截断'), 'the user sees when the model received only part of a file');
  unmount();
  console.log('PASS: UTF-8, escaped JSON and multi-turn attachment budgets');
}

async function main() {
  await testTurns();
  await testDrafts();
  await testDraftReload();
  testSettingsKeyboard();
  await testReadAloud();
  await testVoice();
  await testBackups();
  await testRequestSize();
  /* --- 1. every row carries a three-dot menu ------------------------------ */
  {
    const session = mount();
    const tree = renderPanel(session);
    const items = byClass(tree, 'cd-item');
    assert(items.length === 5, 'five seed conversations render, got ' + items.length);
    items.forEach((item, index) => {
      const trigger = byClass(item, 'cd-item-menu');
      assert(trigger.length === 1, 'row ' + index + ' has exactly one menu button');
    });
    assert(byClass(tree, 'cd-session-menu').length === 0, 'menu starts closed');
    console.log('PASS 1: every conversation row has a ... menu');
  }

  /* --- 2. the menu lists rename / pin / multi-select / delete -------------- */
  {
    const session = mount();
    let tree = renderPanel(session);
    click(byClass(tree, 'cd-item-menu')[0]);
    tree = rerender();
    assert(byClass(tree, 'cd-session-menu').length === 1, 'menu opens');
    const labels = menuItems(tree).map((node) => textOf(node).trim());
    assert(
      JSON.stringify(labels) === JSON.stringify(['重命名', '置顶', '多选', '导出 JSON', '导出 Markdown', '删除']),
      'menu labels are 重命名/置顶/多选/导出 JSON/导出 Markdown/删除, got ' + JSON.stringify(labels),
    );
    assert(byClass(tree, 'cd-session-menu-danger').length === 1, 'delete row is the danger row');
    assert(byClass(tree, 'cd-session-menu-sep').length === 1, 'delete sits after a separator');

    click(byClass(tree, 'cd-item-menu')[0]);
    tree = rerender();
    assert(byClass(tree, 'cd-session-menu').length === 0, 'pressing the same trigger again closes the menu');

    click(byClass(tree, 'cd-item-menu')[0]);
    tree = rerender();
    emitDocument('keydown', { key: 'Escape' });
    tree = rerender();
    assert(byClass(tree, 'cd-session-menu').length === 0, 'Escape closes the menu');
    console.log('PASS 2: menu items and dismissal');
  }

  /* --- 3. rename writes the title back ------------------------------------ */
  {
    const session = mount();
    let tree = renderPanel(session);
    const before = itemTitles(tree)[0];
    click(byClass(tree, 'cd-item-menu')[0]);
    tree = rerender();
    click(menuItems(tree)[0]);
    tree = rerender();
    assert(byClass(tree, 'cd-dialog').length === 1, 'rename dialog opens');
    assert(findByText(tree, '重命名对话').length > 0, 'rename dialog title');
    let input = byClass(tree, 'cd-dialog-input')[0];
    assert(input, 'rename dialog has an input');
    assert(input.props.value === before, 'input seeded with the current title');
    input.props.onChange({ target: { value: '新的对话标题' } });
    tree = rerender();
    input = byClass(tree, 'cd-dialog-input')[0];
    assert(input.props.value === '新的对话标题', 'input keeps the draft');
    click(byClass(tree, 'cd-btn-primary')[0]);
    tree = rerender();
    assert(byClass(tree, 'cd-dialog').length === 0, 'dialog closes after saving');
    assert(itemTitles(tree)[0] === '新的对话标题', 'row title updates: ' + itemTitles(tree)[0]);
    await wait(520);
    const saved = storedThreads(session.storage);
    assert(saved && saved.some((thread) => thread.title === '新的对话标题'), 'renamed title persisted');
    console.log('PASS 3: rename updates and persists the title');
  }

  /* --- 4. pin moves the conversation into a top group --------------------- */
  {
    const session = mount();
    let tree = renderPanel(session);
    const titles = itemTitles(tree);
    click(byClass(tree, 'cd-item-menu')[0]);
    tree = rerender();
    click(menuItems(tree)[1]);
    tree = rerender();
    assert(byClass(tree, 'cd-session-menu').length === 0, 'menu closes after pinning');
    assert(groupHeaders(tree)[0] === '置顶', 'pinned group leads the list');
    const pinnedSection = byClass(tree, 'cd-section')[0];
    assert(
      textOf(byClass(pinnedSection, 'cd-item-title')[0]).trim() === titles[0],
      'pinned conversation moved into the top group',
    );
    click(byClass(tree, 'cd-item-menu')[0]);
    tree = rerender();
    const labels = menuItems(tree).map((node) => textOf(node).trim());
    assert(labels[1] === '取消置顶', 'menu offers unpin for a pinned row, got ' + labels[1]);
    click(menuItems(tree)[1]);
    tree = rerender();
    assert(groupHeaders(tree)[0] !== '置顶', 'unpin drops the pinned group');
    await wait(520);
    const saved = storedThreads(session.storage);
    assert(saved && saved.every((thread) => thread.pinnedAt === undefined), 'unpin persisted');
    console.log('PASS 4: pin / unpin reorders into a top group');
  }

  /* --- 5. multi-select pin and delete ------------------------------------- */
  {
    const session = mount();
    let tree = renderPanel(session);
    click(byClass(tree, 'cd-item-menu')[0]);
    tree = rerender();
    click(menuItems(tree)[2]);
    tree = rerender();
    assert(byClass(tree, 'cd-multibar').length === 1, 'multi-select toolbar opens');
    assert(
      textOf(byClass(tree, 'cd-multibar-count')[0]).trim() === '已选 1 个',
      'opening multi-select preselects the row: ' + textOf(byClass(tree, 'cd-multibar-count')[0]),
    );
    assert(byClass(tree, 'cd-item-menu').length === 0, 'row menus hide while selecting');
    assert(byClass(tree, 'cd-check').length === 5, 'every row shows a checkbox');

    click(byClass(tree, 'cd-item')[1]);
    tree = rerender();
    assert(
      textOf(byClass(tree, 'cd-multibar-count')[0]).trim() === '已选 2 个',
      'second row toggles into the selection',
    );
    assert(byClass(tree, 'cd-check-on').length === 2, 'two checkboxes are checked');

    click(byClass(tree, 'cd-multibar-btn')[0]);
    tree = rerender();
    assert(byClass(tree, 'cd-multibar').length === 0, 'bulk pin leaves multi-select');
    assert(groupHeaders(tree)[0] === '置顶', 'bulk pin creates the pinned group');
    assert(byClass(byClass(tree, 'cd-section')[0], 'cd-item').length === 2, 'two rows pinned');

    click(byClass(tree, 'cd-item-menu')[0]);
    tree = rerender();
    click(menuItems(tree)[2]);
    tree = rerender();
    click(byClass(tree, 'cd-item')[1]);
    tree = rerender();
    click(byClass(tree, 'cd-multibar-btn')[2]);
    tree = rerender();
    assert(byClass(tree, 'cd-delete-confirm').length === 1, 'bulk delete asks for confirmation');
    assert(
      textOf(byClass(tree, 'cd-delete-title')[0]).trim() === '删除后，选中的 2 个对话将不可恢复',
      'bulk delete title: ' + textOf(byClass(tree, 'cd-delete-title')[0]),
    );
    assert(
      textOf(byClass(tree, 'cd-confirm-pill-danger')[0]).trim() === '删除选中的 2 个对话',
      'bulk delete action text',
    );
    click(byClass(tree, 'cd-confirm-pill-cancel')[0]);
    tree = rerender();
    assert(byClass(tree, 'cd-delete-confirm').length === 0, 'cancel dismisses the confirmation');
    assert(byClass(tree, 'cd-item').length === 5, 'nothing deleted after cancel');

    click(byClass(tree, 'cd-multibar-btn')[2]);
    tree = rerender();
    click(byClass(tree, 'cd-confirm-pill-danger')[0]);
    tree = rerender();
    assert(byClass(tree, 'cd-item').length === 3, 'bulk delete removed both conversations');
    assert(byClass(tree, 'cd-multibar').length === 0, 'multi-select ends after deleting');
    await wait(520);
    const saved = storedThreads(session.storage);
    assert(saved && saved.length === 3, 'bulk delete persisted');
    console.log('PASS 5: multi-select pin and delete');
  }

  /* --- 6. single delete confirmation copy and focus ----------------------- */
  {
    const session = mount();
    let tree = renderPanel(session);
    click(byClass(tree, 'cd-item-menu')[0]);
    tree = rerender();
    click(menuItems(tree)[5]);
    tree = rerender();
    assert(byClass(tree, 'cd-delete-confirm').length === 1, 'delete confirmation opens');
    assert(
      textOf(byClass(tree, 'cd-delete-title')[0]).trim() === '删除后，该对话将不可恢复',
      'exact confirmation title, got ' + textOf(byClass(tree, 'cd-delete-title')[0]),
    );
    assert(
      textOf(byClass(tree, 'cd-delete-note')[0]).trim() === '8 秒内可在提示条点「撤销」；超过 8 秒就会永久删除。',
      'the confirmation explains the undo window: ' + textOf(byClass(tree, 'cd-delete-note')[0]),
    );
    const danger = byClass(tree, 'cd-confirm-pill-danger')[0];
    const cancel = byClass(tree, 'cd-confirm-pill-cancel')[0];
    assert(textOf(danger).trim() === '删除该对话', 'danger pill label');
    assert(textOf(cancel).trim() === '取消', 'cancel pill label');
    assert(cancel.dom.focused === true, 'cancel holds the initial focus');
    click(danger);
    tree = rerender();
    assert(byClass(tree, 'cd-item').length === 4, 'confirmed delete removes the conversation');
    assert(byClass(tree, 'cd-delete-confirm').length === 0, 'confirmation closes');
    console.log('PASS 6: delete confirmation copy, focus and removal');
  }

  /* --- 7. pinned state survives a reload ---------------------------------- */
  {
    const session = mount();
    let tree = renderPanel(session);
    click(byClass(tree, 'cd-item-menu')[1]);
    tree = rerender();
    click(menuItems(tree)[1]);
    tree = rerender();
    await wait(520);
    const storage = {};
    session.storage.forEach((value, key) => {
      storage[key] = value;
    });
    const reloaded = mount(storage);
    const tree2 = renderPanel(reloaded);
    assert(groupHeaders(tree2)[0] === '置顶', 'pinned group restored after reload');
    console.log('PASS 7: pinned state persists across reload');
  }

  /* --- 8. delete survives leaving the panel immediately -------------------- */
  {
    const session = mount();
    let tree = renderPanel(session);
    await wait(520); // let the first render persist, so the seed is the baseline
    const victim = itemTitles(tree)[0];
    click(byClass(tree, 'cd-item-menu')[0]);
    tree = rerender();
    click(menuItems(tree)[5]);
    tree = rerender();
    click(byClass(tree, 'cd-confirm-pill-danger')[0]);
    tree = rerender();
    assert(byClass(tree, 'cd-item').length === 4, 'conversation deleted in the open panel');
    unmount(); // switch away before the 400ms debounce could fire
    const reopened = mount(snapshot(session));
    const tree2 = renderPanel(reopened);
    assert(byClass(tree2, 'cd-item').length === 4, 'deleted conversation stays gone after re-entering');
    assert(itemTitles(tree2).indexOf(victim) < 0, 'deleted title no longer listed: ' + victim);
    console.log('PASS 8: delete survives leaving and re-entering the panel');
  }

  /* --- 9. an emptied list must not resurrect the demo seeds ---------------- */
  {
    const session = mount({ 'deepseek-chat-ui.threads.v1': '[]' });
    const tree = renderPanel(session);
    assert(byClass(tree, 'cd-item').length === 0, 'saved empty list stays empty');
    assert(byClass(tree, 'cd-list-empty').length === 1, 'empty state is rendered');
    console.log('PASS 9: empty list does not fall back to demo conversations');
  }

  /* --- 10. rename survives leaving the panel immediately ------------------- */
  {
    const session = mount();
    let tree = renderPanel(session);
    await wait(520);
    click(byClass(tree, 'cd-item-menu')[0]);
    tree = rerender();
    click(menuItems(tree)[0]);
    tree = rerender();
    byClass(tree, 'cd-dialog-input')[0].props.onChange({ target: { value: '离开前改的名字' } });
    tree = rerender();
    click(byClass(tree, 'cd-btn-primary')[0]);
    tree = rerender();
    unmount();
    const reopened = mount(snapshot(session));
    const tree2 = renderPanel(reopened);
    assert(itemTitles(tree2)[0] === '离开前改的名字', 'renamed title survives a panel switch');
    console.log('PASS 10: rename survives leaving and re-entering the panel');
  }

  /* --- 11. drafts are per conversation and survive leaving ----------------- */
  {
    const session = mount();
    let tree = renderPanel(session);
    click(byClass(tree, 'cd-item')[0]);
    tree = rerender();
    assert(byClass(tree, 'cd-ta').length === 1, 'composer textarea is rendered');
    byClass(tree, 'cd-ta')[0].props.onChange({ target: { value: '草稿 A' } });
    tree = rerender();
    assert(byClass(tree, 'cd-ta')[0].props.value === '草稿 A', 'draft typed in the first conversation');

    click(byClass(tree, 'cd-item')[1]);
    tree = rerender();
    assert(byClass(tree, 'cd-ta')[0].props.value === '', 'switching conversation does not carry the draft');
    byClass(tree, 'cd-ta')[0].props.onChange({ target: { value: '草稿 B' } });
    tree = rerender();

    click(byClass(tree, 'cd-item')[0]);
    tree = rerender();
    assert(byClass(tree, 'cd-ta')[0].props.value === '草稿 A', 'the first draft comes back on return');

    await wait(420);
    unmount();
    const reopened = mount(snapshot(session));
    const tree2 = renderPanel(reopened);
    click(byClass(tree2, 'cd-item')[0]);
    const tree3 = rerender();
    assert(byClass(tree3, 'cd-ta')[0].props.value === '草稿 A', 'draft survives leaving and re-entering');
    console.log('PASS 11: drafts are stored per conversation');
  }

  /* --- 12. search filters by title and message body ------------------------ */
  {
    const session = mount();
    let tree = renderPanel(session);
    assert(byClass(tree, 'cd-filter-input').length === 1, 'search input is rendered');
    byClass(tree, 'cd-filter-input')[0].props.onChange({ target: { value: '灵隐寺' } });
    tree = rerender();
    assert(byClass(tree, 'cd-item').length === 1, 'a body-only hit filters to one row');
    assert(itemTitles(tree)[0] === '杭州两天一夜怎么安排', 'the matching conversation is listed');

    byClass(tree, 'cd-filter-input')[0].props.onChange({ target: { value: '没有这个关键词' } });
    tree = rerender();
    assert(byClass(tree, 'cd-item').length === 0, 'no rows for a miss');
    assert(byClass(tree, 'cd-list-empty').length === 1, 'the empty state is shown');
    assert(
      textOf(byClass(tree, 'cd-list-empty')[0]).trim() === '没有匹配的对话',
      'the empty state uses the search copy',
    );

    click(byClass(tree, 'cd-filter-clear')[0]);
    tree = rerender();
    assert(byClass(tree, 'cd-item').length === 5, 'clearing the query restores every conversation');
    console.log('PASS 12: conversation search filters the list');
  }

  /* --- 13. the row menu is keyboard navigable ------------------------------ */
  {
    const session = mount();
    let tree = renderPanel(session);
    click(byClass(tree, 'cd-item-menu')[0]);
    tree = rerender();
    let items = byClass(tree, 'cd-session-menu-item');
    assert(items.length === 6, 'the menu has six items');
    assert(items[0].dom.focused === true, 'the first item takes focus when the menu opens');
    const menu = byClass(tree, 'cd-session-menu')[0];
    const key = (name) => menu.props.onKeyDown({ key: name, preventDefault() {}, stopPropagation() {} });
    key('ArrowDown');
    items = byClass(tree, 'cd-session-menu-item');
    assert(items[1].dom.focused === true, 'ArrowDown moves to the next item');
    key('ArrowUp');
    items = byClass(tree, 'cd-session-menu-item');
    assert(items[0].dom.focused === true, 'ArrowUp moves back');
    key('End');
    items = byClass(tree, 'cd-session-menu-item');
    assert(items[5].dom.focused === true, 'End jumps to the last item');
    key('Home');
    items = byClass(tree, 'cd-session-menu-item');
    assert(items[0].dom.focused === true, 'Home jumps to the first item');
    console.log('PASS 13: the conversation menu navigates with the keyboard');
  }

  /* --- 14. Escape leaves multi-select -------------------------------------- */
  {
    const session = mount();
    let tree = renderPanel(session);
    click(byClass(tree, 'cd-item-menu')[0]);
    tree = rerender();
    click(menuItems(tree)[2]);
    tree = rerender();
    assert(byClass(tree, 'cd-multibar').length === 1, 'multi-select is active');
    emitDocument('keydown', { key: 'Escape' });
    tree = rerender();
    assert(byClass(tree, 'cd-multibar').length === 0, 'Escape leaves multi-select');
    console.log('PASS 14: Escape leaves multi-select');
  }

  /* --- 15. select all / clear all ------------------------------------------ */
  {
    const session = mount();
    let tree = renderPanel(session);
    click(byClass(tree, 'cd-item-menu')[0]);
    tree = rerender();
    click(menuItems(tree)[2]);
    tree = rerender();
    const selectAll = findByText(tree, '全选')[0];
    assert(selectAll, 'the select-all control is rendered');
    click(selectAll);
    tree = rerender();
    assert(
      textOf(byClass(tree, 'cd-multibar-count')[0]).trim() === '已选 5 个',
      'select all selects every conversation: ' + textOf(byClass(tree, 'cd-multibar-count')[0]),
    );
    const clearAll = findByText(tree, '取消全选')[0];
    assert(clearAll, 'the control flips to clear-all when everything is selected');
    click(clearAll);
    tree = rerender();
    assert(
      textOf(byClass(tree, 'cd-multibar-count')[0]).trim() === '已选 0 个',
      'clear-all deselects everything',
    );
    console.log('PASS 15: select all and clear all');
  }

  /* --- 16. rows support F2 and Delete -------------------------------------- */
  {
    const session = mount();
    let tree = renderPanel(session);
    const key = (name) => byClass(tree, 'cd-item')[0].props.onKeyDown({
      key: name,
      preventDefault() {},
      stopPropagation() {},
    });
    key('F2');
    tree = rerender();
    assert(byClass(tree, 'cd-dialog').length === 1, 'F2 opens the rename dialog');
    click(byClass(tree, 'cd-btn')[0]);
    tree = rerender();
    assert(byClass(tree, 'cd-dialog').length === 0, 'the rename dialog closes again');
    key('Delete');
    tree = rerender();
    assert(byClass(tree, 'cd-delete-confirm').length === 1, 'Delete opens the delete confirmation');
    console.log('PASS 16: F2 renames and Delete asks to delete');
  }

  /* --- 17. bulk export reports through the toast --------------------------- */
  {
    const session = mount();
    let tree = renderPanel(session);
    click(byClass(tree, 'cd-item-menu')[0]);
    tree = rerender();
    click(menuItems(tree)[2]);
    tree = rerender();
    const exportAll = findByText(tree, '导出')[0];
    assert(exportAll, 'the bulk export control is rendered');
    click(exportAll);
    await wait(60);
    tree = rerender();
    assert(byClass(tree, 'cd-toast').length === 1, 'the export result is announced in the toast');
    console.log('PASS 17: bulk export reports its result');
  }

  /* --- 18. a failed localStorage write is announced ------------------------ */
  {
    const session = mount(undefined, { failWrites: true });
    renderPanel(session);
    await wait(520);
    const tree = rerender();
    assert(byClass(tree, 'cd-toast').length === 1, 'a failed localStorage write surfaces as a toast');
    assert(
      textOf(byClass(tree, 'cd-toast')[0]).indexOf('本地存储已满') >= 0,
      'the toast explains that storage is full',
    );
    console.log('PASS 18: storage failures are reported');
  }

  /* --- 19. import skips duplicates ----------------------------------------- */
  {
    const session = mount();
    let tree = renderPanel(session);
    click(byClass(tree, 'cd-settings')[0]);
    tree = rerender();
    assert(byClass(tree, 'cd-modal').length === 1, 'the settings dialog opens');
    const modal = byClass(tree, 'cd-modal')[0];
    const input = byClass(modal, 'cd-file-input')[0];
    assert(input, 'the import file input is rendered');
    const entry = {
      title: '重复导入测试',
      updatedAt: 1700000000000,
      messages: [
        { role: 'user', text: '你好' },
        { role: 'assistant', text: '你好呀' },
      ],
    };
    const payload = JSON.stringify({ threads: [entry, entry] });
    const file = {
      text: async function () {
        return payload;
      },
    };
    input.props.onChange({ target: { files: [file], value: '' } });
    await wait(40);
    tree = rerender();
    assert(byClass(tree, 'cd-item').length === 6, 'only one copy of a duplicated import is added');
    const status = byClass(tree, 'cd-status')[0];
    assert(
      status && textOf(status).indexOf('跳过 1 个重复') >= 0,
      'the status reports the skipped duplicate: ' + (status ? textOf(status) : 'none'),
    );
    console.log('PASS 19: importing skips duplicates');
  }

  /* --- 20. messages show their local time ---------------------------------- */
  {
    const at = 1700000000000;
    const session = mount({
      'deepseek-chat-ui.threads.v1': JSON.stringify([
        {
          id: 't-clock',
          title: '带时间戳的会话',
          updatedAt: at,
          messages: [
            { id: 'm1', role: 'user', text: '你好', at: at },
            { id: 'm2', role: 'assistant', text: '你好呀', at: at + 60000 },
          ],
        },
      ]),
    });
    let tree = renderPanel(session);
    click(byClass(tree, 'cd-item')[0]);
    tree = rerender();
    const clock = byClass(tree, 'cd-time');
    assert(clock.length === 2, 'both messages render a time label');
    const date = new Date(at);
    const expected = String(date.getHours()).padStart(2, '0') + ':' + String(date.getMinutes()).padStart(2, '0');
    assert(textOf(clock[0]).trim() === expected, 'the label is the local HH:MM of the message: ' + textOf(clock[0]));
    console.log('PASS 20: messages show their local time');
  }

  /* --- 21. one conversation can be exported from its menu ------------------ */
  {
    const session = mount();
    let tree = renderPanel(session);
    click(byClass(tree, 'cd-item-menu')[0]);
    tree = rerender();
    click(menuItems(tree)[3]);
    await wait(60);
    tree = rerender();
    assert(byClass(tree, 'cd-toast').length === 1, 'single export reports through the toast');
    console.log('PASS 21: a single conversation exports from its menu');
  }

  /* --- 22. deletion can be undone within 8 seconds ------------------------- */
  {
    const session = mount();
    let tree = renderPanel(session);
    click(byClass(tree, 'cd-item-menu')[0]);
    tree = rerender();
    click(menuItems(tree)[5]);
    tree = rerender();
    click(byClass(tree, 'cd-confirm-pill-danger')[0]);
    tree = rerender();
    assert(byClass(tree, 'cd-item').length === 4, 'the conversation is deleted');
    assert(byClass(tree, 'cd-undo-toast').length === 1, 'an undo toast appears after deleting');
    const undoButton = byClass(tree, 'cd-undo-btn')[0];
    assert(undoButton, 'the toast offers an undo action');
    assert(textOf(undoButton).trim() === '撤销', 'the undo action is labelled 撤销');
    assert(session.timerDelays.indexOf(8000) >= 0, 'the undo window is 8 seconds');
    click(undoButton);
    tree = rerender();
    assert(byClass(tree, 'cd-item').length === 5, 'undo restores the conversation');
    assert(byClass(tree, 'cd-undo-toast').length === 0, 'the undo toast goes away');
    console.log('PASS 22: deleting can be undone within 8 seconds');
  }

  /* --- 23. Enter in the search opens the first match ----------------------- */
  {
    const session = mount();
    let tree = renderPanel(session);
    byClass(tree, 'cd-filter-input')[0].props.onChange({ target: { value: '灵隐寺' } });
    tree = rerender();
    assert(byClass(tree, 'cd-item').length === 1, 'the search narrowed the list');
    const input = byClass(tree, 'cd-filter-input')[0];
    input.props.onKeyDown({ key: 'Enter', preventDefault() {}, stopPropagation() {} });
    tree = rerender();
    assert(
      textOf(byClass(tree, 'cd-header-title')[0]).trim() === '杭州两天一夜怎么安排',
      'Enter opens the first matching conversation: ' + textOf(byClass(tree, 'cd-header-title')[0]),
    );
    console.log('PASS 23: Enter opens the first search result');
  }

  /* --- 24. an answer can be forked into a new conversation ----------------- */
  {
    const session = mount();
    let tree = renderPanel(session);
    click(byClass(tree, 'cd-item')[0]);
    tree = rerender();
    const forkButton = collect(
      tree,
      (node) => node.kind === 'host' && node.props['aria-label'] === '分叉',
    )[0];
    assert(forkButton, 'the assistant answer offers a fork action');
    click(forkButton);
    tree = rerender();
    assert(byClass(tree, 'cd-item').length === 6, 'forking adds a conversation');
    const title = textOf(byClass(tree, 'cd-header-title')[0]).trim();
    assert(title.indexOf('分叉') >= 0, 'the forked conversation has a distinct title: ' + title);
    assert(byClass(tree, 'cd-md').length >= 1, 'the forked conversation keeps the copied answer');
    console.log('PASS 24: an answer can be forked into a new conversation');
  }

  /* --- 25. a user message can be edited and re-answered -------------------- */
  {
    const session = mount();
    let tree = renderPanel(session);
    click(byClass(tree, 'cd-item')[0]);
    tree = rerender();
    const editButton = collect(
      tree,
      (node) => node.kind === 'host' && node.props['aria-label'] === '编辑',
    )[0];
    assert(editButton, 'the user message offers an edit action');
    click(editButton);
    tree = rerender();
    const area = byClass(tree, 'cd-dialog-textarea')[0];
    assert(area, 'the edit dialog opens with a textarea');
    assert(area.props.value.length > 0, 'the textarea starts from the current message');
    area.props.onChange({ target: { value: '改过的问题' } });
    tree = rerender();
    click(findByText(tree, '保存并重新生成')[0]);
    tree = rerender();
    assert(byClass(tree, 'cd-dialog').length === 0, 'the edit dialog closes');
    assert(
      textOf(byClass(tree, 'cd-bubble')[0]).trim() === '改过的问题',
      'the edited message replaces the old one: ' + textOf(byClass(tree, 'cd-bubble')[0]),
    );
    assert(byClass(tree, 'cd-item').length === 5, 'editing does not add conversations');
    console.log('PASS 25: a user message can be edited and re-answered');
  }

  /* --- 26. text size setting drives the --cd-text-size variable ------------ */
  {
    const session = mount();
    let tree = renderPanel(session);
    const pageStyle = () => byClass(tree, 'cd-page')[0].props.style || {};
    assert(pageStyle()['--cd-text-size'] === '16px', 'standard is the default text size');
    click(byClass(tree, 'cd-settings')[0]);
    tree = rerender();
    const choices = byClass(tree, 'cd-choice');
    assert(choices.length === 3, 'three text sizes are offered, got ' + choices.length);
    const labels = choices.map((node) => textOf(node).trim());
    assert(
      JSON.stringify(labels) === JSON.stringify(['小', '标准', '大']),
      'the text size labels are 小/标准/大, got ' + JSON.stringify(labels),
    );
    click(choices[0]);
    tree = rerender();
    assert(pageStyle()['--cd-text-size'] === '14px', 'small sets the variable to 14px');
    click(byClass(tree, 'cd-choice')[2]);
    tree = rerender();
    assert(pageStyle()['--cd-text-size'] === '18px', 'large sets the variable to 18px');
    assert(session.storage.get('deepseek-chat-ui.font.v1') === 'large', 'the choice is persisted');
    unmount();
    const reopened = mount(snapshot(session));
    const tree2 = renderPanel(reopened);
    assert(
      byClass(tree2, 'cd-page')[0].props.style['--cd-text-size'] === '18px',
      'the saved text size is restored on reload',
    );
    console.log('PASS 26: text size setting drives --cd-text-size');
  }

  /* --- 27. the settings footer shows the version and the repo link --------- */
  {
    const session = mount();
    let tree = renderPanel(session);
    click(byClass(tree, 'cd-settings')[0]);
    tree = rerender();
    const foot = byClass(tree, 'cd-settings-foot')[0];
    assert(foot, 'the settings footer is rendered');
    const footText = textOf(foot).replace(/\s+/g, '');
    assert(
      /^v\d+\.\d+\.\d+·GitHub·检查更新$/.test(footText),
      'the footer reads vX.Y.Z · GitHub · 检查更新: ' + footText,
    );
    const link = byClass(foot, 'cd-settings-repo')[0];
    assert(link && link.type === 'a', 'the GitHub label is a link');
    assert(link.props.href === 'https://github.com/AlphaAntivoid/dsh-chat-replica', 'the link targets the repository');
    assert(link.props.target === '_blank', 'the link opens in a new tab');
    assert(link.props.rel === 'noreferrer', 'the link sets rel=noreferrer');
    console.log('PASS 27: settings footer shows the version and repository link');
  }

  /* --- 28. one conversation exports as Markdown ---------------------------- */
  {
    const session = mount();
    let tree = renderPanel(session);
    click(byClass(tree, 'cd-item-menu')[0]);
    tree = rerender();
    click(menuItems(tree)[4]);
    await wait(60);
    tree = rerender();
    assert(byClass(tree, 'cd-toast').length === 1, 'markdown export reports through the toast');
    console.log('PASS 28: a conversation exports as Markdown');
  }

  /* --- 29. find inside the open conversation ------------------------------- */
  {
    const session = mount();
    let tree = renderPanel(session);
    click(byClass(tree, 'cd-item')[0]);
    tree = rerender();
    const openFind = collect(tree, (node) => node.kind === 'host' && node.props['aria-label'] === '查找')[0];
    assert(openFind, 'the header offers a find action');
    click(openFind);
    tree = rerender();
    let input = byClass(tree, 'cd-find-input')[0];
    assert(input, 'the find bar opens');
    input.props.onChange({ target: { value: '防抖' } });
    tree = rerender();
    assert(
      textOf(byClass(tree, 'cd-find-count')[0]).trim() === '1/2',
      'the counter counts matching messages: ' + textOf(byClass(tree, 'cd-find-count')[0]),
    );
    assert(byClass(tree, 'cd-mark').length > 0, 'the matching text is highlighted');
    input = byClass(tree, 'cd-find-input')[0];
    input.props.onKeyDown({ key: 'Enter', preventDefault() {}, stopPropagation() {} });
    tree = rerender();
    assert(
      textOf(byClass(tree, 'cd-find-count')[0]).trim() === '2/2',
      'Enter moves to the next match: ' + textOf(byClass(tree, 'cd-find-count')[0]),
    );
    input = byClass(tree, 'cd-find-input')[0];
    input.props.onKeyDown({ key: 'Escape', stopPropagation() {} });
    tree = rerender();
    assert(byClass(tree, 'cd-find').length === 0, 'Escape closes the find bar');
    console.log('PASS 29: a conversation can be searched in place');
  }

  /* --- 30. the model picker opens, lists the default and closes ------------ */
  {
    const session = mount();
    let tree = renderPanel(session);
    const chip = byClass(tree, 'cd-model-chip')[0];
    assert(chip, 'the composer offers a model chip');
    assert(textOf(chip).trim() === '默认模型', 'the chip names the fallback: ' + textOf(chip));
    click(chip);
    tree = rerender();
    assert(byClass(tree, 'cd-model-menu').length === 1, 'the model menu opens');
    assert(
      findByText(tree, '跟随默认').length >= 1,
      'the menu offers following the default, menu=' + JSON.stringify(textOf(byClass(tree, 'cd-model-menu')[0])),
    );
    const mask = byClass(tree, 'cd-model-mask')[0];
    click(mask);
    tree = rerender();
    assert(byClass(tree, 'cd-model-menu').length === 0, 'clicking the mask closes the menu');
    console.log('PASS 30: the model picker opens and closes');
  }

  /* --- 31. the model picker lists providers and persists a choice ---------- */
  {
    const catalog = {
      providers: [
        {
          id: 'deepseek',
          name: 'DeepSeek',
          models: [
            { id: 'deepseek-chat', name: 'DeepSeek Chat' },
            { id: 'deepseek-reasoner', name: 'DeepSeek Reasoner' },
          ],
        },
        { id: 'local', name: 'Local', models: [{ id: 'qwen3', name: 'Qwen3 32B' }] },
      ],
      current: { provider: 'deepseek', model: 'deepseek-chat' },
    };
    const session = mount(undefined, {
      fetch: async (url) => {
        if (String(url).indexOf('/models') >= 0) {
          return { ok: true, json: async () => catalog, text: async () => '{}' };
        }
        return { ok: true, json: async () => ({}), text: async () => '{}' };
      },
    });
    let tree = renderPanel(session);
    await wait(10);
    tree = rerender();
    assert(
      textOf(byClass(tree, 'cd-model-chip')[0]).trim() === 'DeepSeek Chat',
      'the chip shows the default model name: ' + textOf(byClass(tree, 'cd-model-chip')[0]),
    );
    click(byClass(tree, 'cd-model-chip')[0]);
    tree = rerender();
    assert(byClass(tree, 'cd-model-group').length === 2, 'providers are grouped in the menu');
    assert(findByText(tree, 'Qwen3 32B').length >= 1, 'provider models are listed');
    const localItem = byClass(tree, 'cd-session-menu-item').find((node) => textOf(node).trim() === 'Qwen3 32B');
    click(localItem);
    tree = rerender();
    assert(
      textOf(byClass(tree, 'cd-model-chip')[0]).trim() === 'Qwen3 32B',
      'the chip follows the picked model: ' + textOf(byClass(tree, 'cd-model-chip')[0]),
    );
    const stored = session.storage.get('deepseek-chat-ui.model.v1');
    assert(stored !== undefined && JSON.parse(stored).model === 'qwen3', 'the choice is persisted');
    console.log('PASS 31: the model picker lists providers and persists a choice');
  }

  /* --- 32. the settings page checks for updates ---------------------------- */
  {
    const session = mount(undefined, {
      fetch: async (url) => {
        if (String(url).indexOf('/update') >= 0) {
          return {
            ok: true,
            json: async () => ({ ok: true, version: '9.9.9', url: 'https://example.test/release' }),
            text: async () => '{}',
          };
        }
        return { ok: true, json: async () => ({}), text: async () => '{}' };
      },
    });
    let tree = renderPanel(session);
    click(byClass(tree, 'cd-settings')[0]);
    tree = rerender();
    const check = byClass(tree, 'cd-settings-update')[0];
    assert(check, 'the settings footer offers a check for updates action');
    click(check);
    await wait(10);
    tree = rerender();
    assert(
      findByText(tree, '新版本 v9.9.9').length >= 1,
      'a newer release is reported: ' + textOf(byClass(tree, 'cd-settings-update')[0]),
    );
    console.log('PASS 32: the settings page checks for updates');
  }

  /* --- 33. accessibility audit across the main surfaces -------------------- */
  {
    const nameOf = (node) => {
      const props = node.props || {};
      const aria = typeof props['aria-label'] === 'string' ? props['aria-label'].trim() : '';
      if (aria !== '') return aria;
      const title = typeof props.title === 'string' ? props.title.trim() : '';
      if (title !== '') return title;
      return textOf(node).trim();
    };
    const problemsOf = (tree) => {
      const problems = [];
      collect(tree, (node) => node.kind === 'host').forEach((node) => {
        const props = node.props || {};
        if (props['aria-hidden'] === 'true') return;
        if (node.type === 'button' && nameOf(node) === '') problems.push('unlabeled button');
        if (node.type === 'input' || node.type === 'textarea') {
          const label = typeof props['aria-label'] === 'string' ? props['aria-label'].trim() : '';
          const placeholder = typeof props.placeholder === 'string' ? props.placeholder.trim() : '';
          if (label === '' && placeholder === '') problems.push('unlabeled ' + node.type + '.' + (props.className || ''));
        }
        if (props.role === 'dialog' || props.role === 'alertdialog') {
          if (props['aria-modal'] !== 'true') problems.push('dialog without aria-modal');
          if (nameOf(node) === '') problems.push('unnamed dialog');
        }
      });
      return problems;
    };
    const check = (label, prepare) => {
      const session = mount();
      let tree = renderPanel(session);
      tree = prepare(tree);
      const problems = problemsOf(tree);
      assert(problems.length === 0, label + ': ' + problems.join(', '));
    };
    check('panel', (tree) => tree);
    check('session menu', (tree) => {
      click(byClass(tree, 'cd-item-menu')[0]);
      return rerender();
    });
    check('settings', (tree) => {
      click(byClass(tree, 'cd-settings')[0]);
      return rerender();
    });
    check('delete dialog', (tree) => {
      click(byClass(tree, 'cd-item-menu')[0]);
      tree = rerender();
      click(byClass(tree, 'cd-session-menu-item')[5]);
      return rerender();
    });
    check('find bar', (tree) => {
      click(byClass(tree, 'cd-item')[0]);
      tree = rerender();
      const button = collect(tree, (node) => node.kind === 'host' && node.props['aria-label'] === '查找')[0];
      click(button);
      return rerender();
    });
    check('model menu', (tree) => {
      click(byClass(tree, 'cd-model-chip')[0]);
      return rerender();
    });
    console.log('PASS 33: every surface exposes accessible names');
  }

  /* --- 34. token usage and context occupancy ------------------------------- */
  {
    const session = mount(
      {
        'deepseek-chat-ui.threads.v1': JSON.stringify([
          {
            id: 't-usage',
            title: '带用量的会话',
            updatedAt: 1700000000000,
            messages: [
              { id: 'u1', role: 'user', text: '你好', at: 1700000000000 },
              {
                id: 'a1',
                role: 'assistant',
                text: '你好呀',
                at: 1700000001000,
                usage: { inputTokens: 1000, cacheReadTokens: 200, outputTokens: 356, reasoningTokens: 120 },
              },
            ],
          },
        ]),
      },
      {
        fetch: async (url) => {
          if (String(url).indexOf('/models') >= 0) {
            return {
              ok: true,
              json: async () => ({
                providers: [],
                current: { provider: 'deepseek', model: 'deepseek-chat', contextWindow: 128000 },
              }),
              text: async () => '{}',
            };
          }
          return { ok: true, json: async () => ({}), text: async () => '{}' };
        },
      },
    );
    let tree = renderPanel(session);
    await wait(10);
    tree = rerender();
    click(byClass(tree, 'cd-item')[0]);
    tree = rerender();
    const usage = byClass(tree, 'cd-turn-usage')[0];
    assert(usage, 'the assistant turn shows token usage');
    assert(
      textOf(usage).trim() === '↑ 1.2K · ↓ 356',
      'usage reads the billed input and output: ' + textOf(usage),
    );
    assert(
      (usage.props.title || '').indexOf('缓存命中 17%') >= 0 || (usage.props.title || '').indexOf('缓存命中') >= 0,
      'the usage tooltip breaks down the counters: ' + usage.props.title,
    );
    const meter = byClass(tree, 'cd-meter')[0];
    assert(meter, 'the composer shows a context meter');
    assert(textOf(meter).trim() === '1%', 'occupancy is used/contextWindow: ' + textOf(meter));
    assert(
      (meter.props['aria-label'] || '').indexOf('上下文 1%') === 0,
      'the meter is announced with its reading: ' + meter.props['aria-label'],
    );
    console.log('PASS 34: token usage and context occupancy render');
  }

  /* --- 35. usage panels open with exact figures ---------------------------- */
  {
    const session = mount(
      {
        'deepseek-chat-ui.threads.v1': JSON.stringify([
          {
            id: 't-usage',
            title: '带用量的会话',
            updatedAt: 1700000000000,
            messages: [
              { id: 'u1', role: 'user', text: '你好', at: 1700000000000 },
              {
                id: 'a1',
                role: 'assistant',
                text: '你好呀',
                at: 1700000001000,
                usage: { inputTokens: 1000, cacheReadTokens: 200, cacheWriteTokens: 0, outputTokens: 356, reasoningTokens: 120 },
              },
            ],
          },
        ]),
      },
      {
        fetch: async (url) => {
          if (String(url).indexOf('/models') >= 0) {
            return {
              ok: true,
              json: async () => ({
                providers: [],
                current: { provider: 'deepseek', model: 'deepseek-chat', contextWindow: 128000 },
              }),
              text: async () => '{}',
            };
          }
          return { ok: true, json: async () => ({}), text: async () => '{}' };
        },
      },
    );
    let tree = renderPanel(session);
    await wait(10);
    tree = rerender();
    click(byClass(tree, 'cd-item')[0]);
    tree = rerender();

    click(byClass(tree, 'cd-turn-usage')[0]);
    tree = rerender();
    let panel = byClass(tree, 'cd-usage-panel')[0];
    assert(panel, 'the turn usage panel opens');
    const panelText = textOf(panel);
    assert(panelText.indexOf('本轮用量') >= 0, 'the panel is titled 本轮用量');
    assert(panelText.indexOf('未缓存输入') >= 0 && panelText.indexOf('缓存命中') >= 0, 'the panel lists the breakdown');
    assert(panelText.indexOf('17%') >= 0, 'the panel shows the cache-hit share');
    session.emitWindow('keydown', { key: 'Escape' });
    tree = rerender();
    assert(byClass(tree, 'cd-usage-panel').length === 0, 'Escape closes the usage panel');

    click(byClass(tree, 'cd-meter')[0]);
    tree = rerender();
    panel = byClass(tree, 'cd-usage-panel')[0];
    assert(panel, 'the context panel opens');
    assert(textOf(panel).indexOf('上下文用量') >= 0, 'the context panel is titled 上下文用量');
    assert(textOf(panel).indexOf('1%') >= 0, 'the context panel repeats the reading');
    console.log('PASS 35: usage panels open with exact figures');
  }

  /* --- 36. the context panel splits the prompt by origin ------------------- */
  {
    const session = mount(
      {
        'deepseek-chat-ui.threads.v1': JSON.stringify([
          {
            id: 't-breakdown',
            title: '带分项的会话',
            updatedAt: 1700000000000,
            messages: [
              { id: 'u1', role: 'user', text: '你好', at: 1700000000000 },
              {
                id: 'a1',
                role: 'assistant',
                text: '你好呀',
                at: 1700000001000,
                usage: { inputTokens: 1200, outputTokens: 356 },
                context: { system: 300, messages: 1200, tools: 0 },
              },
            ],
          },
        ]),
      },
      {
        fetch: async (url) => {
          if (String(url).indexOf('/models') >= 0) {
            return {
              ok: true,
              json: async () => ({
                providers: [],
                current: { provider: 'deepseek', model: 'deepseek-chat', contextWindow: 128000 },
              }),
              text: async () => '{}',
            };
          }
          return { ok: true, json: async () => ({}), text: async () => '{}' };
        },
      },
    );
    let tree = renderPanel(session);
    await wait(10);
    tree = rerender();
    click(byClass(tree, 'cd-item')[0]);
    tree = rerender();
    click(byClass(tree, 'cd-meter')[0]);
    tree = rerender();
    const panel = byClass(tree, 'cd-usage-panel')[0];
    assert(panel, 'the context panel opens');
    const text = textOf(panel);
    assert(text.indexOf('系统提示') >= 0, 'the panel names the system prompt: ' + text);
    assert(text.indexOf('对话内容') >= 0, 'the panel names the conversation part');
    assert(text.indexOf('工具调用') >= 0, 'the panel names the tool part');
    assert(byClass(panel, 'cd-usage-seg').length === 2, 'only non-zero parts draw a segment');
    console.log('PASS 36: the context panel splits the prompt by origin');
  }

  /* --- 37. the capsule keeps find and animates the sidebar toggle ---------- */
  {
    const session = mount();
    let tree = renderPanel(session);
    click(byClass(tree, 'cd-item')[0]);
    tree = rerender();
    assert(byClass(tree, 'cd-sider').length === 1, 'the sidebar starts open');
    let wrap = byClass(tree, 'cd-sider-wrap')[0];
    assert(wrap, 'the sidebar sits in an animated wrapper');
    assert(String(wrap.props.className).indexOf('cd-sider-wrap-open') >= 0, 'the wrapper starts open');
    assert(wrap.props['aria-hidden'] !== 'true', 'the open sidebar is exposed to assistive tech');
    let pill = byClass(tree, 'cd-pill')[0];
    assert(pill, 'the capsule is shown while the sidebar is open');
    const findOpen = collect(pill, (node) => node.kind === 'host' && node.props['aria-label'] === '查找')[0];
    assert(findOpen, 'the find action lives in the capsule when the sidebar is open');
    assert(
      collect(tree, (node) => node.kind === 'host' && node.props['aria-label'] === '查找').length === 1,
      'the find action is not duplicated',
    );
    const expandOff = collect(pill, (node) => node.kind === 'host' && node.props['aria-label'] === '打开边栏')[0];
    assert(
      expandOff && String(expandOff.props.className).indexOf('cd-pill-slot-off') >= 0,
      'the sidebar toggle collapses away while the sidebar is open',
    );

    const collapse = collect(tree, (node) => node.kind === 'host' && node.props['aria-label'] === '收起边栏')[0];
    assert(collapse, 'the sidebar offers a collapse action');
    click(collapse);
    tree = rerender();
    wrap = byClass(tree, 'cd-sider-wrap')[0];
    assert(wrap, 'the sidebar wrapper stays mounted so it can slide out');
    assert(String(wrap.props.className).indexOf('cd-sider-wrap-open') === -1, 'the wrapper collapses to width 0');
    assert(wrap.props['aria-hidden'] === 'true', 'the hidden sidebar is removed from assistive tech');
    assert(byClass(tree, 'cd-header-pill').length === 1, 'the header switches to the collapsed pill');
    pill = byClass(tree, 'cd-pill')[0];
    assert(pill, 'the capsule stays collapsed or open');
    const expandOn = collect(pill, (node) => node.kind === 'host' && node.props['aria-label'] === '打开边栏')[0];
    assert(
      expandOn && String(expandOn.props.className).indexOf('cd-pill-slot-off') === -1,
      'the sidebar toggle comes back in sync when the sidebar closes',
    );
    const findInPill = collect(pill, (node) => node.kind === 'host' && node.props['aria-label'] === '查找')[0];
    assert(findInPill, 'the find action stays in the capsule');
    click(findInPill);
    tree = rerender();
    assert(byClass(tree, 'cd-find').length === 1, 'the find bar opens from the capsule');
    console.log('PASS 37: the capsule keeps find and the sidebar slides in sync');
  }

  /* --- 38. capsule slots animate whenever the conversation changes --------- */
  {
    const session = mount();
    let tree = renderPanel(session);
    click(byClass(tree, 'cd-item')[0]);
    tree = rerender();
    const findSlot = () =>
      collect(
        byClass(tree, 'cd-pill')[0],
        (node) => node.kind === 'host' && node.props['aria-label'] === '查找',
      )[0];
    assert(findSlot(), 'the find slot is rendered');
    assert(
      String(findSlot().props.className).indexOf('cd-pill-slot-off') === -1,
      'the find slot starts open with history',
    );
    const newChat = collect(
      byClass(tree, 'cd-pill')[0],
      (node) => node.kind === 'host' && node.props['aria-label'] === '开启新对话',
    )[0];
    assert(newChat, 'the capsule offers a new chat action');
    click(newChat);
    tree = rerender();
    const collapsed = findSlot();
    assert(collapsed, 'the find slot stays mounted after starting a new chat');
    assert(
      String(collapsed.props.className).indexOf('cd-pill-slot-off') >= 0,
      'the find slot collapses through its animation class',
    );
    assert(collapsed.props['aria-hidden'] === 'true', 'the collapsed find slot leaves assistive tech');
    click(byClass(tree, 'cd-item')[0]);
    tree = rerender();
    assert(
      String(findSlot().props.className).indexOf('cd-pill-slot-off') === -1,
      'the find slot expands again once the conversation has history',
    );
    console.log('PASS 38: capsule slots animate whenever the conversation changes');
  }

  /* --- 39. import a DeepSeek app export ZIP -------------------------------- */
  {
    const session = mount();
    let tree = renderPanel(session);
    click(byClass(tree, 'cd-settings')[0]);
    tree = rerender();
    const modal = byClass(tree, 'cd-modal')[0];
    const input = byClass(modal, 'cd-file-input')[0];
    const official = {
      id: 'session-app-1',
      title: '来自 App 的会话',
      pinned: true,
      inserted_at: '2026-01-02T03:04:05.000Z',
      updated_at: '2026-01-02T03:05:00.000Z',
      messages: [
        {
          id: 1,
          parent_id: null,
          role: 'USER',
          inserted_at: '2026-01-02T03:04:05.000Z',
          fragments: [{ type: 'REQUEST', content: '你好，App' }],
        },
        {
          id: 2,
          parent_id: 1,
          role: 'ASSISTANT',
          inserted_at: '2026-01-02T03:04:04.995Z',
          fragments: [
            { type: 'THINK', content: '先想一想' },
            { type: 'RESPONSE', content: '你好，这是回答' },
            { type: 'FILE', files: [{ file_name: 'photo.webp', is_image: true }] },
          ],
        },
      ],
    };
    const archive = makeStoredZip([
      { name: 'manifest.json', text: JSON.stringify({ export_format_version: 3 }) },
      { name: 'chat_sessions/session-app-1.json', text: JSON.stringify(official) },
    ]);
    input.props.onChange({
      target: {
        files: [{ name: 'deepseek_data-2026-01-02.zip', arrayBuffer: async () => archive }],
        value: '',
      },
    });
    await wait(80);
    tree = rerender();
    assert(byClass(tree, 'cd-item').length === 6, 'the official export adds one conversation');
    const saved = storedThreads(session.storage);
    const imported = saved.find((thread) => thread.title === '来自 App 的会话');
    assert(imported, 'the official session title is kept');
    assert(imported.pinnedAt === Date.parse('2026-01-02T03:04:05.000Z'), 'the pinned flag survives');
    assert(imported.updatedAt === Date.parse('2026-01-02T03:05:00.000Z'), 'the updated time survives');
    assert(imported.messages.length === 2, 'both turns are imported');
    assert(imported.messages[0].text === '你好，App', 'the REQUEST fragment becomes the user text');
    assert(imported.messages[0].role === 'user', 'the parent chain keeps the user turn first');
    assert(
      imported.messages[1].role === 'assistant',
      'an assistant time stamped before its request must not reorder the pair',
    );
    assert(imported.messages[1].text === '你好，这是回答', 'the RESPONSE fragment becomes the answer');
    assert(imported.messages[1].reasoning === '先想一想', 'the THINK fragment becomes the reasoning block');
    assert(
      imported.messages[1].files && imported.messages[1].files[0].name === 'photo.webp',
      'the FILE fragment becomes an attachment chip',
    );
    console.log('PASS 39: a DeepSeek app export ZIP imports');
  }

  /* --- 40. a broken ZIP reports a readable reason -------------------------- */
  {
    const session = mount();
    let tree = renderPanel(session);
    click(byClass(tree, 'cd-settings')[0]);
    tree = rerender();
    const modal = byClass(tree, 'cd-modal')[0];
    const input = byClass(modal, 'cd-file-input')[0];
    input.props.onChange({
      target: {
        files: [{ name: 'broken.zip', arrayBuffer: async () => new ArrayBuffer(64) }],
        value: '',
      },
    });
    await wait(40);
    tree = rerender();
    const status = byClass(tree, 'cd-status')[0];
    assert(
      status && textOf(status).indexOf('无法识别这个 ZIP') >= 0,
      'a broken archive reports the readable reason: ' + (status ? textOf(status) : 'none'),
    );
    console.log('PASS 40: a broken ZIP reports a readable reason');
  }

  /* --- 41. a branched session imports only the active path ----------------- */
  {
    const session = mount();
    let tree = renderPanel(session);
    click(byClass(tree, 'cd-settings')[0]);
    tree = rerender();
    const modal = byClass(tree, 'cd-modal')[0];
    const input = byClass(modal, 'cd-file-input')[0];
    const branched = {
      id: 'session-branch',
      title: '分支会话',
      pinned: false,
      inserted_at: '2026-01-03T00:00:00.000Z',
      updated_at: '2026-01-03T00:10:00.000Z',
      current_message_id: 4,
      messages: [
        {
          id: 1,
          parent_id: null,
          role: 'USER',
          inserted_at: '2026-01-03T00:00:01.000Z',
          fragments: [{ type: 'REQUEST', content: '原问题' }],
        },
        {
          id: 2,
          parent_id: 1,
          role: 'ASSISTANT',
          inserted_at: '2026-01-03T00:00:02.000Z',
          fragments: [{ type: 'RESPONSE', content: '旧回答' }],
        },
        {
          id: 3,
          parent_id: 1,
          role: 'USER',
          inserted_at: '2026-01-03T00:05:00.000Z',
          fragments: [{ type: 'REQUEST', content: '改过的问题' }],
        },
        {
          id: 4,
          parent_id: 3,
          role: 'ASSISTANT',
          inserted_at: '2026-01-03T00:05:01.000Z',
          fragments: [{ type: 'RESPONSE', content: '新回答' }],
        },
      ],
    };
    const archive = makeStoredZip([
      { name: 'chat_sessions/session-branch.json', text: JSON.stringify(branched) },
    ]);
    input.props.onChange({
      target: {
        files: [{ name: 'branch.zip', arrayBuffer: async () => archive }],
        value: '',
      },
    });
    await wait(60);
    tree = rerender();
    const saved = storedThreads(session.storage);
    const imported = saved.find((thread) => thread.title === '分支会话');
    assert(imported, 'the branched session imports');
    assert(imported.messages.length === 3, 'only the active path is imported: ' + imported.messages.length);
    assert(
      JSON.stringify(imported.messages.map((message) => message.text)) ===
        JSON.stringify(['原问题', '改过的问题', '新回答']),
      'the active branch keeps its order: ' + JSON.stringify(imported.messages.map((m) => m.text)),
    );
    console.log('PASS 41: a branched session imports only the active path');
  }

  /* --- 42. images can be attached and shown in the chat -------------------- */
  {
    const session = mount();
    let tree = renderPanel(session);
    const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);
    const file = new Blob([png], { type: 'image/png' });
    file.name = '截图.png';
    const input = byClass(tree, 'cd-file-input')[0];
    input.props.onChange({ target: { files: [file], value: '' } });
    await wait(40);
    tree = rerender();
    assert(byClass(tree, 'cd-chip-image').length === 1, 'the composer shows an image chip');
    assert(
      byClass(tree, 'cd-send')[0].props.disabled === false,
      'an image without text still enables the send button',
    );
    click(byClass(tree, 'cd-send')[0]);
    await wait(560);
    tree = rerender();
    const saved = storedThreads(session.storage);
    const thread = saved.find((candidate) => candidate.messages.some((m) => m.images && m.images.length > 0));
    assert(thread, 'the sent message keeps its image reference');
    assert(thread.messages[0].images[0].name === '截图.png', 'the image keeps its name');
    assert(byClass(tree, 'cd-img-thumb').length >= 1, 'the bubble renders a thumbnail');
    click(byClass(tree, 'cd-img-btn')[0]);
    tree = rerender();
    assert(byClass(tree, 'cd-lightbox').length === 1, 'clicking a thumbnail opens the lightbox');
    session.emitWindow('keydown', { key: 'Escape' });
    tree = rerender();
    assert(byClass(tree, 'cd-lightbox').length === 0, 'Escape closes the lightbox');
    console.log('PASS 42: images can be attached and shown');
  }

  /* --- 43. imported app images become thumbnails --------------------------- */
  {
    const session = mount();
    let tree = renderPanel(session);
    click(byClass(tree, 'cd-settings')[0]);
    tree = rerender();
    const modal = byClass(tree, 'cd-modal')[0];
    const input = byClass(modal, 'cd-file-input')[0];
    const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);
    const official = {
      id: 'session-img',
      title: '带图片的 App 会话',
      pinned: false,
      inserted_at: '2026-01-04T00:00:00.000Z',
      updated_at: '2026-01-04T00:01:00.000Z',
      current_message_id: 1,
      messages: [
        {
          id: 1,
          parent_id: null,
          role: 'USER',
          inserted_at: '2026-01-04T00:00:01.000Z',
          fragments: [
            { type: 'REQUEST', content: '看这张图' },
            {
              type: 'FILE',
              files: [
                { file_name: 'pic.png', is_image: true, export_path: 'chat_sessions/session-img_files/pic.png' },
              ],
            },
          ],
        },
      ],
    };
    const archive = makeStoredZip([
      { name: 'chat_sessions/session-img.json', text: JSON.stringify(official) },
      { name: 'chat_sessions/session-img_files/pic.png', bytes: png },
    ]);
    input.props.onChange({
      target: { files: [{ name: 'img.zip', arrayBuffer: async () => archive }], value: '' },
    });
    await wait(100);
    tree = rerender();
    const saved = storedThreads(session.storage);
    const imported = saved.find((candidate) => candidate.title === '带图片的 App 会话');
    assert(imported, 'the image session imports');
    assert(
      imported.messages[0].images && imported.messages[0].images[0].name === 'pic.png',
      'the FILE fragment becomes a stored image',
    );
    assert(!imported.messages[0].files || imported.messages[0].files.length === 0, 'the image is not duplicated as a chip');
    const close = collect(modal, (node) => node.kind === 'host' && node.props['aria-label'] === '关闭')[0];
    if (close) click(close);
    tree = rerender();
    assert(byClass(tree, 'cd-img-thumb').length >= 1, 'the imported image renders as a thumbnail');
    console.log('PASS 43: imported app images become thumbnails');
  }

  /* --- 44. export in the official format and round-trip it ----------------- */
  {
    let captured = null;
    const session = mount(undefined, {
      fetch: async (url, init) => {
        if (String(url).indexOf('/export-official') >= 0) {
          captured = init && init.body ? new Uint8Array(init.body) : null;
          return {
            ok: true,
            json: async () => ({ path: '/tmp/deepseek_data.zip' }),
            text: async () => JSON.stringify({ path: '/tmp/deepseek_data.zip' }),
          };
        }
        return { ok: true, json: async () => ({}), text: async () => '{}' };
      },
    });
    let tree = renderPanel(session);
    const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);
    const image = new Blob([png], { type: 'image/png' });
    image.name = '导出图';
    byClass(tree, 'cd-file-input')[0].props.onChange({ target: { files: [image], value: '' } });
    await wait(40);
    tree = rerender();
    click(byClass(tree, 'cd-send')[0]);
    await wait(560);
    tree = rerender();
    click(byClass(tree, 'cd-settings')[0]);
    tree = rerender();
    const row = byClass(tree, 'cd-row').find((node) => textOf(node).indexOf('导出 DeepSeek 格式') >= 0);
    assert(row, 'the data pane offers the official export');
    click(byClass(row, 'cd-pill-btn')[0]);
    await wait(150);
    assert(
      captured !== null && captured.length > 2 && captured[0] === 0x50 && captured[1] === 0x4b,
      'the export produces a ZIP archive',
    );

    const other = mount({
      'deepseek-chat-ui.threads.v1': JSON.stringify(
        JSON.parse(session.storage.get('deepseek-chat-ui.threads.v1')).filter(
          (thread) => !thread.messages.some((m) => m.images && m.images.length),
        ),
      ),
    });
    let tree2 = renderPanel(other);
    click(byClass(tree2, 'cd-settings')[0]);
    tree2 = rerender();
    const modal = byClass(tree2, 'cd-modal')[0];
    const buffer = captured.buffer.slice(captured.byteOffset, captured.byteOffset + captured.byteLength);
    byClass(modal, 'cd-file-input')[0].props.onChange({
      target: { files: [{ name: 'roundtrip.zip', arrayBuffer: async () => buffer }], value: '' },
    });
    await wait(150);
    tree2 = rerender();
    const saved = storedThreads(other.storage);
    assert(saved && saved.length === 6, 'the archive imports back without duplicating history: ' + (saved ? saved.length : 'none'));
    const status = byClass(tree2, 'cd-status')[0];
    assert(
      status && textOf(status).indexOf('跳过 5 个重复') >= 0,
      'the round-trip recognizes the five known conversations: ' + (status ? textOf(status) : 'none'),
    );
    const withImage = saved.find((thread) => thread.messages.some((m) => m.images && m.images.length));
    assert(withImage, 'the image message survives the round-trip');
    assert(
      withImage.messages[0].images[0].name.indexOf('导出图') >= 0,
      'the image keeps its name through export and import',
    );
    console.log('PASS 44: export in the official format and round-trip it');
  }

  /* --- 45. attachments follow the official app limits ---------------------- */
  {
    let captured = null;
    const session = mount(undefined, {
      fetch: async (url, init) => {
        if (String(url).indexOf('/chat') >= 0) {
          captured = init && init.body ? JSON.parse(init.body) : null;
          return {
            ok: true,
            body: {
              getReader() {
                return { read: async () => ({ done: true }) };
              },
            },
          };
        }
        return { ok: true, json: async () => ({}), text: async () => '{}' };
      },
    });
    let tree = renderPanel(session);
    const bigText = 'A'.repeat(300 * 1024);
    const file = { name: 'big.txt', type: 'text/plain', size: bigText.length, text: async () => bigText };
    byClass(tree, 'cd-file-input')[0].props.onChange({ target: { files: [file], value: '' } });
    await wait(80);
    tree = rerender();
    assert(byClass(tree, 'cd-chip').length === 1, 'a 300 KB text file becomes one chip');
    click(byClass(tree, 'cd-send')[0]);
    await wait(560);
    assert(captured, 'the request payload is captured');
    const sent = captured.messages[captured.messages.length - 1].text;
    assert(sent.indexOf('A'.repeat(64)) >= 0, 'the attachment body reaches the request');
    assert(sent.indexOf('已截断') >= 0, 'the oversized attachment is truncated for the model');
    const saved = storedThreads(session.storage);
    const stored = saved.find((thread) => thread.messages.some((m) => m.files && m.files.length));
    assert(stored, 'the conversation keeps the attachment reference');
    assert(typeof stored.messages[0].files[0].fileId === 'string', 'large bodies live in IndexedDB');
    assert(stored.messages[0].files[0].text === '', 'the large body is not inlined into the message');
    assert(
      session.storage.get('deepseek-chat-ui.threads.v1').length < 64 * 1024,
      'localStorage stays small even with a 300 KB attachment',
    );

    tree = rerender();
    const hugeText = {
      name: 'huge.txt',
      type: 'text/plain',
      size: 33 * 1024 * 1024,
      text: async () => {
        throw new Error('the size is rejected before reading');
      },
    };
    byClass(tree, 'cd-file-input')[0].props.onChange({ target: { files: [hugeText], value: '' } });
    await wait(40);
    tree = rerender();
    const textToast = byClass(tree, 'cd-toast')[0];
    assert(
      textToast && textOf(textToast).indexOf('32 MB') >= 0,
      'a 33 MB text file is rejected with the app limit: ' + (textToast ? textOf(textToast) : 'none'),
    );

    const hugeImage = { name: 'huge.png', type: 'image/png', size: 65 * 1024 * 1024 };
    byClass(tree, 'cd-file-input')[0].props.onChange({ target: { files: [hugeImage], value: '' } });
    await wait(40);
    tree = rerender();
    const imageToast = byClass(tree, 'cd-toast')[0];
    assert(
      imageToast && textOf(imageToast).indexOf('64 MB') >= 0,
      'a 65 MB image is rejected with the app limit: ' + (imageToast ? textOf(imageToast) : 'none'),
    );
    console.log('PASS 45: attachments follow the official app limits');
  }

  /* --- 46. jump to bottom with a linear scroll ----------------------------- */
  {
    const session = mount();
    let tree = renderPanel(session);
    click(byClass(tree, 'cd-item')[0]);
    tree = rerender();
    const body = byClass(tree, 'cd-body')[0].dom;
    body.scrollHeight = 2000;
    body.clientHeight = 600;
    body.scrollTop = 0;
    byClass(tree, 'cd-body')[0].props.onScroll({ currentTarget: body });
    tree = rerender();
    const jump = byClass(tree, 'cd-jump')[0];
    assert(jump, 'the jump-to-bottom button renders');
    assert(
      String(jump.props.className).indexOf('cd-jump-on') >= 0,
      'the button appears once the list is scrolled up',
    );
    assert(jump.props['aria-hidden'] === 'false', 'the visible button is exposed to assistive tech');
    click(jump);
    await wait(420);
    tree = rerender();
    assert(body.scrollTop === 1400, 'the button scrolls to the bottom: ' + body.scrollTop);
    assert(
      String(byClass(tree, 'cd-jump')[0].props.className).indexOf('cd-jump-on') === -1,
      'the button hides again at the bottom',
    );
    console.log('PASS 46: jump to bottom with a linear scroll');
  }

  /* --- 47. the footer shows usage instead of the AI disclaimer ------------- */
  {
    const session = mount(
      {
        'deepseek-chat-ui.threads.v1': JSON.stringify([
          {
            id: 't-stats',
            title: '状态行',
            updatedAt: 1700000000000,
            messages: [
              { id: 's1', role: 'user', text: '你好', at: 1700000000000 },
              {
                id: 's2',
                role: 'assistant',
                text: '你好呀',
                at: 1700000000001,
                usage: { inputTokens: 1000, cacheReadTokens: 400, outputTokens: 200, totalTokens: 1600 },
              },
              { id: 's3', role: 'user', text: '再来', at: 1700000000002 },
              {
                id: 's4',
                role: 'assistant',
                text: '好的',
                at: 1700000000003,
                usage: { inputTokens: 500, cacheReadTokens: 600, outputTokens: 100, totalTokens: 1200 },
              },
            ],
          },
        ]),
      },
      {
        fetch: async (url) => {
          if (String(url).indexOf('/chat-replica/models') >= 0) {
            return {
              ok: true,
              json: async () => ({
                providers: [],
                current: { provider: 'deepseek', model: 'deepseek-chat', contextWindow: 128000 },
              }),
              text: async () => '{}',
            };
          }
          return { ok: true, json: async () => ({}), text: async () => '{}' };
        },
      },
    );
    let tree = renderPanel(session);
    click(byClass(tree, 'cd-item')[0]);
    await wait(20);
    tree = rerender();
    const stats = byClass(tree, 'cd-stats')[0];
    assert(stats, 'the composer footer renders a stats line');
    const statsText = textOf(stats);
    assert(statsText.indexOf('2 轮') >= 0, 'the stats line counts rounds: ' + statsText);
    assert(statsText.indexOf('2.8K tok') >= 0, 'the stats line sums tokens: ' + statsText);
    assert(statsText.indexOf('缓存命中 40%') >= 0, 'the stats line shows the cache share: ' + statsText);
    assert(byClass(stats, 'cd-meter').length === 1, 'the context ring moved into the stats line');
    assert(textOf(tree).indexOf('内容由 AI 生成') === -1, 'the AI disclaimer is gone');
    assert(byClass(tree, 'cd-caveat').length === 0, 'the old disclaimer element is gone');
    console.log('PASS 47: the footer shows usage instead of the AI disclaimer');
  }

  /* --- 48. the stats row opens DSH-style detail panels --------------------- */
  {
    const session = mount({
      'deepseek-chat-ui.threads.v1': JSON.stringify([
        {
          id: 't-panels',
          title: '二级面板',
          updatedAt: 1700000000000,
          messages: [
            { id: 'p1', role: 'user', text: '你好', at: 1700000000000 },
            {
              id: 'p2',
              role: 'assistant',
              text: '你好呀',
              at: 1700000000001,
              elapsed: 3000,
              ttft: 800,
              usage: { inputTokens: 1000, cacheReadTokens: 400, outputTokens: 200, totalTokens: 1600 },
            },
            { id: 'p3', role: 'user', text: '再来', at: 1700000000002 },
            {
              id: 'p4',
              role: 'assistant',
              text: '好的',
              at: 1700000000003,
              elapsed: 2000,
              ttft: 500,
              usage: { inputTokens: 500, cacheReadTokens: 600, outputTokens: 100, totalTokens: 1200 },
            },
          ],
        },
      ]),
    });
    let tree = renderPanel(session);
    click(byClass(tree, 'cd-item')[0]);
    tree = rerender();
    const buttons = byClass(tree, 'cd-stats-btn');
    assert(buttons.length >= 2, 'the stats row has clickable items');
    click(buttons[0]);
    tree = rerender();
    let panel = byClass(tree, 'cd-usage-panel')[0];
    assert(panel && panel.props['aria-label'] === '会话统计', 'the rounds item opens 会话统计');
    let text = textOf(panel);
    assert(text.indexOf('2 轮 · 4 条') >= 0, 'the panel summarizes rounds and messages: ' + text);
    assert(text.indexOf('模型用时') >= 0 && text.indexOf('5 秒') >= 0, 'the panel shows model time');
    assert(text.indexOf('首 token 平均') >= 0 && text.indexOf('0.7 秒') >= 0, 'the panel shows the average TTFT');
    assert(text.indexOf('输出速度') >= 0 && text.indexOf('81 tok/s') >= 0, 'the panel shows the output TPS');
    session.emitWindow('keydown', { key: 'Escape' });
    tree = rerender();
    assert(byClass(tree, 'cd-usage-panel').length === 0, 'Escape closes the session panel');

    click(byClass(tree, 'cd-stats-btn')[1]);
    tree = rerender();
    panel = byClass(tree, 'cd-usage-panel')[0];
    assert(panel && panel.props['aria-label'] === 'Token 用量', 'the token item opens Token 用量');
    text = textOf(panel);
    assert(text.indexOf('2,800 tok') >= 0, 'the panel shows the exact total: ' + text);
    assert(text.indexOf('40.0%') >= 0, 'the panel shows a one-decimal cache share');
    assert(text.indexOf('1,500') >= 0 && text.indexOf('1,000') >= 0 && text.indexOf('300') >= 0, 'the panel lists exact splits');
    session.emitWindow('keydown', { key: 'Escape' });
    tree = rerender();
    assert(byClass(tree, 'cd-usage-panel').length === 0, 'Escape closes the token panel');
    console.log('PASS 48: the stats row opens DSH-style detail panels');
  }

  console.log('\nALL CHECKS PASSED (' + checks + ' assertions)');
}

main().catch((error) => {
  console.error('\nFAILED after ' + checks + ' assertions');
  console.error(error && error.stack ? error.stack : error);
  process.exitCode = 1;
});
