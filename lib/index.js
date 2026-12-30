/**
 * dsh-ark-image host plugin.
 *
 * 不依赖任何 DSH 私有模块：只通过 ctx.webServer / ctx.sessions / ctx.attachments 的公开契约接入。
 * Node 内置 fetch 负责调用火山方舟；API Key 永不回传、永不写日志。
 */

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

import {
  ArkImageError,
  DEFAULT_CONFIG,
  DEFAULT_MODEL,
  LIMITS,
  MEDIA_EXT,
  PROVIDER_PRESETS,
  buildCatalog,
  cleanText,
  coerceConfig,
  effectiveApiKey,
  formatBytes,
  getProviderPreset,
  isImageInputUnsupported,
  isRecord,
  mediaTypeFromExtension,
  mergeConfig,
  modelSupportsOutputFormat,
  normalizeModelEntry,
  parseReference,
  providerLabel,
  providerProtocol,
  publicConfig,
  publicError,
  publicLastRequest,
  resolveModels,
  sleep,
  sniffImageMediaType,
  taskKey,
  isValidClientRequestId,
  trimTrailingSlash,
  upstreamError,
} from './ark.js';

export const name = 'dsh-ark-image';
// Route admission is provided by ctx.webServer (default auth: 'required') in
// DSH 0.3.x. That release removed Connection.requestRejection; handlers get an
// already-authenticated Peer as their third argument, so no manual fence is needed.
export const inject = ['webServer', 'sessions', 'attachments'];

const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROUTE = '/dsh-ark-image/api';
// 版本单一来源：package.json。避免 health/设置页与市场索引各说各话。
const VERSION = String(readJsonFileSync(path.join(PKG_ROOT, 'package.json'), {}).version || '0.0.0');
const PLUGIN_LABEL = 'dsh-ark-image';
// 客户端会用它把“生成结果”识别为 DeepSeek 输出节点；它仍存为普通 user/message，
// 所以插件禁用/卸载后，核心渲染器仍能把图片和记录完整显示出来。
const OUTPUT_PRODUCER = 'dsh-ark-image';
const MAX_RESULTS = 200;
// /results 的兼容默认条数：旧客户端不带 limit 时仍只取最近 100 条；结果管理页会显式传 limit=200。
const DEFAULT_RESULTS_LIMIT = 100;
const MAX_TASKS = 200;
const TASK_FAILURE_TTL_MS = 10 * 60 * 1000;
const MAX_CONFIG_BODY = 256 * 1024;
const IMAGE_FILE_RE = /^[0-9a-f-]{36}(?:-ref-[0-9]+)?\.(?:jpeg|png|webp|gif)$/;
const REFERENCE_ONLY_MEDIA = /^image\/(?:png|jpeg|webp|gif)$/;

function readJsonFileSync(file, fallback) {
  try {
    const raw = fs.readFileSync(file, 'utf8');
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function writeJsonAtomicSync(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf8');
  try {
    fs.renameSync(tmp, file);
  } catch {
    fs.copyFileSync(tmp, file);
    fs.rmSync(tmp, { force: true });
  }
}

async function writeJsonAtomic(file, value) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(value, null, 2), 'utf8');
  try {
    await fsp.rename(tmp, file);
  } catch {
    await fsp.copyFile(tmp, file);
    await fsp.rm(tmp, { force: true });
  }
}

function safeOrigin(url) {
  try {
    return new URL(url).origin;
  } catch {
    return '(invalid url)';
  }
}

function timeoutError(ms, hint = '') {
  return new ArkImageError(
    'timeout',
    '生图请求超时',
    `上游在 ${Math.max(1, Math.round(ms / 1000))} 秒内没有返回结果。请稍后重试，或在设置里调大超时时间。`,
    { status: 504, retryable: true, hint: hint || '可以缩小图片尺寸、减少参考图数量后重试。' },
  );
}

function missingKeyError() {
  return new ArkImageError(
    'missing_api_key',
    '还没有配置生图 API Key',
    '请先打开“生图设置”，填写 API Key 并保存，然后再发送提示词。',
    { status: 400, hint: '也可以设置环境变量 ARK_API_KEY（设置里的 Key 优先）。' },
  );
}

function safeJsonSummary(value) {
  try {
    return JSON.stringify(value).slice(0, 600);
  } catch {
    return '';
  }
}

function modeLabel(mode) {
  if (mode === 'image') return '图生图';
  if (mode === 'text-fallback') return '图生图降级 · 文生图';
  return '文生图';
}

function logInfo(ctx, ...args) {
  try {
    const logger = ctx.logger;
    if (logger && typeof logger.info === 'function') logger.info(`[${PLUGIN_LABEL}]`, ...args);
    else if (typeof logger === 'function') logger(PLUGIN_LABEL).info(...args);
  } catch {
    /* 日志失败不影响功能 */
  }
}

function logWarn(ctx, ...args) {
  try {
    const logger = ctx.logger;
    if (logger && typeof logger.warn === 'function') logger.warn(`[${PLUGIN_LABEL}]`, ...args);
    else if (typeof logger === 'function') logger(PLUGIN_LABEL).warn(...args);
  } catch {
    /* ignore */
  }
}

/**
 * 读取 HTTP 请求体。超过上限时抛出结构化 413，不把超大 body 全读进内存。
 */
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let failed = false;
    const chunks = [];
    req.on('data', (chunk) => {
      if (failed) return;
      size += chunk.length;
      if (size > limit) {
        failed = true;
        // 立刻停止读上传流：不再把剩余几百 MB 收进内存/空转，响应 413 后由 Node 关闭连接。
        try { req.pause(); } catch { /* ignore */ }
        reject(new ArkImageError(
          'payload_too_large',
          '请求内容过大',
          `请求体超过 ${formatBytes(limit)} 限制。请减少参考图数量，或换一张更小的图片后重试。`,
          { status: 413 },
        ));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!failed) resolve(Buffer.concat(chunks));
    });
    req.on('error', (err) => {
      if (!failed) {
        failed = true;
        reject(new ArkImageError('bad_request', '读取请求失败', `浏览器请求在传输中中断：${err?.message || err}`, { status: 400 }));
      }
    });
  });
}

async function readJsonBody(req, limit) {
  const buf = await readBody(req, limit);
  if (!buf.length) return {};
  let value;
  try {
    value = JSON.parse(buf.toString('utf8'));
  } catch {
    throw new ArkImageError('invalid_json', '请求 JSON 格式错误', '请求体不是合法的 JSON，无法处理。', { status: 400 });
  }
  if (!isRecord(value)) {
    throw new ArkImageError('invalid_json', '请求 JSON 格式错误', '请求体必须是一个 JSON 对象。', { status: 400 });
  }
  return value;
}

export function apply(ctx) {
  const webServer = ctx.webServer || (typeof ctx.get === 'function' ? ctx.get('webServer') : undefined);
  if (!webServer || typeof webServer.register !== 'function') {
    throw new Error('dsh-ark-image: webServer service is unavailable; the plugin cannot mount its routes');
  }

  const dataDirOverride = typeof process.env.DSH_ARK_IMAGE_DATA_DIR === 'string' ? process.env.DSH_ARK_IMAGE_DATA_DIR.trim() : '';
  const dataDir = dataDirOverride ? path.resolve(dataDirOverride) : path.join(PKG_ROOT, 'data');
  const imagesDir = path.join(dataDir, 'images');
  const configFile = path.join(dataDir, 'config.json');
  const cacheFile = path.join(dataDir, 'models-cache.json');
  const resultsFile = path.join(dataDir, 'results.json');
  fs.mkdirSync(imagesDir, { recursive: true });

  let config = coerceConfig(readJsonFileSync(configFile, null));
  let cache = readJsonFileSync(cacheFile, null);
  if (!isRecord(cache) || !Array.isArray(cache.models)) cache = { baseUrl: '', fetchedAt: null, models: [] };
  let results = readJsonFileSync(resultsFile, []);
  if (!Array.isArray(results)) results = [];

  // 幂等任务登记：clientRequestId → 已完成结果 / 进行中任务 / 近期失败。
  const tasksFile = path.join(dataDir, 'tasks.json');
  const completedTasks = new Map();
  {
    const rawTasks = readJsonFileSync(tasksFile, null);
    const list = isRecord(rawTasks) && Array.isArray(rawTasks.completed) ? rawTasks.completed : Array.isArray(rawTasks) ? rawTasks : [];
    for (const t of list) {
      if (isRecord(t) && typeof t.key === 'string' && typeof t.resultId === 'string' && t.key.includes('\u0000')) {
        completedTasks.set(t.key, { resultId: t.resultId, createdAt: typeof t.createdAt === 'string' ? t.createdAt : '' });
      }
    }
  }
  const runningTasks = new Map();
  const recentTaskFailures = new Map();

  // 「上次请求」：每个会话最近一次生图请求（不论成功、失败还是取消），是「重新生成」的基准。
  // 失败/取消时暂时保存的参考图文件仍留在 imagesDir 里，供“原样重新生成”取回；
  // 成功后被正式结果自己的参考图文件取代。
  const MAX_LAST_REQUESTS = 200;
  const lastRequestsFile = path.join(dataDir, 'last-requests.json');
  const lastRequests = new Map();
  {
    const rawLast = readJsonFileSync(lastRequestsFile, null);
    const list = isRecord(rawLast) && Array.isArray(rawLast.requests) ? rawLast.requests : Array.isArray(rawLast) ? rawLast : [];
    for (const r of list) {
      if (isRecord(r) && typeof r.sessionId === 'string' && r.sessionId && typeof r.requestId === 'string' && r.requestId && typeof r.prompt === 'string' && r.prompt) {
        lastRequests.set(r.sessionId, r);
      }
    }
  }

  function imageFileUsedByResult(file) {
    return results.some((res) => res && Array.isArray(res.references) && res.references.some((x) => x && x.file === file));
  }

  function deleteRequestRefFile(file) {
    if (typeof file !== 'string' || !IMAGE_FILE_RE.test(file)) return;
    if (imageFileUsedByResult(file)) return;
    try {
      fs.unlinkSync(path.join(imagesDir, file));
    } catch {
      /* 临时参考图缺失不影响主流程 */
    }
  }

  async function persistLastRequests() {
    try {
      while (lastRequests.size > MAX_LAST_REQUESTS) {
        const oldestKey = lastRequests.keys().next().value;
        const old = lastRequests.get(oldestKey);
        if (old && old.refTag && Array.isArray(old.references)) {
          for (const r of old.references) {
            if (r && typeof r.file === 'string' && r.file.startsWith(`${old.refTag}-`)) deleteRequestRefFile(r.file);
          }
        }
        lastRequests.delete(oldestKey);
      }
      await writeJsonAtomic(lastRequestsFile, { requests: Array.from(lastRequests.values()) });
    } catch (err) {
      log('warn', 'failed to persist last-requests.json:', err?.message || err);
    }
  }

  function pruneTaskFailures() {
    const now = Date.now();
    for (const [k, v] of recentTaskFailures) {
      if (now - v.at > TASK_FAILURE_TTL_MS) recentTaskFailures.delete(k);
    }
  }

  async function persistTasks() {
    const list = [];
    for (const [key, v] of completedTasks) {
      const [sessionId, clientRequestId] = key.split('\u0000');
      list.push({ key, sessionId, clientRequestId, resultId: v.resultId, createdAt: v.createdAt });
    }
    try {
      await writeJsonAtomic(tasksFile, { completed: list.slice(0, MAX_TASKS) });
    } catch (err) {
      log('warn', 'failed to persist tasks.json:', err?.message || err);
    }
  }

  const inflight = new Set();

  function log(level, ...args) {
    if (level === 'warn') logWarn(ctx, ...args);
    else logInfo(ctx, ...args);
  }

  /* ------------------------------ 配置与目录状态 ------------------------------ */

  function cacheMatchesConfig() {
    return !!cache.baseUrl
      && cache.baseUrl === config.baseUrl
      && (cache.provider || 'ark') === (config.provider || 'ark');
  }

  function remoteEntries() {
    return cacheMatchesConfig() ? cache.models : [];
  }

  function catalogNow() {
    return buildCatalog(config, remoteEntries());
  }

  function statePayload(extra = {}) {
    const models = catalogNow();
    return {
      ok: true,
      app: { name: PLUGIN_LABEL, version: VERSION, route: ROUTE },
      config: publicConfig(config),
      configured: !!config.configuredAt,
      models,
      resolved: resolveModels(config, models),
      providers: PROVIDER_PRESETS.map((p) => ({
        id: p.id, label: p.label, protocol: p.protocol, baseUrl: p.baseUrl,
        hint: p.hint, keyHint: p.keyHint, sampleModels: [...p.sampleModels],
      })),
      fetchedAt: cacheMatchesConfig() ? cache.fetchedAt || null : null,
      cacheBaseUrl: cache.baseUrl || null,
      limits: { ...LIMITS, maxResults: MAX_RESULTS },
      ...extra,
    };
  }

  function publicResult(record) {
    const imageUrl = `${ROUTE}/image/${record.imageFile}`;
    return {
      id: record.id,
      index: Number.isFinite(record.index) ? record.index : 1,
      count: Number.isFinite(record.count) ? record.count : 1,
      groupId: record.groupId || null,
      sessionId: record.sessionId || '',
      prompt: record.prompt,
      referenceNote: record.referenceNote || '',
      referenceNoteUsed: record.referenceNoteUsed === true,
      mode: record.mode,
      modeLabel: modeLabel(record.mode),
      fallback: record.fallback || null,
      provider: record.provider || 'ark',
      model: record.model,
      modelSource: record.modelSource || '',
      requestedModel: record.requestedModel || null,
      requestedModelSource: record.requestedModelSource || '',
      createdAt: record.createdAt,
      executionMs: record.executionMs ?? null,
      durationMs: record.executionMs ?? null,
      bytes: record.bytes,
      mediaType: record.mediaType,
      width: record.width ?? null,
      height: record.height ?? null,
      imageUrl,
      downloadUrl: `${imageUrl}?download=1`,
      references: Array.isArray(record.references)
        ? record.references.map((r) => ({ url: `${ROUTE}/image/${r.file}`, mediaType: r.mediaType, name: r.name || '' }))
        : [],
      appended: record.appended === true,
      messageId: record.messageId || null,
      eventSeq: record.eventSeq ?? null,
      appendedAt: record.appendedAt || null,
      persistWarning: record.persistWarning || null,
    };
  }

  // 同一次「一次出多张」的结果共享 groupId；回放 / 任务轮询时把整组结果都带回去。
  function resultGroupOf(primary) {
    if (!primary) return [];
    if (!primary.groupId) return [primary];
    const group = results.filter((r) => r && r.groupId === primary.groupId);
    if (!group.length) return [primary];
    return group.slice().sort((a, b) => (a.index || 0) - (b.index || 0));
  }

  async function persistResults() {
    try {
      await writeJsonAtomic(resultsFile, results.slice(0, MAX_RESULTS));
      return true;
    } catch (err) {
      log('warn', 'failed to persist results.json:', err?.message || err);
      return false;
    }
  }

  /* ------------------------------ 上游 HTTP ------------------------------ */

  /**
   * 限长读取上游响应体：先看 content-length，再流式累计，超限立即 cancel。
   * 避免 resp.text()/arrayBuffer() 在异常上游下把几百 MB 一次性读进内存。
   */
  async function readResponseBuffer(resp, cap, tooLarge) {
    const declared = Number(resp.headers.get('content-length') || 0);
    if (Number.isFinite(declared) && declared > cap) throw tooLarge();
    if (!resp.body || typeof resp.body.getReader !== 'function') {
      const buf = Buffer.from(await resp.arrayBuffer());
      if (buf.length > cap) throw tooLarge();
      return buf;
    }
    const reader = resp.body.getReader();
    const chunks = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > cap) {
        try { await reader.cancel(); } catch { /* ignore */ }
        throw tooLarge();
      }
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks, size);
  }

  /**
   * 把「客户端连接」与「后台任务」两个信号合起来：
   * 只有取消接口 / 插件卸载才会真正终止上游调用，浏览器断开连接不再 abort 生成。
   */
  function mergedSignal(outer, inner) {
    if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.any === 'function') {
      try {
        return AbortSignal.any([outer, inner]);
      } catch {
        /* 回退到手动合并 */
      }
    }
    const c = new AbortController();
    const fire = () => {
      try {
        c.abort();
      } catch {
        /* ignore */
      }
    };
    for (const s of [outer, inner]) {
      if (!s) continue;
      if (s.aborted) fire();
      else s.addEventListener('abort', fire, { once: true });
    }
    return c.signal;
  }

  async function fetchText(url, init, timeoutMs, outerSignal, displayTimeoutMs = timeoutMs) {
    const budget = Math.max(1, Math.floor(timeoutMs));
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        controller.abort();
      } catch {
        /* ignore */
      }
    }, budget);
    const onAbort = () => {
      try {
        controller.abort();
      } catch {
        /* ignore */
      }
    };
    if (outerSignal) {
      if (outerSignal.aborted) onAbort();
      else outerSignal.addEventListener('abort', onAbort, { once: true });
    }
    try {
      const resp = await fetch(url, { ...init, signal: controller.signal });
      const text = (await readResponseBuffer(resp, LIMITS.maxBodyBytes, () => new ArkImageError(
        'payload_too_large',
        '上游响应过大',
        `上游返回的响应体超过 ${formatBytes(LIMITS.maxBodyBytes)}，插件拒绝整体读入内存。`,
        { status: 502 },
      ))).toString('utf8');
      const headers = {};
      resp.headers.forEach((value, key) => {
        headers[String(key).toLowerCase()] = value;
      });
      return { status: resp.status, headers, text, url: resp.url || url };
    } catch (err) {
      // 限长/取消这类已有明确语义的错误原样抛出，别折成 network_error。
      if (err instanceof ArkImageError) throw err;
      if (timedOut) throw timeoutError(displayTimeoutMs);
      if (outerSignal && outerSignal.aborted) {
        throw new ArkImageError('cancelled', '生成已取消', '请求已经取消，不再等待上游返回结果。', { status: 499 });
      }
      const cause = err?.cause?.code || err?.code || err?.message || 'unknown';
      throw new ArkImageError(
        'network_error',
        '无法连接上游服务',
        `连接 ${safeOrigin(url)} 失败（${cause}）。请检查本机网络、代理，以及设置里的 Base URL 是否可访问。`,
        { status: 502, retryable: true, detail: String(cause), hint: '如果开了代理，请确认运行 DeepSeek Harness 的 Node 进程能访问该厂商的 API 域名。' },
      );
    } finally {
      clearTimeout(timer);
      if (outerSignal) outerSignal.removeEventListener('abort', onAbort);
    }
  }

  async function fetchImageBytes(url, init, timeoutMs, outerSignal, displayTimeoutMs) {
    if (!/^https?:\/\//i.test(String(url || ''))) {
      throw new ArkImageError('download_error', '生成图片的下载地址无效', '上游返回的图片地址不是 http(s) URL，无法下载。', { status: 502 });
    }
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        controller.abort();
      } catch {
        /* ignore */
      }
    }, Math.max(1, Math.floor(timeoutMs)));
    const onAbort = () => {
      try {
        controller.abort();
      } catch {
        /* ignore */
      }
    };
    if (outerSignal) {
      if (outerSignal.aborted) onAbort();
      else outerSignal.addEventListener('abort', onAbort, { once: true });
    }
    try {
      const resp = await fetch(url, { ...init, signal: controller.signal });
      if (!resp.ok) {
        const text = await resp.text().catch(() => '');
        throw new ArkImageError(
          'download_error',
          '图片下载失败',
          `上游已经生成图片，但下载结果文件时返回 HTTP ${resp.status}。图片地址可能有时效，请重试生成。`,
          { status: 502, detail: text.slice(0, 300), retryable: resp.status >= 500 || resp.status === 429 },
        );
      }
      // 流式限长读取：content-length 缺失或撒谎时也不会把超大响应整体读进内存。
      return await readResponseBuffer(resp, LIMITS.maxImageBytes, () => new ArkImageError(
        'image_too_large',
        '生成的图片过大',
        `上游返回的图片超过 ${formatBytes(LIMITS.maxImageBytes)}，插件无法安全接收。请降低图片尺寸后重试。`,
        { status: 413 },
      ));
    } catch (err) {
      if (err instanceof ArkImageError) throw err;
      if (timedOut) throw timeoutError(displayTimeoutMs, '图片已生成，但下载步骤超时；可以直接重试生成。');
      if (outerSignal && outerSignal.aborted) {
        throw new ArkImageError('cancelled', '生成已取消', '请求已经取消，不再等待下载。', { status: 499 });
      }
      const cause = err?.cause?.code || err?.code || err?.message || 'unknown';
      throw new ArkImageError(
        'download_error',
        '图片下载失败',
        `上游已生成图片，但下载结果时网络出错（${cause}）。请检查网络后重试。`,
        { status: 502, retryable: true, detail: String(cause) },
      );
    } finally {
      clearTimeout(timer);
      if (outerSignal) outerSignal.removeEventListener('abort', onAbort);
    }
  }

  /** 按厂商协议拼「列模型」请求：Gemini 用 x-goog-api-key，其余走 Bearer。 */
  function modelListRequest(cfg, key) {
    if (providerProtocol(cfg.provider) === 'gemini') {
      return { url: `${cfg.baseUrl}/models`, headers: { 'x-goog-api-key': key, Accept: 'application/json' } };
    }
    return { url: `${cfg.baseUrl}/models`, headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' } };
  }

  /** 不同厂商的模型列表结构差异：OpenAI 系是 data[]，Gemini 是 models[]（name 带 models/ 前缀）。 */
  function modelArrayOf(json) {
    const list = Array.isArray(json?.data) ? json.data : Array.isArray(json?.models) ? json.models : Array.isArray(json) ? json : null;
    if (!list) return null;
    return list.map((item) => {
      if (item && typeof item === 'object' && typeof item.name === 'string' && item.name.startsWith('models/')) {
        return { ...item, id: item.name.slice('models/'.length), displayName: item.displayName || item.name.slice('models/'.length) };
      }
      return item;
    });
  }

  async function refreshRemoteModels(signal) {
    const { key } = effectiveApiKey(config);
    if (!key) throw missingKeyError();
    const req = modelListRequest(config, key);
    const res = await fetchText(
      req.url,
      { method: 'GET', headers: req.headers },
      25000,
      signal,
      25000,
    );
    if (res.status < 200 || res.status >= 300) throw upstreamError(res.status, res.text, res.headers, config.provider);
    let json;
    try {
      json = JSON.parse(res.text);
    } catch {
      throw new ArkImageError('invalid_response', '模型列表返回格式异常', '模型列表接口返回的不是合法 JSON，无法读取模型列表。', { status: 502, detail: res.text.slice(0, 300) });
    }
    const list = modelArrayOf(json);
    if (!list) {
      throw new ArkImageError('invalid_response', '模型列表返回格式异常', '模型列表接口的响应里没有 data / models 数组。', { status: 502, detail: safeJsonSummary(json) });
    }
    const entries = list.map((item) => normalizeModelEntry(item, 'remote')).filter(Boolean);
    cache = { provider: config.provider || 'ark', baseUrl: config.baseUrl, fetchedAt: new Date().toISOString(), models: entries };
    try {
      writeJsonAtomicSync(cacheFile, cache);
    } catch (err) {
      log('warn', 'failed to write models cache:', err?.message || err);
    }
    log('info', `refreshed models: ${entries.length} entries`);
    return entries;
  }

  /* ------------------------------ 生图能力调用（按厂商协议分流） ------------------------------ */

  function authHeaders(key) {
    return {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
  }

  function buildImageRequestPayload(cfg, model, prompt, refs) {
    const payload = {
      model,
      prompt,
      response_format: 'url',
      watermark: cfg.watermark === true,
      size: cfg.size,
    };
    // Seedream 4.0 不支持 output_format；带上会被 400 拒绝。5.x 才传这个字段。
    if (modelSupportsOutputFormat(model)) payload.output_format = cfg.outputFormat;
    if (refs.length === 1) payload.image = refs[0].dataUrl;
    else if (refs.length > 1) payload.image = refs.map((r) => r.dataUrl);
    return payload;
  }

  async function downloadGeneratedImage(url, cfg, key, deadline, signal) {
    let headers = { Accept: 'image/*' };
    // 只有和方舟 API 同源时才附带 Bearer；返回的 TOS 签名地址不需要也不应收到 key。
    try {
      if (new URL(url).origin === new URL(cfg.baseUrl).origin) headers = { ...headers, Authorization: `Bearer ${key}` };
    } catch {
      /* invalid url is handled in fetchImageBytes */
    }
    let lastErr;
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const remaining = deadline - Date.now();
      if (remaining <= 300) throw lastErr || timeoutError(cfg.timeoutMs, '图片已生成，但下载时间不足；请重试。');
      try {
        return await fetchImageBytes(url, { method: 'GET', headers }, remaining, signal, cfg.timeoutMs);
      } catch (err) {
        lastErr = err;
        if (!(err instanceof ArkImageError) || !err.retryable || attempt >= 2 || (signal && signal.aborted)) throw err;
        const wait = Math.min(err.retryAfterMs || 500, Math.max(0, deadline - Date.now() - 500));
        if (wait < 100) throw err;
        await sleep(wait);
      }
    }
    throw lastErr;
  }

  async function extractGeneratedImage(json, cfg, key, deadline, signal) {
    const data = Array.isArray(json?.data) ? json.data : [];
    const item = data.find((d) => d && typeof d === 'object' && ((typeof d.url === 'string' && d.url) || (typeof d.b64_json === 'string' && d.b64_json)));
    if (!item) {
      throw new ArkImageError('invalid_response', '上游返回了无法识别的结果', '响应里既没有 data[0].url，也没有 data[0].b64_json，无法取得图片。', {
        status: 502, detail: safeJsonSummary(json), hint: '请确认所选模型是生图模型，而不是文本、视频或向量模型。',
      });
    }
    let buffer;
    let mediaType;
    if (item.url) {
      buffer = await downloadGeneratedImage(item.url, cfg, key, deadline, signal);
      mediaType = sniffImageMediaType(buffer);
      if (!mediaType) {
        throw new ArkImageError('invalid_response', '下载到的文件不是图片', '上游返回的图片地址下载后不是 PNG/JPEG/WebP/GIF 图片。', { status: 502, detail: buffer.subarray(0, 80).toString('hex') });
      }
    } else {
      try {
        buffer = Buffer.from(String(item.b64_json), 'base64');
      } catch {
        buffer = Buffer.alloc(0);
      }
      mediaType = sniffImageMediaType(buffer);
      if (!buffer.length || !mediaType) {
        throw new ArkImageError('invalid_response', '上游返回的图片数据无效', '响应中的 b64_json 解码后不是有效图片。', { status: 502 });
      }
    }
    if (buffer.length > LIMITS.maxImageBytes) {
      throw new ArkImageError('image_too_large', '生成的图片过大', `上游返回的图片超过 ${formatBytes(LIMITS.maxImageBytes)}，插件无法接收。请降低图片尺寸。`, { status: 413 });
    }
    return { buffer, mediaType, upstream: item };
  }

  /**
   * 调用 POST /images/generations。只有 429 会按 Retry-After 自动重试一次；
   * 5xx 与网络错误不再自动重发——上游可能已经扣费，重发会重复计费。
   * 这类失败交给客户端「原样重试」（同一 clientRequestId，已完成的会回放）。
   */
  async function callArkImageGeneration(cfg, key, model, prompt, refs, deadline, signal, totalTimeoutMs) {
    const url = `${cfg.baseUrl}/images/generations`;
    const payload = buildImageRequestPayload(cfg, model, prompt, refs);
    let lastErr = null;
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const remaining = deadline - Date.now();
      if (remaining <= 500) throw lastErr || timeoutError(totalTimeoutMs);
      let res;
      try {
        res = await fetchText(url, { method: 'POST', headers: authHeaders(key), body: JSON.stringify(payload) }, remaining, signal, totalTimeoutMs);
        if (res.status < 200 || res.status >= 300) throw upstreamError(res.status, res.text, res.headers, cfg.provider);
        let json;
        try {
          json = JSON.parse(res.text);
        } catch {
          throw new ArkImageError('invalid_response', '生图接口返回格式异常', '生图接口返回的不是合法 JSON。', { status: 502, detail: res.text.slice(0, 300) });
        }
        return await extractGeneratedImage(json, cfg, key, deadline, signal);
      } catch (err) {
        lastErr = err;
        const only429 = err instanceof ArkImageError && err.code === 'rate_limited';
        if (!only429 || attempt >= 2 || (signal && signal.aborted)) throw err;
        const wait = Math.min(err.retryAfterMs || 900, Math.max(0, deadline - Date.now() - 800));
        if (wait < 100) throw err;
        log('info', `image generation attempt ${attempt} failed (${err.code}); retrying in ${wait}ms`);
        await sleep(wait);
      }
    }
    throw lastErr || timeoutError(totalTimeoutMs);
  }

  /** OpenAI 兼容协议的 size：只认像素尺寸；1K/2K 等档位映射为方图。 */
  function openaiImageSize(cfg) {
    const raw = String(cfg.size || '').trim();
    if (/^\d{3,4}x\d{3,4}$/i.test(raw)) return raw.toLowerCase();
    const map = { '1K': '1024x1024', '1.5K': '1024x1024', '2K': '1024x1024', '4K': '2048x2048' };
    return map[raw.toUpperCase()] || '1024x1024';
  }

  /** 让相同请求在 429 时按 Retry-After 自动重试一次；其它错误直接抛出。 */
  async function retryRateLimited(call, deadline, signal) {
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        return await call();
      } catch (err) {
        const only429 = err instanceof ArkImageError && err.code === 'rate_limited';
        if (!only429 || attempt >= 2 || (signal && signal.aborted)) throw err;
        const wait = Math.min(err.retryAfterMs || 900, Math.max(0, deadline - Date.now() - 800));
        if (wait < 100) throw err;
        log('info', `image generation attempt ${attempt} failed (${err.code}); retrying in ${wait}ms`);
        await sleep(wait);
      }
    }
    throw timeoutError(0);
  }

  /**
   * OpenAI 兼容协议：文生图 POST /images/generations，带参考图时 POST /images/edits（multipart）。
   * 官方 OpenAI、以及硅基流动 / 智谱 / xAI / 各种中转网关大多遵循这一套。
   */
  async function callOpenAICompatibleImage(cfg, key, model, prompt, refs, deadline, signal, totalTimeoutMs) {
    const headers = { Authorization: `Bearer ${key}`, Accept: 'application/json' };
    let url = `${cfg.baseUrl}/images/generations`;
    let init;
    if (refs.length) {
      const form = new FormData();
      form.append('model', model);
      form.append('prompt', prompt);
      form.append('n', '1');
      form.append('size', openaiImageSize(cfg));
      const field = refs.length > 1 ? 'image[]' : 'image';
      for (const ref of refs) {
        const ext = MEDIA_EXT[ref.mediaType] || 'png';
        form.append(field, new Blob([ref.buffer], { type: ref.mediaType }), ref.name || `ref.${ext}`);
      }
      url = `${cfg.baseUrl}/images/edits`;
      init = { method: 'POST', headers, body: form };
    } else {
      init = { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ model, prompt, n: 1, size: openaiImageSize(cfg) }) };
    }
    let lastErr = null;
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const remaining = deadline - Date.now();
      if (remaining <= 500) throw lastErr || timeoutError(totalTimeoutMs);
      try {
        const res = await fetchText(url, init, remaining, signal, totalTimeoutMs);
        if (res.status < 200 || res.status >= 300) throw upstreamError(res.status, res.text, res.headers, cfg.provider);
        let json;
        try {
          json = JSON.parse(res.text);
        } catch {
          throw new ArkImageError('invalid_response', '生图接口返回格式异常', '生图接口返回的不是合法 JSON。', { status: 502, detail: res.text.slice(0, 300) });
        }
        return await extractGeneratedImage(json, cfg, key, deadline, signal);
      } catch (err) {
        lastErr = err;
        const only429 = err instanceof ArkImageError && err.code === 'rate_limited';
        if (!only429 || attempt >= 2 || (signal && signal.aborted)) throw err;
        const wait = Math.min(err.retryAfterMs || 900, Math.max(0, deadline - Date.now() - 800));
        if (wait < 100) throw err;
        await sleep(wait);
      }
    }
    throw lastErr || timeoutError(totalTimeoutMs);
  }

  /** 从 Gemini 的 candidates[].content.parts[] 里取出第一张 inlineData 图片。 */
  function extractGeminiImage(json) {
    const cands = Array.isArray(json?.candidates) ? json.candidates : [];
    const texts = [];
    for (const c of cands) {
      const ps = Array.isArray(c?.content?.parts) ? c.content.parts : [];
      for (const p of ps) {
        if (!p || typeof p !== 'object') continue;
        if (typeof p.text === 'string' && p.text && !p.thought) texts.push(p.text);
        const inline = p.inlineData || p.inline_data;
        if (inline && typeof inline.data === 'string' && inline.data) {
          let buffer;
          try {
            buffer = Buffer.from(inline.data, 'base64');
          } catch {
            buffer = Buffer.alloc(0);
          }
          const mediaType = sniffImageMediaType(buffer);
          if (buffer.length && mediaType) {
            if (buffer.length > LIMITS.maxImageBytes) {
              throw new ArkImageError('image_too_large', '生成的图片过大', `上游返回的图片超过 ${formatBytes(LIMITS.maxImageBytes)}，插件无法接收。请降低图片尺寸。`, { status: 413 });
            }
            return { buffer, mediaType, upstream: p };
          }
        }
      }
    }
    const finish = cands.map((c) => c?.finishReason).filter(Boolean).join(', ');
    const why = texts.join(' ').slice(0, 300) || (finish ? `finishReason=${finish}` : '');
    throw new ArkImageError('invalid_response', '生图接口返回了无法识别的结果', 'Gemini 的响应里没有找到 inlineData 图片数据。' + (why ? `上游说明：${why}` : '可能触发了安全拦截，或该模型不支持出图。'), { status: 502, detail: safeJsonSummary(json) });
  }

  /** Google Gemini 协议：POST /models/{model}:generateContent，参考图作为 inlineData parts。 */
  async function callGeminiImage(cfg, key, model, prompt, refs, deadline, signal, totalTimeoutMs) {
    const id = String(model || '').replace(/^models\//, '');
    const url = `${cfg.baseUrl}/models/${encodeURIComponent(id)}:generateContent`;
    const parts = [{ text: prompt }];
    for (const ref of refs) parts.push({ inlineData: { mimeType: ref.mediaType, data: ref.buffer.toString('base64') } });
    const body = JSON.stringify({ contents: [{ role: 'user', parts }], generationConfig: { responseModalities: ['TEXT', 'IMAGE'] } });
    const headers = { 'Content-Type': 'application/json', Accept: 'application/json', 'x-goog-api-key': key };
    let lastErr = null;
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const remaining = deadline - Date.now();
      if (remaining <= 500) throw lastErr || timeoutError(totalTimeoutMs);
      try {
        const res = await fetchText(url, { method: 'POST', headers, body }, remaining, signal, totalTimeoutMs);
        if (res.status < 200 || res.status >= 300) throw upstreamError(res.status, res.text, res.headers, 'gemini');
        let json;
        try {
          json = JSON.parse(res.text);
        } catch {
          throw new ArkImageError('invalid_response', '生图接口返回格式异常', 'Gemini 返回的不是合法 JSON。', { status: 502, detail: res.text.slice(0, 300) });
        }
        return extractGeminiImage(json);
      } catch (err) {
        lastErr = err;
        const only429 = err instanceof ArkImageError && err.code === 'rate_limited';
        if (!only429 || attempt >= 2 || (signal && signal.aborted)) throw err;
        const wait = Math.min(err.retryAfterMs || 900, Math.max(0, deadline - Date.now() - 800));
        if (wait < 100) throw err;
        await sleep(wait);
      }
    }
    throw lastErr || timeoutError(totalTimeoutMs);
  }

  /** 按厂商协议分流到对应的生图调用。 */
  async function callImageGeneration(cfg, key, model, prompt, refs, deadline, signal, totalTimeoutMs) {
    const protocol = providerProtocol(cfg.provider);
    if (protocol === 'openai') return callOpenAICompatibleImage(cfg, key, model, prompt, refs, deadline, signal, totalTimeoutMs);
    if (protocol === 'gemini') return callGeminiImage(cfg, key, model, prompt, refs, deadline, signal, totalTimeoutMs);
    return callArkImageGeneration(cfg, key, model, prompt, refs, deadline, signal, totalTimeoutMs);
  }

  async function describeReferences(cfg, key, visionModel, refs, originalPrompt, deadline, signal) {
    if (providerProtocol(cfg.provider) === 'gemini') {
      return describeGeminiReferences(cfg, key, visionModel, refs, originalPrompt, deadline, signal);
    }
    return describeOpenAIReferences(cfg, key, visionModel, refs, originalPrompt, deadline, signal);
  }

  async function describeGeminiReferences(cfg, key, visionModel, refs, originalPrompt, deadline, signal) {
    const parts = [{
      text: [
        `请把${refs.length > 1 ? `这 ${refs.length} 张参考图` : '这张参考图'}当作稍后要重新生成的画面，用中文客观、具体地描述：主体与数量、姿态/动作、服饰或材质、场景背景、构图与视角、光线、配色和画风。`,
        '只输出可以直接拿来当文生图提示词的画面描述，不要客套，不要编造图里没有的信息，控制在 300 字以内。',
        originalPrompt ? `用户原本的提示词是：“${originalPrompt.slice(0, 500)}”，请优先保留与它一致的主体和氛围。` : '',
      ].filter(Boolean).join('\n'),
    }];
    for (const ref of refs) parts.push({ inlineData: { mimeType: ref.mediaType, data: ref.buffer.toString('base64') } });
    const remaining = deadline - Date.now();
    if (remaining <= 1000) throw timeoutError(cfg.timeoutMs);
    const budget = Math.min(remaining, 60000);
    const id = String(visionModel || '').replace(/^models\//, '');
    const res = await fetchText(
      `${cfg.baseUrl}/models/${encodeURIComponent(id)}:generateContent`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({ contents: [{ role: 'user', parts }], generationConfig: { temperature: 0.2, maxOutputTokens: 800 } }),
      },
      budget,
      signal,
      Math.max(budget, 60000),
    );
    if (res.status < 200 || res.status >= 300) throw upstreamError(res.status, res.text, res.headers, 'gemini');
    let json;
    try {
      json = JSON.parse(res.text);
    } catch {
      throw new ArkImageError('invalid_response', '视觉模型返回格式异常', 'Gemini 视觉描述接口返回的不是合法 JSON。', { status: 502, detail: res.text.slice(0, 300) });
    }
    const pieces = [];
    for (const c of Array.isArray(json?.candidates) ? json.candidates : []) {
      for (const p of Array.isArray(c?.content?.parts) ? c.content.parts : []) {
        if (p && typeof p.text === 'string' && !p.thought) pieces.push(p.text);
      }
    }
    let text = pieces.join('').replace(/^["“”]+|["“”]+$/g, '').trim().slice(0, 1600);
    if (!text) {
      throw new ArkImageError('invalid_response', '视觉模型没有返回描述', '视觉描述接口返回了空内容，无法用于降级。', { status: 502, detail: safeJsonSummary(json) });
    }
    return text;
  }

  async function describeOpenAIReferences(cfg, key, visionModel, refs, originalPrompt, deadline, signal) {
    const content = [{
      type: 'text',
      text: [
        `请把${refs.length > 1 ? `这 ${refs.length} 张参考图` : '这张参考图'}当作稍后要重新生成的画面，用中文客观、具体地描述：主体与数量、姿态/动作、服饰或材质、场景背景、构图与视角、光线、配色和画风。`,
        '只输出可以直接拿来当文生图提示词的画面描述，不要客套，不要编造图里没有的信息，控制在 300 字以内。',
        originalPrompt ? `用户原本的提示词是：“${originalPrompt.slice(0, 500)}”，请优先保留与它一致的主体和氛围。` : '',
      ].filter(Boolean).join('\n'),
    }];
    for (const ref of refs) content.push({ type: 'image_url', image_url: { url: ref.dataUrl } });
    const payload = {
      model: visionModel,
      messages: [{ role: 'user', content }],
      max_tokens: 800,
      temperature: 0.2,
      stream: false,
    };
    const remaining = deadline - Date.now();
    if (remaining <= 1000) throw timeoutError(cfg.timeoutMs);
    const budget = Math.min(remaining, 60000);
    const res = await fetchText(
      `${cfg.baseUrl}/chat/completions`,
      { method: 'POST', headers: authHeaders(key), body: JSON.stringify(payload) },
      budget,
      signal,
      Math.max(budget, 60000),
    );
    if (res.status < 200 || res.status >= 300) throw upstreamError(res.status, res.text, res.headers, cfg.provider);
    let json;
    try {
      json = JSON.parse(res.text);
    } catch {
      throw new ArkImageError('invalid_response', '视觉模型返回格式异常', '视觉描述接口 /chat/completions 返回的不是合法 JSON。', { status: 502, detail: res.text.slice(0, 300) });
    }
    const out = json?.choices?.[0]?.message?.content;
    let text = '';
    if (typeof out === 'string') text = out;
    else if (Array.isArray(out)) text = out.map((part) => (typeof part === 'string' ? part : part?.text || '')).join('');
    text = String(text || '').replace(/^["“”]+|["“”]+$/g, '').trim().slice(0, 1600);
    if (!text) {
      throw new ArkImageError('invalid_response', '视觉模型没有返回描述', '视觉描述接口返回了空内容，无法用于降级。', { status: 502, detail: safeJsonSummary(json) });
    }
    return text;
  }

  function buildFallbackPrompt(originalPrompt, description) {
    return `${originalPrompt}\n\n参考图内容补充（以下描述来自参考图；请据此还原关键主体、构图、配色与画风）：\n${description}`.slice(0, 12000);
  }

  /* ------------------------------ 结果保存 / 写入对话 ------------------------------ */

  async function appendNativeMessage(record, imageBuffer, opts = {}) {
    const sessions = ctx.sessions;
    if (!sessions || typeof sessions.get !== 'function') throw new Error('sessions 服务不可用');
    const attachments = ctx.attachments;
    if (!attachments || typeof attachments.saveImages !== 'function') throw new Error('attachments 服务不可用');
    const session = sessions.get(record.sessionId);
    if (!session) throw new Error('当前会话尚未加载（可能已关闭或会话 ID 已失效）');
    const ext = MEDIA_EXT[record.mediaType] || 'png';
    const [ref] = await attachments.saveImages([{
      data: imageBuffer,
      mediaType: record.mediaType,
      name: `ark-image-${record.id.slice(0, 8)}.${ext}`,
    }]);
    if (!ref || !ref.attachmentId) throw new Error('附件服务没有返回有效的图片引用');
    if (Number.isFinite(ref.width)) record.width = ref.width;
    if (Number.isFinite(ref.height)) record.height = ref.height;

    let tag = `— ${providerLabel(record.provider || 'ark')}生图 · ${modeLabel(record.mode)} · ${record.model}`;
    if (record.count > 1) tag += ` · 第 ${record.index} / ${record.count} 张`;
    if (record.mode === 'text-fallback') {
      tag += record.fallback?.kind === 'text-note' ? '（参考图由文字描述替代）' : '（参考图由视觉模型转述）';
    } else if (record.mode === 'image' && record.references?.length) {
      tag += ` · ${record.references.length} 张参考图`;
    }
    tag += '（点图预览 · 右键保存）';
    const createdAt = record.createdAt || new Date().toISOString();

    // 一条生成拆成两条记录：
    // 1) 普通用户消息：只含提示词，由 DSH 原生右侧用户气泡显示；
    // 2) 生图结果消息：source 带 producer 标记，由客户端自定义 ConversationNode
    //    以原生 assistant 样式（DeepSeek 输出）展示。source.kind 仍为 'user'，
    //    插件不在时核心 messageDefinition 会把它当普通用户消息显示，记录不丢。
    const promptMessage = {
      id: randomUUID(),
      role: 'user',
      source: { kind: 'user' },
      content: [
        { type: 'text', text: record.prompt },
      ],
    };
    const source = {
      kind: 'user',
      producer: OUTPUT_PRODUCER,
      genMode: record.mode,
      genModel: record.model,
      resultId: record.id,
      createdAt,
      referenceCount: Array.isArray(record.references) ? record.references.length : 0,
    };
    if (record.mode === 'text-fallback') {
      source.fallback = record.fallback?.kind === 'text-note' ? 'text-note' : 'vision';
    }
    const message = {
      id: randomUUID(),
      role: 'user',
      source,
      content: [
        { type: 'image', attachment: ref },
        { type: 'text', text: tag },
      ],
    };

    async function appendWithRetry(item) {
      let committed;
      let lastErr = null;
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        try {
          committed = await session.append('user/message', item, { surfaceOp: 'append' });
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
          if (attempt < 3) await sleep(150 * attempt);
        }
      }
      if (lastErr) throw lastErr;
      const events = Array.isArray(committed) ? committed : committed ? [committed] : [];
      return events[events.length - 1] || null;
    }

    // 先写用户提示再写结果。若提示写入失败，直接抛错交给 finalizeGeneration
    // 记 warning；若结果写入失败，提示仍保留，图片也已在相册中。
    // 一次出多张时只有第一张写提示气泡，后面的只追加各自的图片消息。
    if (opts.skipPromptMessage) {
      record.promptMessageId = opts.promptMessageId || null;
      record.promptEventSeq = opts.promptEventSeq ?? null;
    } else {
      const promptEv = await appendWithRetry(promptMessage);
      record.promptMessageId = promptMessage.id;
      record.promptEventSeq = promptEv?.seq ?? promptEv?.eventSeq ?? null;
    }
    const ev = await appendWithRetry(message);
    record.messageId = message.id;
    record.eventSeq = ev?.seq ?? ev?.eventSeq ?? null;
    record.appended = true;
    record.appendedAt = new Date().toISOString();
  }

  async function finalizeGeneration(record, imageBuffer, opts = {}) {
    // 1) 先写自有相册（即使会话 append 失败，结果也不丢）。
    const imageFile = `${record.id}.${MEDIA_EXT[record.mediaType] || 'png'}`;
    await fsp.writeFile(path.join(imagesDir, imageFile), imageBuffer);
    record.imageFile = imageFile;
    for (let i = 0; i < record.references.length; i += 1) {
      const r = record.references[i];
      if (!r || !r.buffer) continue;
      const file = `${record.id}-ref-${i + 1}.${r.ext}`;
      await fsp.writeFile(path.join(imagesDir, file), r.buffer);
      r.file = file;
      delete r.buffer;
      delete r.dataUrl;
    }

    // 2) 写入当前会话（失败不影响图片与相册）。
    const warnings = [];
    if (!record.sessionId) {
      warnings.push('请求里没有会话 ID，图片只保存在生图相册中，未写入当前对话。');
    } else {
      try {
        await appendNativeMessage(record, imageBuffer, opts);
      } catch (err) {
        warnings.push(`图片已生成并保存到相册，但写入当前对话失败：${err?.message || err}`);
        log('warn', 'append native message failed:', err?.message || err);
      }
    }

    // 3) 更新相册索引。
    record.persistWarning = warnings.length ? warnings.join(' ') : null;
    results = [record, ...results.filter((r) => r && r.id !== record.id)].slice(0, MAX_RESULTS);
    const saved = await persistResults();
    if (!saved) {
      record.persistWarning = [record.persistWarning, '相册索引写入失败（图片文件已保存在 data/images）。'].filter(Boolean).join(' ');
    }
    return record;
  }

  /* ------------------------------ 各 HTTP 处理函数 ------------------------------ */

  async function handleGenerate(req, res, signal) {
    const body = await readJsonBody(req, LIMITS.maxBodyBytes);
    const prompt = cleanText(body.prompt, LIMITS.maxPromptChars + 1);
    if (!prompt) {
      throw new ArkImageError('missing_prompt', '缺少提示词', '请先在输入框里写下想生成的画面，再按发送键。', {
        status: 400, hint: '例如：“夕阳下的海边灯塔，动漫风格，柔和暖光”。',
      });
    }
    if (prompt.length > LIMITS.maxPromptChars) {
      throw new ArkImageError('prompt_too_long', '提示词太长', `提示词不能超过 ${LIMITS.maxPromptChars} 个字符，请精简后再发送。`, { status: 400 });
    }
    const rawRefs = Array.isArray(body.references) ? body.references : body.references === undefined || body.references === null ? [] : null;
    if (!rawRefs) {
      throw new ArkImageError('invalid_reference', '参考图格式无效', 'references 必须是 data URL 数组。', { status: 400 });
    }
    if (rawRefs.length > LIMITS.maxRefs) {
      throw new ArkImageError('too_many_references', '参考图过多', `最多支持 ${LIMITS.maxRefs} 张参考图，当前有 ${rawRefs.length} 张。请移除多余的参考图。`, { status: 400 });
    }
    const referenceNote = cleanText(body.referenceNote, LIMITS.maxNoteChars);
    const sessionId = cleanText(typeof body.sessionId === 'string' ? body.sessionId : '', 200);
    const clientRequestId = cleanText(typeof body.clientRequestId === 'string' ? body.clientRequestId : '', 128);
    if (body.clientRequestId !== undefined && body.clientRequestId !== null && body.clientRequestId !== '' && !isValidClientRequestId(clientRequestId)) {
      throw new ArkImageError('invalid_request_id', '请求标识无效', 'clientRequestId 需要是 8–128 位的字母、数字或 -_.: 字符。', { status: 400 });
    }

    // 一次出多张：方舟 Seedream 5.5 单次只能出一张，服务端按 count 依次多调几次（按张计费）。
    const rawCount = body.count === undefined || body.count === null || body.count === '' ? 1 : Number(body.count);
    const imageCount = Number.isInteger(rawCount) && rawCount >= 1 && rawCount <= 4 ? rawCount : NaN;
    if (Number.isNaN(imageCount)) {
      throw new ArkImageError('invalid_count', '生成张数无效', 'count 只能是 1–4 的整数。', { status: 400 });
    }

    // 输入框旁的下拉框允许“本次请求”临时覆盖设置页里绑定的模型；
    // 不写回配置，也不影响其他会话。'auto' 同样可以临时覆盖绑定。
    let cfg = { ...config, myModels: [...config.myModels] };
    const modelOverrides = {};
    if (body.textModel !== undefined) modelOverrides.textModel = body.textModel;
    if (body.imageModel !== undefined) modelOverrides.imageModel = body.imageModel;
    if (Object.keys(modelOverrides).length) {
      try {
        cfg = mergeConfig(cfg, modelOverrides);
      } catch (err) {
        if (err instanceof ArkImageError) {
          throw new ArkImageError('invalid_model', '所选模型无效', err.message, { status: 400, hint: '请重新在输入框旁的下拉框里选择模型，或打开设置检查模型配置。' });
        }
        throw err;
      }
    }
    const { key } = effectiveApiKey(cfg);
    if (!key) throw missingKeyError();

    // 幂等闸门：同一 sessionId+clientRequestId 的请求要么回放已完成结果，要么拒绝并发重复。
    const gateKey = clientRequestId ? taskKey(sessionId, clientRequestId) : '';
    if (gateKey) {
      const done = completedTasks.get(gateKey);
      if (done) {
        const existing = results.find((r) => r && r.id === done.resultId);
        if (existing) {
          log('info', `generate replay: id=${existing.id} key=${gateKey}`);
          return { ok: true, result: publicResult(existing), results: resultGroupOf(existing).map(publicResult), appended: existing.appended === true, persistWarning: existing.persistWarning || null, replayed: true };
        }
      }
      if (runningTasks.has(gateKey)) {
        throw new ArkImageError('generation_in_progress', '正在生成中', '这个请求已经在后台生成中，请不要重复发送；等待完成即可。', {
          status: 409, hint: '刷新页面后重复发送不会重复扣费：已完成的结果会直接回放，仍在进行的请求会像这样被拒绝。',
        });
      }
    }

    // 参考图解码放在幂等闸门之后：回放/并发拒绝不再白解码几十 MB base64。
    const refs = rawRefs.map((ref, i) => parseReference(ref, i));

    const catalog = buildCatalog(cfg, remoteEntries());
    const resolved = resolveModels(cfg, catalog);
    const picked = refs.length ? resolved.image : resolved.text;
    const startedAt = Date.now();
    const deadline = startedAt + cfg.timeoutMs;

    // 「上次请求」记录：不论成功、失败还是取消都保留这次要求的提示词、参考图与模型，
    // 这是「重新生成」的基准（不是只记成功写入相册的结果）。
    // 参考图先写一份临时文件（失败/取消时仍可原样重跑；成功后被正式结果的参考图替代）。
    let lastReq = null;
    if (sessionId) {
      const refTag = randomUUID();
      const tempFiles = [];
      try {
        const refMetas = [];
        for (let i = 0; i < refs.length; i += 1) {
          const file = `${refTag}-ref-${i + 1}.${refs[i].ext}`;
          await fsp.writeFile(path.join(imagesDir, file), refs[i].buffer);
          tempFiles.push(file);
          refMetas.push({ file, mediaType: refs[i].mediaType, name: cleanText(refs[i].name, 120) || `ref-${i + 1}.${refs[i].ext}` });
        }
        const prevReq = lastRequests.get(sessionId);
        if (prevReq && prevReq.refTag && Array.isArray(prevReq.references)) {
          for (const r of prevReq.references) {
            if (r && typeof r.file === 'string' && r.file.startsWith(`${prevReq.refTag}-`)) deleteRequestRefFile(r.file);
          }
        }
        lastRequests.delete(sessionId);
        lastReq = {
          requestId: clientRequestId || refTag,
          refTag,
          clientRequestId: clientRequestId || '',
          sessionId,
          prompt,
          referenceNote,
          mode: refs.length ? 'image' : 'text',
          requestedModel: picked.model,
          requestedModelSource: picked.source || '',
          model: '',
          references: refMetas,
          createdAt: new Date(startedAt).toISOString(),
          updatedAt: new Date(startedAt).toISOString(),
          status: 'running',
          error: null,
          resultId: null,
        };
        lastRequests.set(sessionId, lastReq);
        await persistLastRequests();
      } catch (err) {
        lastReq = null;
        for (const f of tempFiles) deleteRequestRefFile(f);
        log('warn', 'failed to record last request:', err?.message || err);
      }
    }

    // 后台任务：与本次 HTTP 连接解耦——客户端断开/刷新不终止生成（图可能已经扣费）。
    const taskAc = new AbortController();
    inflight.add(taskAc);
    const merged = mergedSignal(signal, taskAc.signal);
    if (gateKey) {
      runningTasks.set(gateKey, { controller: taskAc, startedAt, prompt, cancelled: false });
      pruneTaskFailures();
      recentTaskFailures.delete(gateKey);
    }

    try {
      let mode = refs.length ? 'image' : 'text';
      let used = picked;
      let finalPrompt = prompt;
      let fallback = null;
      let referenceNoteUsed = false;
      let out;

      if (refs.length) {
        log('info', `generate start: mode=image model=${picked.model} source=${picked.source} refs=${refs.length}`);
      } else {
        log('info', `generate start: mode=text model=${picked.model} source=${picked.source}`);
      }

      try {
        out = await callImageGeneration(cfg, key, used.model, finalPrompt, refs, deadline, merged, cfg.timeoutMs);
      } catch (err) {
        // 图生图不被当前模型/接入点支持时的兼容降级：视觉模型转述 → 文生图，或用手写参考图描述 → 文生图。
        if (refs.length && cfg.fallbackMode !== 'off' && isImageInputUnsupported(err) && !(merged && merged.aborted)) {
          log('info', 'image input unsupported; attempting compatibility fallback');
          let description = '';
          let captionError = null;
          const vision = resolved.vision;
          if (vision.model) {
            try {
              description = await describeReferences(cfg, key, vision.model, refs, prompt, deadline, merged);
            } catch (e) {
              captionError = e;
              log('warn', 'vision caption failed:', e?.message || e);
            }
          }
          if (!description && referenceNote) {
            description = referenceNote;
            referenceNoteUsed = true;
          }
          if (!description) {
            const reason = vision.model
              ? `自动视觉描述也失败了：${captionError?.message || '未知原因'}。`
              : '模型列表里没有可用的视觉描述模型（可在设置里手动绑定一个视觉模型）。';
            throw new ArkImageError(
              'i2i_unsupported',
              '当前模型不支持参考图输入',
              `“${used.model}” 拒绝了参考图（可能该模型/接入点不支持图生图）。${reason}`,
              {
                status: 422,
                detail: err.detail || err.message,
                hint: '请在“+”参考图窗口填写“参考图描述”后重试（会改用文字描述来生成），或在设置里绑定支持图生图的模型（如 doubao-seedream-5-5-261028）或一个已开通的视觉模型。',
              },
            );
          }
          const fallbackPrompt = buildFallbackPrompt(prompt, description);
          try {
            out = await callImageGeneration(cfg, key, resolved.text.model, fallbackPrompt, [], deadline, merged, cfg.timeoutMs);
          } catch (err2) {
            if (merged && merged.aborted) throw err2;
            throw new ArkImageError(
              'i2i_fallback_failed',
              '图生图不支持，自动降级也失败了',
              `原模型 “${used.model}” 拒绝了参考图；改用 “${resolved.text.model}” 做文生图也失败了：${err2.message}`,
              {
                status: err2.status || 502,
                detail: `[图生图] ${err.detail || err.message}\n[降级文生图] ${err2.detail || err2.message}`,
                hint: '可以先用同样的提示词做纯文生图（关闭开关旁的参考图），或在设置里绑定支持图生图的模型后重试。',
              },
            );
          }
          mode = 'text-fallback';
          finalPrompt = fallbackPrompt;
          used = resolved.text;
          fallback = {
            kind: referenceNoteUsed ? 'text-note' : 'vision-caption',
            visionModel: referenceNoteUsed ? (captionError ? vision.model : null) : vision.model,
            ...(referenceNoteUsed ? { note: referenceNote.slice(0, 500) } : {}),
            ...(captionError ? { visionError: captionError.message } : {}),
          };
        } else {
          throw err;
        }
      }

      // 一次出多张：Seedream 5.5 每次请求只出一张，所以按 imageCount 依次再调几次。
      // 中途失败（额度/审核/超时）就停下：已经拿到的图照常入册，不让用户白花钱。
      const outs = [out];
      let partialError = null;
      for (let k = 1; k < imageCount; k += 1) {
        try {
          outs.push(await callImageGeneration(cfg, key, used.model, finalPrompt, refs, deadline, merged, cfg.timeoutMs));
        } catch (err) {
          if (merged && merged.aborted) throw err;
          partialError = err;
          log('warn', `multi-image stopped at ${k + 1}/${imageCount}: ${err?.message || err}`);
          break;
        }
      }

      // 先确定图片字节，再创建记录并写盘。
      const groupId = outs.length > 1 ? randomUUID() : null;
      const records = [];
      for (let k = 0; k < outs.length; k += 1) {
        records.push({
          id: randomUUID(),
          index: k + 1,
          count: outs.length,
          groupId,
          sessionId,
          clientRequestId: clientRequestId || '',
          prompt,
          referenceNote,
          referenceNoteUsed,
          mode,
          fallback,
          provider: cfg.provider || 'ark',
          model: used.model,
          modelSource: used.source,
          requestedModel: picked.model,
          requestedModelSource: picked.source,
          createdAt: new Date().toISOString(),
          executionMs: Date.now() - startedAt,
          mediaType: outs[k].mediaType,
          bytes: outs[k].buffer.length,
          width: null,
          height: null,
          references: k === 0
            ? refs.map((r, i) => ({ ext: r.ext, mediaType: r.mediaType, name: cleanText(r.name, 120) || `ref-${i + 1}.${r.ext}`, bytes: r.buffer.length, buffer: r.buffer }))
            : [],
          appended: false,
          messageId: null,
          eventSeq: null,
          appendedAt: null,
          persistWarning: null,
        });
      }

      for (let k = 0; k < records.length; k += 1) {
        if (k > 0) {
          // 后续几张共用第一张的参考图元数据（文件只存一份；清理时会检查是否仍被引用）。
          records[k].references = records[0].references.map((r) => ({ ...r }));
        }
        try {
          await finalizeGeneration(records[k], outs[k].buffer, k === 0 ? {} : { skipPromptMessage: true, promptMessageId: records[0].promptMessageId || null, promptEventSeq: records[0].promptEventSeq ?? null });
        } catch (err) {
          // 写入图片文件失败（磁盘满/权限）属于真正的失败，抛出明确错误。
          throw new ArkImageError('save_failed', '保存生成结果失败', `图片已经生成，但插件无法保存到本地：${err?.message || err}`, {
            status: 500, hint: '请检查插件 data 目录的磁盘空间与写权限。',
          });
        }
      }

      const primary = records[0];
      const partialWarning = partialError
        ? `只生成了 ${records.length} / ${imageCount} 张：${partialError.message || partialError}`
        : null;
      if (partialWarning) primary.persistWarning = [primary.persistWarning, partialWarning].filter(Boolean).join(' ');
      if (records.length > 1 || partialWarning) {
        const idSet = new Set(records.map((r) => r.id));
        results = [...records, ...results.filter((r) => r && !idSet.has(r.id))].slice(0, MAX_RESULTS);
        await persistResults();
      }

      if (gateKey) {
        completedTasks.set(gateKey, { resultId: primary.id, createdAt: primary.createdAt });
        // 内存登记表与磁盘同上限：长期运行不再无限增长。
        while (completedTasks.size > MAX_TASKS) completedTasks.delete(completedTasks.keys().next().value);
        recentTaskFailures.delete(gateKey);
        await persistTasks();
      }

      if (lastReq) {
        // 成功后：上次请求指向正式结果（含其参考图文件），清掉请求期的临时参考图。
        const tempFiles = (lastReq.references || []).map((r) => r && r.file).filter(Boolean);
        lastReq.status = 'done';
        lastReq.resultId = primary.id;
        lastReq.resultIds = records.map((r) => r.id);
        lastReq.count = records.length;
        lastReq.mode = primary.mode;
        lastReq.model = primary.model;
        lastReq.requestedModel = primary.requestedModel || lastReq.requestedModel;
        lastReq.requestedModelSource = primary.requestedModelSource || lastReq.requestedModelSource;
        lastReq.references = (primary.references || []).map((r) => ({ file: r.file, mediaType: r.mediaType, name: r.name || '' }));
        lastReq.error = null;
        lastReq.updatedAt = new Date().toISOString();
        for (const file of tempFiles) deleteRequestRefFile(file);
        await persistLastRequests();
      }

      log('info', `generate done: id=${primary.id} count=${records.length}/${imageCount} mode=${primary.mode} model=${primary.model} bytes=${primary.bytes} appended=${primary.appended} executionMs=${primary.executionMs}`);
      return {
        ok: true,
        result: publicResult(primary),
        results: records.map(publicResult),
        appended: primary.appended,
        persistWarning: primary.persistWarning || null,
        ...(partialWarning ? { partial: { requested: imageCount, obtained: records.length, message: partialWarning } } : {}),
      };
    } catch (err) {
      if (lastReq) {
        const info = publicError(err).error || {};
        const cancelled = info.code === 'cancelled';
        lastReq.status = cancelled ? 'cancelled' : 'failed';
        lastReq.error = cancelled ? null : {
          code: info.code || 'internal_error',
          title: info.title || '生成失败',
          message: info.message || '生成失败，请稍后重试。',
          ...(info.hint ? { hint: info.hint } : {}),
        };
        lastReq.updatedAt = new Date().toISOString();
        // 失败/取消：保留请求期的参考图文件，供“重新生成”原样重跑。
        await persistLastRequests();
      }
      if (gateKey && !taskAc.signal.aborted) {
        recentTaskFailures.set(gateKey, { error: publicError(err).error, at: Date.now() });
      }
      throw err;
    } finally {
      if (gateKey) runningTasks.delete(gateKey);
      inflight.delete(taskAc);
    }
  }

  async function handleConfigPost(req, res) {
    const payload = await readJsonBody(req, MAX_CONFIG_BODY);
    const patch = isRecord(payload.patch) ? payload.patch : payload;
    const next = mergeConfig(config, patch);
    if (effectiveApiKey(next).key && !next.configuredAt) next.configuredAt = new Date().toISOString();
    const previous = config;
    const baseChanged = next.baseUrl !== config.baseUrl || (next.provider || 'ark') !== (config.provider || 'ark');
    writeJsonAtomicSync(configFile, next);
    config = next;
    if (baseChanged) {
      // 不把旧 Base URL 的缓存冒充成新服务器的模型；下次刷新会重建。
      cache = { provider: config.provider || 'ark', baseUrl: '', fetchedAt: null, models: [] };
      try {
        writeJsonAtomicSync(cacheFile, cache);
      } catch {
        /* ignore */
      }
    }
    log('info', `config saved: provider=${config.provider} baseUrl=${config.baseUrl} key=${effectiveApiKey(config).source} textModel=${config.textModel} imageModel=${config.imageModel}`);
    return statePayload({ saved: true, baseChanged, previousBaseUrlChanged: baseChanged && previous.baseUrl !== config.baseUrl });
  }

  /**
   * 首次配置体检：不写盘、不生成，只用当前（或表单里的）配置去 GET {baseUrl}/models，
   * 验证 Key / Base URL / 网络是否可用。免费接口，不产生任何扣费。
   */
  async function handleConfigTest(req, signal) {
    const payload = await readJsonBody(req, MAX_CONFIG_BODY);
    const patch = isRecord(payload.patch) ? payload.patch : payload;
    let cfg;
    try {
      cfg = mergeConfig(config, patch);
    } catch (err) {
      if (err instanceof ArkImageError) {
        throw new ArkImageError('invalid_config', '配置项无效', err.message, {
          status: 400, hint: err.hint || '请检查设置页里标出的字段后重试。',
        });
      }
      throw err;
    }
    const { key } = effectiveApiKey(cfg);
    if (!key) throw missingKeyError();
    const started = Date.now();
    const listReq = modelListRequest(cfg, key);
    const up = await fetchText(
      listReq.url,
      { method: 'GET', headers: listReq.headers },
      25000,
      signal,
      25000,
    );
    const latencyMs = Date.now() - started;
    if (up.status < 200 || up.status >= 300) throw upstreamError(up.status, up.text, up.headers, cfg.provider);
    let modelsCount = 0;
    try {
      const json = JSON.parse(up.text);
      const list = modelArrayOf(json) || [];
      modelsCount = list.length;
    } catch {
      /* 连接成功但响应不是 JSON 时也视为连通，计数保持 0 */
    }
    log('info', `config test ok: provider=${cfg.provider} baseUrl=${cfg.baseUrl} models=${modelsCount} latencyMs=${latencyMs}`);
    return { ok: true, connected: true, baseUrl: cfg.baseUrl, modelsCount, latencyMs };
  }

  /** 客户端轮询：查询某个 clientRequestId 对应的后台任务当前状态。 */
  function handleTasksGet(url) {
    const sessionId = cleanText(url.searchParams.get('sessionId') || '', 200);
    const clientRequestId = cleanText(url.searchParams.get('clientRequestId') || '', 128);
    if (!sessionId || !clientRequestId) {
      throw new ArkImageError('bad_request', '缺少参数', '需要 sessionId 和 clientRequestId。', { status: 400 });
    }
    const key = taskKey(sessionId, clientRequestId);
    const running = runningTasks.get(key);
    if (running) return { ok: true, state: 'running', startedAt: new Date(running.startedAt).toISOString() };
    const done = completedTasks.get(key);
    if (done) {
      const existing = results.find((r) => r && r.id === done.resultId);
      if (existing) {
        return {
          ok: true,
          state: 'done',
          result: publicResult(existing),
          results: resultGroupOf(existing).map(publicResult),
          appended: existing.appended === true,
          persistWarning: existing.persistWarning || null,
        };
      }
    }
    pruneTaskFailures();
    const failed = recentTaskFailures.get(key);
    if (failed) return { ok: true, state: 'failed', error: failed.error, failedAt: new Date(failed.at).toISOString() };
    return { ok: true, state: 'unknown' };
  }

  /** 客户端点击“取消”：真正终止后台任务（abort 上游调用并移出登记表）。 */
  async function handleCancel(req, signal) {
    const body = await readJsonBody(req, MAX_CONFIG_BODY);
    const sessionId = cleanText(typeof body.sessionId === 'string' ? body.sessionId : '', 200);
    const clientRequestId = cleanText(typeof body.clientRequestId === 'string' ? body.clientRequestId : '', 128);
    if (!clientRequestId) {
      throw new ArkImageError('bad_request', '缺少参数', '需要 clientRequestId。', { status: 400 });
    }
    const key = taskKey(sessionId, clientRequestId);
    const done = completedTasks.get(key);
    if (done) {
      const existing = results.find((r) => r && r.id === done.resultId);
      if (existing) {
        return {
          ok: true,
          cancelled: false,
          alreadyDone: true,
          result: publicResult(existing),
          results: resultGroupOf(existing).map(publicResult),
          appended: existing.appended === true,
          persistWarning: existing.persistWarning || null,
        };
      }
    }
    const running = runningTasks.get(key);
    if (running) {
      running.cancelled = true;
      try {
        running.controller.abort();
      } catch {
        /* ignore */
      }
      // 立即把「上次请求」标成已取消（generate 的 catch 随后也会写同一状态）。
      const lr = lastRequests.get(sessionId);
      if (lr && (!lr.clientRequestId || lr.clientRequestId === clientRequestId || lr.requestId === clientRequestId)) {
        lr.status = 'cancelled';
        lr.error = null;
        lr.updatedAt = new Date().toISOString();
        await persistLastRequests();
      }
      log('info', `generate cancelled: key=${key}`);
      return { ok: true, cancelled: true, alreadyDone: false };
    }
    return { ok: true, cancelled: false, alreadyDone: false, message: '没有正在进行的生成任务。' };
  }

  async function handleModelsGet(req, res, url, signal) {
    const refreshParam = (url.searchParams.get('refresh') || '').toLowerCase();
    const wantRefresh = refreshParam === '1' || refreshParam === 'true' || refreshParam === 'yes';
    let warning;
    let refreshed = false;
    if (wantRefresh) {
      try {
        await refreshRemoteModels(signal);
        refreshed = true;
      } catch (err) {
        warning = publicError(err).error;
      }
    }
    return statePayload({ refreshed, ...(warning ? { warning } : {}) });
  }

  function handleResultsGet(url) {
    const sessionId = cleanText(url.searchParams.get('sessionId') || '', 200);
    const usable = (sessionId ? results.filter((r) => r && r.sessionId === sessionId) : results)
      .filter((r) => r && r.id && r.imageFile);
    // 结果管理页要看到全部可保留的结果（MAX_RESULTS=200）；旧调用不带 limit 时保持 100 条。
    // 只按“最近在前”的既有顺序截断；非法 limit 回退默认值，超过 MAX_RESULTS 时钳到上限。
    const limitRaw = url.searchParams.get('limit');
    let limit = limitRaw === null ? DEFAULT_RESULTS_LIMIT : Number(limitRaw);
    if (!Number.isInteger(limit) || limit < 1) limit = DEFAULT_RESULTS_LIMIT;
    limit = Math.min(limit, MAX_RESULTS);
    const list = usable.slice(0, limit).map(publicResult);
    const lastReq = sessionId ? lastRequests.get(sessionId) : null;
    return {
      ok: true,
      sessionId: sessionId || null,
      results: list,
      total: usable.length,
      limit,
      // 「上次请求」：含失败/取消（客户端「重新生成」的基准，不再只认成功结果）。
      lastRequest: lastReq ? publicLastRequest(lastReq, ROUTE) : null,
    };
  }

  async function handleImageGet(req, res, pathname, url) {
    let decoded;
    try {
      decoded = decodeURIComponent(pathname.slice('/image/'.length));
    } catch {
      throw new ArkImageError('invalid_image_name', '图片地址无效', '图片文件名无法解码。', { status: 400 });
    }
    if (!IMAGE_FILE_RE.test(decoded)) {
      throw new ArkImageError('invalid_image_name', '图片地址无效', '图片文件名不在允许的格式内。', { status: 400 });
    }
    let buf;
    try {
      buf = await fsp.readFile(path.join(imagesDir, decoded));
    } catch {
      throw new ArkImageError('image_not_found', '图片不存在', '这张图片可能已被清理，或 data/images 目录里的文件缺失。', { status: 404, hint: '可以重新生成一张；会话里已写入的图片附件不受影响。' });
    }
    const ext = decoded.slice(decoded.lastIndexOf('.') + 1).toLowerCase();
    const download = ['1', 'true', 'yes'].includes((url.searchParams.get('download') || '').toLowerCase());
    const headers = {
      'Content-Type': mediaTypeFromExtension(ext),
      'Content-Length': String(buf.length),
      'Cache-Control': 'private, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': download
        ? `attachment; filename="ark-image-${decoded.slice(0, 8)}.${ext}"`
        : `inline; filename="ark-image-${decoded.slice(0, 8)}.${ext}"`,
    };
    res.writeHead(200, headers);
    if (req.method === 'HEAD') res.end();
    else res.end(buf);
  }

  /* ------------------------------ 存储管理：结果与旧图清理 ------------------------------ */

  function imageFileUsedByRequest(file) {
    for (const req of lastRequests.values()) {
      if (req && Array.isArray(req.references) && req.references.some((x) => x && x.file === file)) return true;
    }
    return false;
  }

  function refsInUse() {
    const used = new Set();
    for (const r of results) {
      if (r && Array.isArray(r.references)) for (const x of r.references) if (x && typeof x.file === 'string') used.add(x.file);
    }
    for (const req of lastRequests.values()) {
      if (req && Array.isArray(req.references)) for (const x of req.references) if (x && typeof x.file === 'string') used.add(x.file);
    }
    return used;
  }

  async function scanImageFiles() {
    let names = [];
    try {
      names = await fsp.readdir(imagesDir);
    } catch {
      names = [];
    }
    // 并行 stat：几千张图时不再串行等磁盘往返。
    const stats = await Promise.all(names.filter((n) => IMAGE_FILE_RE.test(n)).map(async (n) => {
      try {
        const st = await fsp.stat(path.join(imagesDir, n));
        return st.isFile() ? { name: n, size: st.size } : null;
      } catch {
        return null;
      }
    }));
    return stats.filter(Boolean);
  }

  async function storageStatsPayload() {
    const files = await scanImageFiles();
    const usedRefs = refsInUse();
    const resultFileSet = new Set(results.filter((r) => r && r.imageFile).map((r) => r.imageFile));
    let resultBytes = 0;
    let refCount = 0;
    let refBytes = 0;
    let orphanCount = 0;
    let orphanBytes = 0;
    for (const f of files) {
      if (resultFileSet.has(f.name)) resultBytes += f.size;
      else if (usedRefs.has(f.name)) {
        refCount += 1;
        refBytes += f.size;
      } else {
        orphanCount += 1;
        orphanBytes += f.size;
      }
    }
    return {
      ok: true,
      stats: {
        results: { count: results.filter((r) => r && r.imageFile).length, bytes: resultBytes },
        refs: { count: refCount, bytes: refBytes },
        orphans: { count: orphanCount, bytes: orphanBytes },
        images: { count: files.length, bytes: files.reduce((a, b) => a + b.size, 0) },
        lastRequests: lastRequests.size,
        completedTasks: completedTasks.size,
      },
    };
  }

  async function unlinkImageIfUnused(file) {
    if (typeof file !== 'string' || !IMAGE_FILE_RE.test(file)) return false;
    if (imageFileUsedByResult(file) || imageFileUsedByRequest(file)) return false;
    try {
      await fsp.unlink(path.join(imagesDir, file));
      return true;
    } catch {
      return false;
    }
  }

  function forgetCompletedFor(ids) {
    for (const [k, v] of Array.from(completedTasks.entries())) {
      if (v && ids.has(v.resultId)) completedTasks.delete(k);
    }
  }

  async function deleteResultsByIds(ids) {
    const idSet = ids instanceof Set ? ids : new Set(ids);
    const removed = results.filter((r) => r && idSet.has(r.id));
    if (!removed.length) return [];
    results = results.filter((r) => !(r && idSet.has(r.id)));
    for (const r of removed) {
      await unlinkImageIfUnused(r.imageFile);
      if (Array.isArray(r.references)) for (const x of r.references) if (x && x.file) await unlinkImageIfUnused(x.file);
    }
    forgetCompletedFor(idSet);
    await persistResults();
    await persistTasks();
    return removed;
  }

  async function handleResultDelete(req) {
    const body = await readJsonBody(req, MAX_CONFIG_BODY);
    const id = cleanText(typeof body.id === 'string' ? body.id : '', 80);
    if (!id) throw new ArkImageError('bad_request', '缺少参数', '需要要删除的结果 id。', { status: 400 });
    const target = results.find((r) => r && r.id === id);
    if (!target) throw new ArkImageError('result_not_found', '结果不存在', '这条结果可能已经被删除了。', { status: 404 });
    // 同一次「一次出多张」的结果整组一起删，避免留下半组。
    const ids = new Set([id]);
    if (target.groupId) for (const r of results) if (r && r.groupId === target.groupId) ids.add(r.id);
    const removed = await deleteResultsByIds(ids);
    log('info', `result deleted: ${removed.map((r) => r.id).join(',')}`);
    return { ok: true, deleted: removed.map((r) => r.id), deletedCount: removed.length, stats: (await storageStatsPayload()).stats };
  }

  async function handleResultsCleanup(req) {
    const body = await readJsonBody(req, MAX_CONFIG_BODY);
    const mode = body.mode === 'orphans' ? 'orphans' : 'old';
    if (mode === 'orphans') {
      const files = await scanImageFiles();
      const used = refsInUse();
      const resultFiles = new Set(results.filter((r) => r && r.imageFile).map((r) => r.imageFile));
      let removed = 0;
      let bytes = 0;
      for (const f of files) {
        if (used.has(f.name) || resultFiles.has(f.name)) continue;
        try {
          await fsp.unlink(path.join(imagesDir, f.name));
          removed += 1;
          bytes += f.size;
        } catch {
          /* ignore */
        }
      }
      log('info', `orphan images cleaned: ${removed} files, ${bytes} bytes`);
      return { ok: true, mode: 'orphans', removed, bytes, stats: (await storageStatsPayload()).stats };
    }
    const keepRaw = Number(body.keep);
    const keep = Number.isInteger(keepRaw) && keepRaw >= 1 && keepRaw <= MAX_RESULTS ? keepRaw : 50;
    const ordered = results.filter((r) => r && r.id).slice().sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    const kept = ordered.slice(0, keep);
    const keepIds = new Set(kept.map((r) => r.id));
    // 「一次出多张」的同组结果一起保留：清理后不留半组。
    const keptGroups = new Set(kept.filter((r) => r.groupId).map((r) => r.groupId));
    if (keptGroups.size) {
      for (const r of results) if (r && r.id && r.groupId && keptGroups.has(r.groupId)) keepIds.add(r.id);
    }
    const removed = await deleteResultsByIds(new Set(results.filter((r) => r && r.id && !keepIds.has(r.id)).map((r) => r.id)));
    log('info', `old results cleaned: removed ${removed.length}, keep ${keep}`);
    return { ok: true, mode: 'old', keep, removed: removed.length, stats: (await storageStatsPayload()).stats };
  }

  /* ------------------------------ 路由分发 ------------------------------ */

  function sendJson(res, status, payload) {
    if (res.writableEnded || res.headersSent) return;
    const body = Buffer.from(JSON.stringify(payload), 'utf8');
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': String(body.length),
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(body);
  }

  function methodNotAllowed(res, allow) {
    if (res.writableEnded || res.headersSent) return;
    try {
      res.setHeader('Allow', allow.join(', '));
    } catch {
      /* ignore */
    }
    sendJson(res, 405, {
      ok: false,
      error: { code: 'method_not_allowed', title: '请求方法不允许', message: `这个接口只支持 ${allow.join(' / ')}。`, status: 405 },
    });
  }

  async function dispatch(req, res, signal) {
    let url;
    try {
      url = new URL(req.url || '/', 'http://localhost');
    } catch {
      throw new ArkImageError('bad_request', '请求地址无效', '无法解析请求 URL。', { status: 400 });
    }
    const method = String(req.method || 'GET').toUpperCase();
    const fullPath = url.pathname;
    if (fullPath !== ROUTE && !fullPath.startsWith(`${ROUTE}/`)) {
      throw new ArkImageError('not_found', '接口不存在', '请求的接口路径不存在。', { status: 404 });
    }
    const sub = fullPath.slice(ROUTE.length) || '/';

    if (sub === '/health') {
      if (method !== 'GET' && method !== 'HEAD') {
        methodNotAllowed(res, ['GET', 'HEAD']);
        return;
      }
      sendJson(res, 200, {
        ok: true,
        name: PLUGIN_LABEL,
        version: VERSION,
        route: ROUTE,
        hasApiKey: !!effectiveApiKey(config).key,
      });
      return;
    }

    if (sub === '/config') {
      if (method === 'GET') {
        sendJson(res, 200, statePayload());
        return;
      }
      if (method === 'POST') {
        sendJson(res, 200, await handleConfigPost(req, res));
        return;
      }
      methodNotAllowed(res, ['GET', 'POST']);
      return;
    }

    if (sub === '/models') {
      if (method !== 'GET') {
        methodNotAllowed(res, ['GET']);
        return;
      }
      sendJson(res, 200, await handleModelsGet(req, res, url, signal));
      return;
    }

    if (sub === '/config/test') {
      if (method !== 'POST') {
        methodNotAllowed(res, ['POST']);
        return;
      }
      sendJson(res, 200, await handleConfigTest(req, signal));
      return;
    }

    if (sub === '/tasks') {
      if (method !== 'GET') {
        methodNotAllowed(res, ['GET']);
        return;
      }
      sendJson(res, 200, handleTasksGet(url));
      return;
    }

    if (sub === '/cancel') {
      if (method !== 'POST') {
        methodNotAllowed(res, ['POST']);
        return;
      }
      sendJson(res, 200, await handleCancel(req, signal));
      return;
    }

    if (sub === '/generate') {
      if (method !== 'POST') {
        methodNotAllowed(res, ['POST']);
        return;
      }
      sendJson(res, 200, await handleGenerate(req, res, signal));
      return;
    }

    if (sub === '/results') {
      if (method !== 'GET') {
        methodNotAllowed(res, ['GET']);
        return;
      }
      sendJson(res, 200, handleResultsGet(url));
      return;
    }

    if (sub === '/storage') {
      if (method !== 'GET') {
        methodNotAllowed(res, ['GET']);
        return;
      }
      sendJson(res, 200, await storageStatsPayload());
      return;
    }

    if (sub === '/results/delete') {
      if (method !== 'POST') {
        methodNotAllowed(res, ['POST']);
        return;
      }
      sendJson(res, 200, await handleResultDelete(req));
      return;
    }

    if (sub === '/results/cleanup') {
      if (method !== 'POST') {
        methodNotAllowed(res, ['POST']);
        return;
      }
      sendJson(res, 200, await handleResultsCleanup(req));
      return;
    }

    if (sub.startsWith('/image/')) {
      if (method !== 'GET' && method !== 'HEAD') {
        methodNotAllowed(res, ['GET', 'HEAD']);
        return;
      }
      await handleImageGet(req, res, sub, url);
      return;
    }

    throw new ArkImageError('not_found', '接口不存在', '请求的接口路径不存在。', { status: 404 });
  }

  async function handler(req, res) {
    const ac = new AbortController();
    inflight.add(ac);
    // 不再在响应关闭时 abort：生成任务与浏览器连接解耦，
    // 客户端刷新/断线不会打断已在扣费中的上游调用。
    // 终止只来自 /cancel 接口（用户主动）或插件卸载（mount 的 dispose）。
    try {
      await dispatch(req, res, ac.signal);
    } catch (err) {
      if (!res.writableEnded && !res.headersSent) {
        const status = err instanceof ArkImageError && Number.isInteger(err.status) && err.status >= 400 && err.status <= 599 ? err.status : 500;
        const payload = publicError(err);
        if (payload.error && status !== payload.error.status) payload.error.status = status;
        try {
          sendJson(res, status, payload);
        } catch {
          try {
            res.destroy();
          } catch {
            /* ignore */
          }
        }
      } else if (!res.writableEnded) {
        try {
          res.end();
        } catch {
          /* ignore */
        }
      }
      if (!(err instanceof ArkImageError)) log('warn', 'unhandled route error:', err?.stack || err);
    } finally {
      inflight.delete(ac);
    }
  }

  const mount = () => {
    const dispose = webServer.register({ kind: 'prefix', path: ROUTE, handler });
    return () => {
      try {
        for (const ac of inflight) {
          try {
            ac.abort();
          } catch {
            /* ignore */
          }
        }
        inflight.clear();
      } catch {
        /* ignore */
      }
      try {
        if (typeof dispose === 'function') dispose();
      } catch (err) {
        log('warn', 'route disposer failed:', err?.message || err);
      }
    };
  };

  if (typeof ctx.effect === 'function') ctx.effect(mount);
  else mount();

  log('info', `mounted at ${ROUTE}; dataDir=${dataDir}`);
}
