/**
 * dsh-ark-image — 火山方舟接入的纯函数层。
 * 这里不依赖任何 DSH 内部模块，方便单测与独立复用。
 */

import { insightForModel } from './model-insights.js';

export const DEFAULT_MODEL = 'doubao-seedream-5-5-261028';
export const DEFAULT_BASE_URL = 'https://ark.cn-beijing.volces.com/api/v3';

/** 模型厂商预设：每种厂商对应一种请求协议。 */
export const DEFAULT_PROVIDER = 'ark';

export const PROVIDER_PRESETS = Object.freeze([
  Object.freeze({
    id: 'ark',
    label: '火山方舟',
    protocol: 'ark',
    baseUrl: DEFAULT_BASE_URL,
    hint: '默认方舟地址；可填代理网关，仅 http(s)，不带查询参数。',
    keyHint: '在火山方舟控制台创建 API Key，并确认已开通所选模型。',
    sampleModels: [DEFAULT_MODEL],
  }),
  Object.freeze({
    id: 'openai',
    label: 'OpenAI',
    protocol: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    hint: 'OpenAI 官方地址，或支持 /images/generations 与 /images/edits 的 OpenAI 兼容网关。',
    keyHint: '使用 OpenAI 的 API Key；走中转网关时把 Base URL 一并改成网关地址。',
    sampleModels: ['gpt-image-2.6-sunburst', 'gpt-image-2.6-flare', 'gpt-image-2.5-sunburst'],
  }),
  Object.freeze({
    id: 'gemini',
    label: 'Google Gemini',
    protocol: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    hint: 'Google AI Studio 的 Gemini API 地址，或兼容代理地址。',
    keyHint: '使用 Google AI Studio 的 API Key（x-goog-api-key 鉴权）。',
    sampleModels: ['gemini-nano-banana-3', 'gemini-nano-banana-2.1', 'gemini-3.1-flash-image', 'gemini-3-pro-image'],
  }),
  Object.freeze({
    id: 'custom',
    label: '自定义 OpenAI 兼容',
    protocol: 'openai',
    baseUrl: '',
    hint: '填 OpenAI 兼容网关地址（通常以 /v1 结尾）：文生图走 /images/generations，参考图走 /images/edits，模型列表走 /models。',
    keyHint: '填网关要求的 API Key（Bearer 方式发送）。',
    sampleModels: [],
  }),
]);

export function getProviderPreset(provider) {
  const id = String(provider || '').trim().toLowerCase();
  return PROVIDER_PRESETS.find((p) => p.id === id) || PROVIDER_PRESETS[0];
}

export function providerProtocol(provider) {
  return getProviderPreset(provider).protocol;
}

export function providerLabel(provider) {
  return getProviderPreset(provider).label;
}

export const LIMITS = Object.freeze({
  maxRefs: 10,
  maxRefBytes: 30 * 1024 * 1024,
  maxImageBytes: 64 * 1024 * 1024,
  maxBodyBytes: 64 * 1024 * 1024,
  maxPromptChars: 8000,
  maxNoteChars: 2000,
});

export const DEFAULT_CONFIG = Object.freeze({
  provider: DEFAULT_PROVIDER,
  baseUrl: DEFAULT_BASE_URL,
  apiKey: '',
  textModel: 'auto',
  imageModel: 'auto',
  visionModel: 'auto',
  myModels: Object.freeze([DEFAULT_MODEL]),
  size: '2K',
  outputFormat: 'jpeg',
  watermark: false,
  timeoutMs: 180000,
  fallbackMode: 'auto',
  configuredAt: '',
});

export const MEDIA_EXT = Object.freeze({
  'image/png': 'png',
  'image/jpeg': 'jpeg',
  'image/webp': 'webp',
  'image/gif': 'gif',
});

export class ArkImageError extends Error {
  constructor(code, title, message, options = {}) {
    super(message);
    this.name = 'ArkImageError';
    this.code = code;
    this.title = title;
    this.status = Number.isInteger(options.status) ? options.status : 400;
    this.hint = options.hint || '';
    this.detail = options.detail || '';
    this.retryable = options.retryable === true;
    this.retryAfterMs = Number.isFinite(options.retryAfterMs) ? options.retryAfterMs : 0;
    this.upstreamStatus = options.upstreamStatus;
    this.upstreamMessage = options.upstreamMessage || '';
    this.requestId = options.requestId || '';
  }
}

export function isRecord(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
}

export function cleanText(value, max) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, max);
}

/**
 * 幂等闸门：同一会话 + 同一 clientRequestId 视为同一次生成请求。
 * 客户端重试/刷新后重复发送时，服务端据此回放已完成的结果或拒绝并发重复。
 */
export function taskKey(sessionId, clientRequestId) {
  return `${sessionId || '*'}\u0000${clientRequestId}`;
}

/** 客户端生成的请求 ID 形状：uuid 或带前缀的随机串，允许字母数字与 -_.:。 */
export function isValidClientRequestId(value) {
  return typeof value === 'string' && /^[A-Za-z0-9._:-]{8,128}$/.test(value) && !/^\s/.test(value);
}

const LAST_REQUEST_STATUSES = ['running', 'done', 'failed', 'cancelled'];
const LAST_REQUEST_REF_FILE_RE = /^[0-9a-f-]{36}(?:-ref-[0-9]+)?\.(?:jpeg|png|webp|gif)$/;

/**
 * 「上次请求」的公开形态：不论成功、失败还是取消，都保留这次要求的提示词、
 * 参考图与模型（「重新生成」以它为准，而不是只认成功写入相册的结果）。
 * 不泄露内部字段（临时文件前缀、参考图字节等）。
 */
export function publicLastRequest(record, route = '') {
  if (!isRecord(record)) return null;
  if (typeof record.requestId !== 'string' || !record.requestId) return null;
  if (typeof record.prompt !== 'string' || !record.prompt) return null;
  const error = isRecord(record.error)
    ? {
        ...(typeof record.error.code === 'string' ? { code: record.error.code } : {}),
        ...(typeof record.error.title === 'string' ? { title: record.error.title } : {}),
        ...(typeof record.error.message === 'string' ? { message: record.error.message } : {}),
        ...(typeof record.error.hint === 'string' ? { hint: record.error.hint } : {}),
      }
    : null;
  const refs = Array.isArray(record.references) ? record.references : [];
  return {
    requestId: record.requestId,
    clientRequestId: typeof record.clientRequestId === 'string' ? record.clientRequestId : '',
    sessionId: typeof record.sessionId === 'string' ? record.sessionId : '',
    prompt: record.prompt,
    referenceNote: typeof record.referenceNote === 'string' ? record.referenceNote : '',
    mode: record.mode === 'image' ? 'image' : 'text',
    requestedModel: typeof record.requestedModel === 'string' && record.requestedModel ? record.requestedModel : null,
    model: typeof record.model === 'string' ? record.model : '',
    createdAt: typeof record.createdAt === 'string' ? record.createdAt : '',
    status: LAST_REQUEST_STATUSES.includes(record.status) ? record.status : 'running',
    error: error && Object.keys(error).length ? error : null,
    resultId: typeof record.resultId === 'string' && record.resultId ? record.resultId : null,
    count: Number.isFinite(record.count) && record.count > 1 ? record.count : 1,
    references: refs
      .filter((r) => isRecord(r) && typeof r.file === 'string' && LAST_REQUEST_REF_FILE_RE.test(r.file))
      .map((r) => ({ url: `${route}/image/${r.file}`, mediaType: r.mediaType || 'image/png', name: r.name || '' })),
  };
}

export function publicError(error) {
  if (error instanceof ArkImageError) {
    const out = {
      code: error.code,
      title: error.title,
      message: error.message,
      status: error.status,
    };
    if (error.hint) out.hint = error.hint;
    if (error.detail) out.detail = String(error.detail).slice(0, 2000);
    if (error.requestId) out.requestId = String(error.requestId).slice(0, 128);
    if (error.retryable) out.retryable = true;
    return { ok: false, error: out };
  }
  const detail = error && error.message ? String(error.message).slice(0, 800) : String(error).slice(0, 800);
  return {
    ok: false,
    error: {
      code: 'internal_error',
      title: '生图插件内部错误',
      message: '插件遇到了未预期的问题，错误已隔离，不会影响主对话和 wallpaper。可以查看下方详情或重试。',
      status: 500,
      detail,
    },
  };
}

/* ------------------------------------------------------------------ */
/* 配置                                                                 */
/* ------------------------------------------------------------------ */

function badConfig(field, message) {
  throw new ArkImageError('invalid_config', '配置项无效', `${field}：${message}`, { status: 400 });
}

export function trimTrailingSlash(url) {
  return String(url || '').trim().replace(/\/+$/, '');
}

function validateBaseUrl(value) {
  if (typeof value !== 'string' || !value.trim()) badConfig('Base URL', '不能为空');
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    badConfig('Base URL', '不是合法的 URL，应以 https:// 开头');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') badConfig('Base URL', '只支持 http:// 或 https://');
  if (url.username || url.password) badConfig('Base URL', '不要把账号密码写进 URL');
  if (url.search || url.hash) badConfig('Base URL', '不要包含查询参数或 # 片段');
  return trimTrailingSlash(url.toString());
}

function validateModelId(value, field, allowEmpty = false) {
  if (typeof value !== 'string') badConfig(field, '必须是字符串');
  const v = value.trim();
  if (!v) {
    if (allowEmpty) return '';
    return 'auto';
  }
  if (v === 'auto') return v;
  if (v.length > 200) badConfig(field, '模型 ID 不能超过 200 个字符');
  if (/[\r\n\t]/.test(v)) badConfig(field, '模型 ID 不能包含换行或制表符');
  return v;
}

/**
 * 校验并合并配置补丁。apiKey 留空 = 保留旧值；clearApiKey:true = 清空。
 * 未知字段会被忽略，方便前后端灰度升级。
 */
export function mergeConfig(current, patch) {
  if (!isRecord(patch)) {
    throw new ArkImageError('invalid_config', '配置格式错误', '配置内容必须是一个 JSON 对象。', { status: 400 });
  }
  const next = {
    ...current,
    myModels: Array.isArray(current.myModels) ? [...current.myModels] : [...DEFAULT_CONFIG.myModels],
  };

  if ('provider' in patch) {
    const id = String(patch.provider ?? '').trim().toLowerCase();
    if (!PROVIDER_PRESETS.some((p) => p.id === id)) badConfig('模型厂商', '不支持的厂商；请从列表中选择');
    next.provider = id;
  }

  if ('baseUrl' in patch) next.baseUrl = validateBaseUrl(patch.baseUrl);

  if (patch.clearApiKey === true) {
    next.apiKey = '';
  } else if (typeof patch.apiKey === 'string' && patch.apiKey.trim()) {
    const key = patch.apiKey.trim();
    if (key.length > 5000) badConfig('API Key', '长度异常（超过 5000 字符）');
    if (/[\r\n\t]/.test(key)) badConfig('API Key', '不能包含换行或制表符');
    next.apiKey = key;
  } else if ('apiKey' in patch && patch.apiKey !== undefined && patch.apiKey !== null && typeof patch.apiKey !== 'string') {
    badConfig('API Key', '必须是字符串');
  }

  if ('textModel' in patch) next.textModel = validateModelId(patch.textModel, '文生图模型');
  if ('imageModel' in patch) next.imageModel = validateModelId(patch.imageModel, '图生图模型');
  if ('visionModel' in patch) next.visionModel = validateModelId(patch.visionModel, '视觉描述模型', true);

  if ('myModels' in patch) {
    if (!Array.isArray(patch.myModels)) badConfig('本地模型列表', '必须是字符串数组');
    const seen = new Set();
    for (const raw of patch.myModels) {
      if (typeof raw !== 'string') badConfig('本地模型列表', '只能包含字符串（模型或推理接入点 ID）');
      const id = raw.trim();
      if (!id) continue;
      if (id.length > 200) badConfig('本地模型列表', '单个模型 ID 不能超过 200 个字符');
      if (/[\r\n\t]/.test(id)) badConfig('本地模型列表', '模型 ID 不能包含换行或制表符');
      seen.add(id);
    }
    if (seen.size > 100) badConfig('本地模型列表', '最多填写 100 个模型');
    next.myModels = [...seen];
  }

  if ('size' in patch) {
    const v = String(patch.size ?? '').trim();
    if (!/^(?:1K|1\.5K|2K|4K|[1-9]\d{2,3}x[1-9]\d{2,3})$/i.test(v)) {
      badConfig('图片尺寸', '支持 1K / 1.5K / 2K / 4K，或“宽x高”（例如 2048x2048）');
    }
    next.size = v.toUpperCase().replace('X', 'x');
  }

  if ('outputFormat' in patch) {
    const v = String(patch.outputFormat ?? '').trim().toLowerCase();
    // 火山方舟 Seedream 的 output_format 目前只接受 jpeg / png。
    if (!['jpeg', 'png'].includes(v)) badConfig('输出格式', '只支持 jpeg / png');
    next.outputFormat = v;
  }

  if ('watermark' in patch) {
    if (typeof patch.watermark !== 'boolean') badConfig('水印', '必须是 true 或 false');
    next.watermark = patch.watermark;
  }

  if ('timeoutMs' in patch) {
    const n = Number(patch.timeoutMs);
    if (!Number.isInteger(n) || n < 10000 || n > 600000) badConfig('超时时间', '必须是 10000–600000 之间的整数（毫秒）');
    next.timeoutMs = n;
  }

  if ('fallbackMode' in patch) {
    const v = String(patch.fallbackMode ?? '').trim().toLowerCase();
    if (!['auto', 'off'].includes(v)) badConfig('图生图降级', '只支持 auto 或 off');
    next.fallbackMode = v;
  }

  if ('configuredAt' in patch) {
    const v = String(patch.configuredAt ?? '').trim();
    if (v && (v.length > 40 || Number.isNaN(Date.parse(v)))) badConfig('配置时间', '不是合法的时间戳');
    next.configuredAt = v;
  }

  return next;
}

/** 从磁盘读回来的配置做宽容清洗：坏字段回退默认值，不让整个插件挂掉。 */
export function coerceConfig(raw) {
  let cfg = { ...DEFAULT_CONFIG, myModels: [...DEFAULT_CONFIG.myModels] };
  if (!isRecord(raw)) return cfg;
  const keys = ['provider', 'baseUrl', 'textModel', 'imageModel', 'visionModel', 'myModels', 'size', 'outputFormat', 'watermark', 'timeoutMs', 'fallbackMode', 'configuredAt'];
  for (const key of keys) {
    if (!(key in raw)) continue;
    try {
      cfg = mergeConfig(cfg, { [key]: raw[key] });
    } catch {
      /* 保留上一个合法值 */
    }
  }
  if (typeof raw.apiKey === 'string' && raw.apiKey.trim()) {
    try {
      cfg = mergeConfig(cfg, { apiKey: raw.apiKey });
    } catch {
      /* ignore */
    }
  }
  return cfg;
}

export function effectiveApiKey(config, env = process.env) {
  const own = typeof config.apiKey === 'string' ? config.apiKey.trim() : '';
  if (own) return { key: own, source: 'config' };
  const fromEnv = typeof env.ARK_API_KEY === 'string' ? env.ARK_API_KEY.trim() : '';
  if (fromEnv) return { key: fromEnv, source: 'env' };
  return { key: '', source: 'none' };
}

/** 给前端的脱敏配置：永不回传 API Key 明文。 */
export function publicConfig(config, env = process.env) {
  const { key, source } = effectiveApiKey(config, env);
  const out = {
    ...config,
    apiKey: '',
    myModels: [...config.myModels],
    hasApiKey: !!key,
    apiKeyHint: key ? `••••••••${key.slice(-4)}` : '',
    apiKeySource: source,
  };
  return out;
}

/* ------------------------------------------------------------------ */
/* 模型能力推断与选择                                                   */
/* ------------------------------------------------------------------ */

function toList(value) {
  if (Array.isArray(value)) return value.map((x) => String(x || '').toLowerCase().trim()).filter(Boolean);
  if (typeof value === 'string') return value.toLowerCase().split(/[\s,|]+/).map((s) => s.trim()).filter(Boolean);
  return [];
}

/**
 * 火山方舟的模型列表字段会演进；优先读显式 capabilities，再读 domain / modalities，
 * 最后用已知模型族名兜底。推断只用于“自动”选择；用户显式绑定永远优先。
 */
export function deriveCapabilities(id, raw = {}) {
  const caps = raw && isRecord(raw.capabilities) ? raw.capabilities : null;
  if (caps && (typeof caps.textToImage === 'boolean' || typeof caps.imageToImage === 'boolean' || typeof caps.vision === 'boolean')) {
    return {
      textToImage: caps.textToImage === true,
      imageToImage: caps.imageToImage === true,
      vision: caps.vision === true,
    };
  }

  const name = String(id || '').toLowerCase();
  const domain = String(raw?.domain ?? raw?.task_type ?? raw?.taskType ?? raw?.task ?? '').toLowerCase();
  const mods = isRecord(raw?.modalities) ? raw.modalities : {};
  const inputs = [...new Set([
    ...toList(mods.input),
    ...toList(mods.input_modalities),
    ...toList(raw?.input_modalities),
    ...toList(raw?.inputModalities),
  ])];
  const outputs = [...new Set([
    ...toList(mods.output),
    ...toList(mods.output_modalities),
    ...toList(raw?.output_modalities),
    ...toList(raw?.outputModalities),
  ])];

  const isVideo = /seedance|video|t2v|i2v|music|audio|speech|tts|embedding|rerank/.test(`${name} ${domain}`);
  const isImageName = /seedream|seededit|flux|stable[-_ ]?diffusion|sdxl|imagen|dall[-_ ]?e|gpt-image|image[-_ ]?gen|gemini.*image|flash[-_ ]?image|image[-_ ]?preview|nano[-_ ]?banana|grok.*image|kolors|wanx|cogview|hunyuan.*image|qwen.*image|image[-_ ]?edit|kontext/.test(name);
  const isEditOnly = /seededit/.test(name) && !/seedream/.test(name);
  const outputImage = outputs.includes('image') || outputs.includes('images');

  let textToImage = false;
  let imageToImage = false;

  const familyI2i = /seedream|seededit|flux|kontext|image[-_ ]?edit|gpt-image|gemini.*image|flash[-_ ]?image|image[-_ ]?preview|nano[-_ ]?banana|grok.*image|qwen.*image/.test(name);

  if (domain) {
    const videoDomain = /video|music|audio|speech|tts|embedding|rerank/.test(domain);
    if (!videoDomain) {
      const dT2i = /(text[-_ ]?(to|2)[-_ ]?image|t2i|image[-_ ]?generations?|txt2img)/.test(domain);
      const dI2i = /(image[-_ ]?(to|2)[-_ ]?image|i2i|img2img|image[-_ ]?edit|inpaint|outpaint|\bedit\b)/.test(domain);
      textToImage = dT2i || (/seedream/.test(name) && !dI2i);
      // 明确的 text-to-image 域如果只接受文本输入，就不要仅凭输出里出现 image 就推断图生图。
      imageToImage = dI2i || (!isVideo && (familyI2i || (outputImage && inputs.includes('image'))));
    }
  } else if (outputImage) {
    textToImage = !isVideo && !isEditOnly;
    imageToImage = inputs.includes('image') || familyI2i;
  } else {
    textToImage = isImageName && !isVideo && !isEditOnly;
    imageToImage = isImageName && !isVideo && familyI2i;
  }

  const vision = !isVideo && (
    /(^|[^a-z])(vision|vlm|vl|omni|multimodal|pixtral|llava)([^a-z]|$)/.test(name)
    || /seed[-_ ]?1[._-]?6|doubao.*vision|gpt-4o|gpt-4\.1|gemini|claude|qwen.*vl/.test(name)
    || (inputs.includes('image') && !outputImage)
    || (/(vision|vlm|multimodal|vqa)/.test(domain) && !/image[-_ ]?(gen|edit)/.test(domain))
  );

  return { textToImage: !!textToImage, imageToImage: !!imageToImage, vision: !!vision };
}

/**
 * Seedream 5.x 支持 output_format（jpeg/png）；Seedream 4.0 的
 * /images/generations 不接受该字段（会返回 400 InvalidParameter），
 * 只返回它自己的默认 JPEG 格式。自定义接入点无法从 ID 判断时按保守
 * 策略省略该字段，交给接口默认值，避免误伤旧模型。
 */
export function modelSupportsOutputFormat(modelId) {
  return /seedream[-_ ]?5(?:[-_.]?[05])/i.test(String(modelId || ''));
}

export function normalizeModelEntry(raw, source = 'remote') {
  const id = String(raw?.id ?? raw?.model ?? raw?.name ?? '').trim();
  if (!id) return null;
  const display = String(raw?.name ?? raw?.displayName ?? raw?.display_name ?? id).trim();
  return {
    id,
    name: display || id,
    ownedBy: String(raw?.owned_by ?? raw?.ownedBy ?? raw?.owner ?? ''),
    domain: String(raw?.domain ?? raw?.task_type ?? raw?.taskType ?? ''),
    capabilities: deriveCapabilities(id, raw),
    source,
  };
}

export function localModelIds(config) {
  const provider = config.provider || DEFAULT_PROVIDER;
  const ids = new Set(Array.isArray(config.myModels)
    ? config.myModels.filter((id) => provider === DEFAULT_PROVIDER || id !== DEFAULT_MODEL)
    : []);
  for (const field of ['textModel', 'imageModel', 'visionModel']) {
    const v = config[field];
    if (typeof v === 'string' && v && v !== 'auto') ids.add(v);
  }
  if (!ids.size && provider === DEFAULT_PROVIDER) ids.add(DEFAULT_MODEL);
  return [...ids];
}

/**
 * 合并缓存到的方舟模型与本地配置模型；本地的自动生成模型始终保留。
 * localIds 可以覆盖（单测用）。
 */
export function buildCatalog(config, remoteEntries = [], localIds = null) {
  const map = new Map();
  for (const raw of Array.isArray(remoteEntries) ? remoteEntries : []) {
    const entry = normalizeModelEntry(raw, 'remote');
    if (entry) map.set(entry.id, entry);
  }
  for (const id of localIds || localModelIds(config)) {
    const existing = map.get(id);
    if (existing) {
      map.set(id, { ...existing, source: 'both', local: true });
    } else {
      const entry = normalizeModelEntry({ id }, 'local');
      if (entry) map.set(id, { ...entry, local: true });
    }
  }
  const out = [...map.values()].map((m) => ({ ...m, local: m.local === true || m.source === 'both' }));
  const rank = (m) => {
    let n = 0;
    if (m.id === DEFAULT_MODEL) n -= 100;
    if (m.source === 'remote' || m.source === 'both') n -= 10;
    if (m.capabilities?.textToImage || m.capabilities?.imageToImage) n -= 5;
    return n;
  };
  return out
    .sort((a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id))
    .map((m) => ({ ...m, insight: insightForModel(m) }));
}

function pickAutoImage(catalog, capability, provider = DEFAULT_PROVIDER) {
  const hits = catalog.filter((m) => m.capabilities && m.capabilities[capability] === true);
  if (!hits.length) return null;
  const score = (m) => {
    let s = 0;
    if (provider === DEFAULT_PROVIDER) {
      if (m.id === DEFAULT_MODEL) s += 1000;
      if (/seedream[-_ ]?5[.-]?5/.test(m.id)) s += 300;
      else if (/seedream[-_ ]?5/.test(m.id)) s += 220;
      else if (/seedream[-_ ]?4/.test(m.id)) s += 150;
      else if (/seedream/.test(m.id)) s += 80;
    }
    if (/gpt-image|gemini.*image|flash[-_ ]?image|image[-_ ]?preview|nano[-_ ]?banana|qwen.*image|grok.*image/.test(m.id)) s += 240;
    if (m.source === 'remote' || m.source === 'both') s += 20;
    if (/video|seedance|seededit|image[-_ ]?edit|music|audio/.test(m.id)) s -= 60;
    return s;
  };
  return hits.slice().sort((a, b) => score(b) - score(a) || a.id.localeCompare(b.id))[0];
}

function pickAutoVision(catalog) {
  const hits = catalog.filter((m) => m.capabilities?.vision && !m.capabilities?.textToImage && !m.capabilities?.imageToImage);
  if (!hits.length) return null;
  const score = (m) => {
    let s = 0;
    if (/seed[-_ ]?1[._-]?6/.test(m.id)) s += 100;
    if (/(^|[^a-z])vision([^a-z]|$)|vlm|(^|[^a-z])vl([^a-z]|$)/.test(m.id)) s += 60;
    if (m.source === 'remote' || m.source === 'both') s += 20;
    if (/video|seedance|music|audio/.test(m.id)) s -= 80;
    return s;
  };
  return hits.slice().sort((a, b) => score(b) - score(a) || a.id.localeCompare(b.id))[0];
}

export function resolveModels(config, catalog) {
  const provider = config.provider || DEFAULT_PROVIDER;
  const fallbackModel = provider === DEFAULT_PROVIDER ? DEFAULT_MODEL : (getProviderPreset(provider).sampleModels[0] || DEFAULT_MODEL);
  const pick = (pref, cap, label) => {
    if (pref && pref !== 'auto') {
      const known = catalog.find((m) => m.id === pref);
      return {
        model: pref,
        source: 'bound',
        reason: `手动绑定${label}模型${known ? '' : '（当前模型列表中未找到该 ID，将直接尝试调用）'}`,
      };
    }
    const hit = pickAutoImage(catalog, cap, provider);
    if (hit) {
      return {
        model: hit.id,
        source: 'auto',
        reason: `自动识别：${hit.id} 声明支持${label}${hit.local ? '（本地配置）' : ''}`,
      };
    }
    return {
      model: fallbackModel,
      source: 'auto-fallback',
      reason: `没有从模型列表识别出支持${label}的模型，回退到内置默认模型 ${fallbackModel}`,
    };
  };

  const text = pick(config.textModel, 'textToImage', '文生图');
  const image = pick(config.imageModel, 'imageToImage', '图生图');

  let vision;
  if (!config.visionModel) {
    vision = { model: null, source: 'disabled', reason: '已关闭参考图自动描述；不支持图生图时只能使用你手写的参考图描述。' };
  } else if (config.visionModel !== 'auto') {
    vision = { model: config.visionModel, source: 'bound', reason: '手动绑定的视觉描述模型' };
  } else {
    const hit = pickAutoVision(catalog);
    vision = hit
      ? { model: hit.id, source: 'auto', reason: `自动识别：${hit.id} 可做视觉描述` }
      : { model: null, source: 'unavailable', reason: '模型列表里没有可用的视觉描述模型；图生图不被支持时只能使用手写参考图描述。' };
  }

  return { text, image, vision };
}

/* ------------------------------------------------------------------ */
/* 上游响应、参考图                                                   */
/* ------------------------------------------------------------------ */

export function sniffImageMediaType(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input || []);
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  if (buf.length >= 6) {
    const sig = buf.subarray(0, 6).toString('ascii');
    if (sig === 'GIF87a' || sig === 'GIF89a') return 'image/gif';
  }
  return null;
}

export function parseReference(ref, index = 0, limits = LIMITS) {
  const label = `第 ${index + 1} 张参考图`;
  const raw = typeof ref === 'string' ? ref : ref?.dataUrl;
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new ArkImageError('invalid_reference', `${label}格式无效`, '参考图需要是 base64 data URL。请在“+”窗口重新选择参考图。', { status: 400 });
  }
  const text = raw.trim();
  const match = /^data:([^;,]*)(?:;[^,]*)?;base64,([\s\S]+)$/i.exec(text);
  if (!match) {
    throw new ArkImageError('invalid_reference', `${label}格式无效`, '参考图必须是 base64 data URL（例如 data:image/png;base64,...），不支持直接传外链。', { status: 400 });
  }
  const b64 = match[2].replace(/\s+/g, '');
  if (!b64 || !/^[A-Za-z0-9+/]*={0,2}$/.test(b64)) {
    throw new ArkImageError('invalid_reference', `${label}不是有效的 base64`, '请重新选择参考图，插件会在浏览器里重新压缩转换。', { status: 400 });
  }
  const buffer = Buffer.from(b64, 'base64');
  if (!buffer.length) {
    throw new ArkImageError('invalid_reference', `${label}内容为空`, '请重新选择一张有效的图片。', { status: 400 });
  }
  if (buffer.length > limits.maxRefBytes) {
    throw new ArkImageError('reference_too_large', `${label}过大`, `单张参考图不能超过 ${Math.round(limits.maxRefBytes / 1024 / 1024)} MB，请换一张较小的图。`, { status: 413 });
  }
  const mediaType = sniffImageMediaType(buffer);
  if (!mediaType) {
    throw new ArkImageError('invalid_reference', `${label}不是支持的图片`, '只支持 PNG、JPEG、WebP、GIF 参考图。', { status: 400 });
  }
  const safeName = cleanText(typeof ref === 'object' && ref ? String(ref.name || '') : '', 120) || `ref-${index + 1}.${MEDIA_EXT[mediaType]}`;
  return {
    dataUrl: `data:${mediaType};base64,${buffer.toString('base64')}`,
    buffer,
    mediaType,
    ext: MEDIA_EXT[mediaType],
    name: safeName,
  };
}

function parseRetryAfter(value) {
  if (!value) return 0;
  const s = String(value).trim();
  if (/^\d+(?:\.\d+)?$/.test(s)) return Math.min(10000, Math.max(0, Math.round(Number(s) * 1000)));
  const date = Date.parse(s);
  if (Number.isFinite(date)) return Math.min(10000, Math.max(0, date - Date.now()));
  return 0;
}

/** 把上游的非 2xx 响应归类为可操作的错误（默认按火山方舟的文案）。 */
export function upstreamError(status, bodyText, headers = {}, provider = 'ark') {
  const text = typeof bodyText === 'string' ? bodyText : '';
  let upstreamMessage = '';
  let code = '';
  try {
    const parsed = JSON.parse(text);
    upstreamMessage = parsed?.error?.message || parsed?.message || '';
    code = parsed?.error?.code || parsed?.error?.type || '';
  } catch {
    upstreamMessage = text.slice(0, 300);
  }
  const detailParts = [`HTTP ${status}`];
  if (code) detailParts.push(String(code).slice(0, 80));
  if (upstreamMessage) detailParts.push(String(upstreamMessage).slice(0, 800));
  else if (text) detailParts.push(text.slice(0, 300));
  const detail = detailParts.join(' · ');
  const retryAfter = parseRetryAfter(headers['retry-after'] ?? headers['Retry-After']);
  const requestId = (String(upstreamMessage || '').match(/Request id:\s*([A-Za-z0-9_-]+)/i) || [])[1] || '';
  const opts = { detail, upstreamStatus: status, upstreamMessage: String(upstreamMessage || ''), requestId };
  const policyHaystack = `${code} ${upstreamMessage}`;
  const modelNotOpen = /ModelNotOpen|model\s+not\s+open|model\s+has\s+not\s+been\s+activated|未开通|未激活/i.test(policyHaystack)
    || /InvalidEndpointOrModel\.NotFound|ModelNotOpen/i.test(String(code || ''));
  const outputPolicy = /OutputImageSensitiveContentDetected|copyright\s+restrictions?|output image may be related to copyright/i.test(policyHaystack);
  const inputImagePolicy = !outputPolicy && /InputImageSensitiveContentDetected|(?:reference|input|uploaded|source)\s+image[^.;\n]{0,32}(?:sensitive|policy|moderation|violation|content)/i.test(policyHaystack);
  const inputTextPolicy = !outputPolicy && !inputImagePolicy && /InputTextSensitiveContentDetected|(?:prompt|input\s+text|text\s+input)[^.;\n]{0,32}(?:sensitive|policy|moderation|violation|content)/i.test(policyHaystack);
  const genericPolicy = !outputPolicy && !inputImagePolicy && !inputTextPolicy && /SensitiveContentDetected|PolicyViolation|sensitive\s+content|content\s+policy|内容安全|敏感内容/i.test(policyHaystack);
  let error;

  if (status === 401) {
    error = new ArkImageError('auth_error', 'API Key 无效或已过期', '火山方舟拒绝了这次调用（401）。请到“方舟生图设置”检查 API Key 是否填写正确、是否已启用。', {
      ...opts, status: 502, hint: '可点击设置里的“测试连接”验证 Key 是否有效。',
    });
  } else if (status === 403) {
    error = new ArkImageError('permission_denied', '没有调用权限', '火山方舟返回 403：当前账号或推理接入点没有调用该模型的权限（也可能是模型未开通）。', {
      ...opts, status: 502, hint: '请确认模型/推理接入点 ID 属于当前账号，且已经在火山方舟控制台开通对应模型。',
    });
  } else if (status === 429) {
    error = new ArkImageError('rate_limited', '请求过于频繁或额度不足', '火山方舟返回 429：触发了限流，或当前账号的免费额度/余额不足。请稍等一会儿再试。', {
      ...opts, status: 429, retryable: true, retryAfterMs: retryAfter, hint: '已自动重试过一次；仍失败时请检查火山方舟的限流与账户余额。',
    });
  } else if (status === 413) {
    error = new ArkImageError('payload_too_large', '请求内容过大', '火山方舟返回 413：参考图或提示词太大，超出了接口限制。请减少参考图数量或换一张更小的图。', {
      ...opts, status: 413,
    });
  } else if (status >= 500) {
    error = new ArkImageError('upstream_unavailable', '火山方舟服务暂时不可用', `火山方舟返回 ${status}：服务端暂时不可用，本次没有生成图片、不会扣费。请稍后点击“原样重试”。`, {
      ...opts, status: 502, retryable: true, retryAfterMs: retryAfter || 700,
    });
  } else if (status === 404) {
    if (modelNotOpen) {
      error = new ArkImageError('model_not_open', '这个模型未开通', '火山方舟返回 404 / ModelNotOpen：当前账号没有开通所选的模型或推理接入点，本次没有生成图片，也不会写入对话。这不是提示词的问题；同一个提示词用已开通的 Seedream 5.5 可以正常生成。', {
        ...opts, status: 502,
        hint: '到火山方舟控制台「开通管理」开通该模型；或点提示里的“打开设置”改用已开通的模型，或在输入框旁的下拉框里改选模型后重试。',
      });
    } else {
      error = new ArkImageError('model_not_found', '模型或接口不存在', '火山方舟返回 404：模型 / 推理接入点 ID 可能写错，或当前 Base URL 不对。', {
        ...opts, status: 502, hint: '检查设置里的 Base URL（默认 https://ark.cn-beijing.volces.com/api/v3）与模型 ID。',
      });
    }
  } else if (status === 400 || status === 422) {
    if (outputPolicy || genericPolicy) {
      error = new ArkImageError('output_policy_blocked', '生成结果被方舟输出审核拦截', `火山方舟返回 ${status}：这次命中的是上游的“输出内容审核”——被拦的是即将返回的图片，不是提示词格式、接口参数、API Key、余额或权限问题。本次没有生成图片，也不会写入对话。输出审核存在误判，同一提示词和参考图可以直接重试，或换一个模型再试。`, {
        ...opts, status: 502,
        hint: '先点“原样重试”再生成一次，无需重输提示词或重传参考图；仍被拦可换一个生图模型，或减少对具体作品/角色/品牌/画风细节的还原。连续被拦时，展开“查看上游错误详情”把 Request id 发给火山方舟反馈。',
      });
    } else if (inputImagePolicy) {
      error = new ArkImageError('input_image_policy_blocked', '参考图被内容审核拦截', `火山方舟返回 ${status}：参考图疑似涉及敏感内容或版权限制，被上游内容审核拦截。`, {
        ...opts, status: 502,
        hint: '请更换参考图，或降低对原图角色/画风/构图的还原度后再试；去掉具体 IP、角色、明星或品牌特征通常能避免误判。',
      });
    } else if (inputTextPolicy) {
      error = new ArkImageError('input_text_policy_blocked', '提示词被内容审核拦截', `火山方舟返回 ${status}：提示词疑似触发内容安全策略，被上游内容审核拦截。`, {
        ...opts, status: 502,
        hint: '请改写提示词，去掉可能涉及暴力、色情、侵权、具体 IP/角色名或其他敏感描述后再试。',
      });
    } else {
      error = new ArkImageError('upstream_error', '生图参数被火山方舟拒绝', `火山方舟返回 ${status}：${upstreamMessage || '请求参数有误'}`, {
        ...opts, status: 502, hint: '可尝试调整图片尺寸、关闭水印，或在设置里检查模型是否支持当前请求方式。',
      });
    }
  } else {
    error = new ArkImageError('upstream_error', '火山方舟返回了错误', `火山方舟返回 ${status}：${upstreamMessage || '未知错误'}`, { ...opts, status: 502 });
  }
  if (provider && provider !== 'ark') {
    const label = getProviderPreset(provider).label;
    const swap = (s) => String(s || '')
      .replace(/方舟生图设置/g, '生图设置')
      .replace(/火山方舟/g, label)
      .replace(/方舟/g, label);
    error.title = swap(error.title);
    error.message = swap(error.message);
    error.hint = swap(error.hint);
  }
  return error;
}

/** 判断 400 是否属于“当前模型/接口不支持参考图输入”，只有这种情况才触发降级。 */
export function isImageInputUnsupported(error) {
  if (!(error instanceof ArkImageError)) return false;
  if (error.upstreamStatus !== 400) return false;
  const text = `${error.upstreamMessage || ''} ${error.detail || ''} ${error.message || ''}`;
  // 必须把“不支持/unsupported”与“图片/参考图/多模态”绑定在同一个短句里；
  // 否则 "unsupported parameter: seed" 之类的普通参数错误也会被误判成图生图不支持。
  const en = /(image|reference|inputs?|modality|multimodal|vision)[^.;\n]{0,48}?(not\s+supported|unsupported|not\s+support(?:ed)?|does\s+not\s+support|not\s+allowed|not\s+accepted)|(not\s+supported|unsupported|does\s+not\s+support)[^.;\n]{0,32}?(image|reference|inputs?|modality|multimodal|vision)/i;
  const zh = /((图片|图像|参考图|多模态)[^。；\n]{0,24}?(不支持|无法接受|不接受)|(不支持|无法接受)[^。；\n]{0,16}?(图片|图像|参考图|多模态))/;
  return en.test(text) || zh.test(text);
}

export function formatBytes(n) {
  if (!Number.isFinite(n)) return '';
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${n} B`;
}

export function mediaTypeFromExtension(ext) {
  const e = String(ext || '').toLowerCase();
  if (e === 'jpg' || e === 'jpeg') return 'image/jpeg';
  if (e === 'png') return 'image/png';
  if (e === 'webp') return 'image/webp';
  if (e === 'gif') return 'image/gif';
  return 'application/octet-stream';
}
