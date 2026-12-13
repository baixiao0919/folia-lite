/**
 * 模组的 Node 兼容层。
 *
 * 市场里带 `node` 标签的模组（桌面端那批 taskbar / menubar / desktop-lyric 之类）在浏览器里
 * 加载会直接挂在 `import 'node:fs'` 这一步——WebView 解析不了这种 specifier。这里做两件事：
 *   1. 给常见的内置模块写一份最小实现，用 Blob URL 注册成可 import 的模块；
 *   2. 模组加载失败时把入口源码抓下来，把 `node:xxx` 换成 Blob URL、相对路径换成模组目录的
 *      绝对地址，再用 Blob 重新 import。
 * 这不是真的 Node 运行时：文件系统、子进程、原生扩展都没有，只保证纯前端的动画能跑起来。
 */

type ShimMap = Record<string, string>;

const shims: Record<string, string> = {
    path: `
const norm = (p) => String(p).replace(/\\\\/g, '/').replace(/\\/{2,}/g, '/');
const join = (...parts) => norm(parts.filter(Boolean).join('/')).replace(/\\/+/g, '/');
const dirname = (p) => { const v = norm(p).replace(/\\/+$/, ''); const i = v.lastIndexOf('/'); return i <= 0 ? (i === 0 ? '/' : '.') : v.slice(0, i); };
const basename = (p, ext) => { const v = norm(p).replace(/\\/+$/, ''); const b = v.slice(v.lastIndexOf('/') + 1); return ext && b.endsWith(ext) ? b.slice(0, -ext.length) : b; };
const extname = (p) => { const b = basename(p); const i = b.lastIndexOf('.'); return i <= 0 ? '' : b.slice(i); };
const resolve = (...parts) => { const segs = []; let absolute = false; parts.flatMap(x => String(x).split('/')).forEach(seg => { if (!seg || seg === '.') return; if (seg === '..') { if (segs.length) segs.pop(); return; } segs.push(seg); }); const joined = segs.join('/'); absolute = String(parts[parts.length - 1] ?? '').startsWith('/'); return (absolute ? '/' : '') + joined || '.'; };
const api = { sep: '/', delimiter: ':', join, dirname, basename, extname, resolve, normalize: norm, isAbsolute: (p) => String(p).startsWith('/'), relative: (a, b) => norm(b).replace(norm(a).replace(/\\/$/, '') + '/', '') };
api.posix = api;
api.win32 = api;
export default api;
export const { sep, delimiter, join: j, dirname: d } = api;
export { join, dirname, basename, extname, resolve, norm as normalize };
export const isAbsolute = api.isAbsolute;
export const relative = api.relative;
`,
    os: `
const api = { platform: () => 'android', type: () => 'Linux', arch: () => 'arm64', release: () => '0.0.0', hostname: () => 'folia', homedir: () => '/', tmpdir: () => '/tmp', EOL: '\\n', cpus: () => [], totalmem: () => 0, freemem: () => 0, endianness: () => 'LE' };
export default api;
export const { platform, type, arch, release, hostname, homedir, tmpdir, EOL, cpus, totalmem, freemem } = api;
`,
    events: `
class EventEmitter {
    constructor() { this._e = new Map(); }
    on(name, fn) { const list = this._e.get(name) ?? []; list.push(fn); this._e.set(name, list); return this; }
    addListener(name, fn) { return this.on(name, fn); }
    once(name, fn) { const wrap = (...args) => { this.off(name, wrap); fn(...args); }; return this.on(name, wrap); }
    off(name, fn) { const list = (this._e.get(name) ?? []).filter(item => item !== fn); this._e.set(name, list); return this; }
    removeListener(name, fn) { return this.off(name, fn); }
    removeAllListeners(name) { if (name) this._e.delete(name); else this._e.clear(); return this; }
    emit(name, ...args) { const list = this._e.get(name) ?? []; list.slice().forEach(fn => { try { fn(...args); } catch (error) { console.warn(error); } }); return list.length > 0; }
    listenerCount(name) { return (this._e.get(name) ?? []).length; }
    setMaxListeners() { return this; }
}
export { EventEmitter };
export default { EventEmitter };
`,
    util: `
const inspect = (value) => { try { return typeof value === 'string' ? value : JSON.stringify(value); } catch { return String(value); } };
const format = (first, ...rest) => { if (typeof first !== 'string') return [first, ...rest].map(inspect).join(' '); let i = 0; return first.replace(/%[sdifjo%]/g, (m) => m === '%%' ? '%' : inspect(rest[i++])); };
class TextEncoderShim { encode(text) { return new TextEncoder().encode(text); } }
export { inspect, format };
export const inherits = (ctor, base) => { ctor.prototype = Object.create(base.prototype); ctor.prototype.constructor = ctor; };
export const promisify = (fn) => (...args) => new Promise((resolve, reject) => fn(...args, (error, value) => error ? reject(error) : resolve(value)));
export const callbackify = (fn) => (...args) => { const cb = args.pop(); fn(...args).then(value => cb(null, value), error => cb(error)); };
export const isDeepStrictEqual = (a, b) => inspect(a) === inspect(b);
export const types = { isDate: (v) => v instanceof Date, isRegExp: (v) => v instanceof RegExp, isPromise: (v) => !!v && typeof v.then === 'function' };
export { TextEncoderShim as TextEncoder };
export default { inspect, format, inherits, promisify, callbackify, isDeepStrictEqual, types };
`,
    buffer: `
class Buffer extends Uint8Array {
    static from(value, encoding) {
        if (typeof value === 'string') {
            if (encoding === 'base64') { const raw = atob(value); const out = new Uint8Array(raw.length); for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i); return new Buffer(out); }
            return new Buffer(new TextEncoder().encode(value));
        }
        if (value instanceof ArrayBuffer) return new Buffer(new Uint8Array(value));
        if (ArrayBuffer.isView(value)) return new Buffer(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
        return new Buffer(Uint8Array.from(value ?? []));
    }
    static alloc(size, fill = 0) { const out = new Buffer(size); out.fill(fill); return out; }
    static concat(list) { const total = list.reduce((acc, item) => acc + item.length, 0); const out = new Buffer(total); let at = 0; list.forEach(item => { out.set(item, at); at += item.length; }); return out; }
    static isBuffer(value) { return value instanceof Buffer; }
    toString(encoding) {
        if (encoding === 'base64') { let text = ''; for (let i = 0; i < this.length; i += 1) text += String.fromCharCode(this[i]); return btoa(text); }
        if (encoding === 'hex') return Array.from(this).map(byte => byte.toString(16).padStart(2, '0')).join('');
        return new TextDecoder().decode(this);
    }
}
export { Buffer };
export default { Buffer };
`,
    crypto: `
export const randomUUID = () => (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); }));
export const randomBytes = (size) => { const out = new Uint8Array(size); if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(out); else for (let i = 0; i < size; i += 1) out[i] = Math.random() * 256 | 0; return out; };
export const getRandomValues = (array) => { if (globalThis.crypto?.getRandomValues) return globalThis.crypto.getRandomValues(array); for (let i = 0; i < array.length; i += 1) array[i] = Math.random() * 256 | 0; return array; };
export const createHash = () => { throw new Error('crypto.createHash 在兼容层里不可用'); };
export const webcrypto = globalThis.crypto;
export default { randomUUID, randomBytes, getRandomValues, createHash, webcrypto };
`,
    fs: `
const fail = () => { throw new Error('兼容层没有文件系统，请在模组里用 fetch 读文件'); };
export const existsSync = () => false;
export const readFileSync = fail;
export const writeFileSync = fail;
export const mkdirSync = fail;
export const readdirSync = () => [];
export const statSync = fail;
export const promises = { readFile: async () => fail(), writeFile: async () => fail(), readdir: async () => [], stat: async () => fail(), mkdir: async () => fail(), access: async () => fail() };
export default { existsSync, readFileSync, writeFileSync, mkdirSync, readdirSync, statSync, promises };
`,
    url: `
export const URL = globalThis.URL;
export const URLSearchParams = globalThis.URLSearchParams;
export const fileURLToPath = (value) => String(value).replace(/^file:\\/\\//, '');
export const pathToFileURL = (value) => new globalThis.URL('file://' + String(value).replace(/^\\/+/, '/'));
export default { URL, URLSearchParams, fileURLToPath, pathToFileURL };
`,
    stream: `
class Readable { constructor() { this._data = ''; } push() { return true; } on() { return this; } pipe(target) { return target; } destroy() {} }
class Writable { write() { return true; } end() {} on() { return this; } destroy() {} }
export { Readable, Writable };
export default { Readable, Writable };
`,
    process: `
const listeners = [];
const proc = {
    platform: 'android',
    env: { NODE_ENV: 'production' },
    argv: ['folia'],
    version: 'v22.0.0',
    versions: { node: '22.0.0' },
    nextTick: (fn, ...args) => Promise.resolve().then(() => fn(...args)),
    cwd: () => '/',
    on: (name, fn) => { listeners.push([name, fn]); return proc; },
    off: () => proc,
    exit: () => undefined,
    hrtime: Object.assign((prev) => { const now = performance.now(); const value = [Math.floor(now / 1000), Math.round((now % 1000) * 1e6)]; return prev ? [value[0] - prev[0], value[1] - prev[1]] : value; }, { bigint: () => BigInt(Math.round(performance.now() * 1e6)) }),
    memoryUsage: () => ({ heapUsed: 0, heapTotal: 0, rss: 0 }),
    stdout: { write: (line) => { console.log(line); return true; }, isTTY: false },
    stderr: { write: (line) => { console.warn(line); return true; }, isTTY: false },
    emitWarning: (message) => console.warn(message),
};
export default proc;
`,
};

const urls: ShimMap = {};
const aliases: Record<string, string> = {
    'fs/promises': 'fs',
    'node:fs/promises': 'fs',
    timers: '',
    'timers/promises': '',
    assert: '',
    querystring: '',
    string_decoder: '',
    tty: '',
    child_process: '',
};

const makeUrl = (code: string) => URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));

/** 取某个内置模块的 Blob URL；没有对应实现就返回空串。 */
export function nodeShimUrl(specifier: string): string {
    const name = specifier.replace(/^node:/, '');
    const mapped = aliases[name] ?? name;
    if (!mapped) return '';
    if (!shims[mapped]) return '';
    if (!urls[mapped]) urls[mapped] = makeUrl(shims[mapped]);
    return urls[mapped];
}

/** 装上 process / Buffer 这些全局，模组里直接 `process.env` 也不至于炸。 */
export function installNodeGlobals(): void {
    const scope = window as unknown as Record<string, unknown>;
    if (!scope.process) {
        const url = nodeShimUrl('process');
        if (url) {
            void import(/* @vite-ignore */ url).then(module => { scope.process = (module as { default?: unknown }).default; }).catch(() => undefined);
        }
    }
}

const NODE_BUILTINS = new Set([
    'assert', 'buffer', 'child_process', 'crypto', 'events', 'fs', 'http', 'https', 'module', 'net',
    'os', 'path', 'process', 'querystring', 'stream', 'string_decoder', 'timers', 'tty', 'url', 'util', 'zlib',
]);

const rewriteSpecifier = (specifier: string, base: string): string => {
    if (specifier.startsWith('node:')) return nodeShimUrl(specifier) || specifier;
    if (NODE_BUILTINS.has(specifier)) return nodeShimUrl(specifier) || specifier;
    if (specifier.startsWith('./') || specifier.startsWith('../')) return new URL(specifier, base).href;
    if (specifier.startsWith('/')) return new URL(specifier, window.location.origin).href;
    return specifier;
};

/** 把源码里的 import/export 路径换成能直接 import 的地址。 */
export function rewriteNodeImports(code: string, base: string): string {
    return code
        .replace(/(\bfrom\s*)(['"])([^'"]+)\2/g, (_all, head, quote, spec) => `${head}${quote}${rewriteSpecifier(spec, base)}${quote}`)
        .replace(/(\bimport\s*\(\s*)(['"])([^'"]+)\2(\s*\))/g, (_all, head, quote, spec, tail) => `${head}${quote}${rewriteSpecifier(spec, base)}${quote}${tail}`)
        .replace(/(\bimport\s+)(['"])([^'"]+)\2/g, (_all, head, quote, spec) => `${head}${quote}${rewriteSpecifier(spec, base)}${quote}`);
}

/** 直接 import；失败就抓源码、换路径、走 Blob 再来一次。 */
export async function importModModule(url: string): Promise<{ default?: (folium: unknown) => void | (() => unknown) }> {
    installNodeGlobals();
    try {
        return await import(/* @vite-ignore */ url) as { default?: (folium: unknown) => void | (() => unknown) };
    } catch (first) {
        const response = await fetch(url);
        if (!response.ok) throw first;
        const code = rewriteNodeImports(await response.text(), url);
        const blob = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
        try {
            return await import(/* @vite-ignore */ blob) as { default?: (folium: unknown) => void | (() => unknown) };
        } finally {
            window.setTimeout(() => URL.revokeObjectURL(blob), 30_000);
        }
    }
}