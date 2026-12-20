/**
 * 生图模型的“实力速览”和公开刊例约价。
 *
 * 这里不调用任何第三方接口，也不把价格当作结算依据：
 *   - 排名是本插件按“代际 / 产品定位 / 编辑与文字渲染 / 参考图能力”给出的内置参考；
 *   - 价格是火山方舟公开刊例中，2K（约 2496×1664）单张输出、单次 1 张的人民币约价；
 *   - 参考图、多张输出、4K、图层拆分、失败重试等都会让实际账单不同，以方舟控制台账单为准。
 *
 * 公开来源（2026-12 查询）：
 *   https://docs.volcengine.com/docs/ark/model-pricing?lang=zh
 *   https://docs.volcengine.com/docs/large-model-of-image-generation/package-billing-instructions?lang=zh
 *   https://ark.volcengine.com/region:cn-beijing/model/detail?Id=doubao-seedream-5-0-flash
 */

export const MODEL_PRICE_BASIS = '2K（约 2496×1664）单张输出、单次 1 张';

export const MODEL_PRICE_NOTE = '价格为火山方舟公开刊例的 2K 单图约价，参考图 / 多图 / 4K / 重试另计，实际以方舟账单为准。';
export const MODEL_RANK_NOTE = '实力排名为插件按代际、定位、编辑与文字能力的综合参考，不是官方榜单。';

const CURATED = [
  {
    key: 'seedream-5.5',
    match: /seedream[-_ ]?5[._-]?5/i,
    rank: 1,
    grade: 'S',
    displayName: 'Seedream 5.5',
    shortName: 'Seedream 5.5',
    strength: '旗舰全能',
    highlights: '精准编辑 · 多轮稳定 · 复杂文字',
    priceCny: 0.23,
    priceLabel: '≈¥0.23/张',
    priceDetail: '2K 单图约价 · 参考图另计约 ¥0.05/张',
    tone: 'gold',
    officialUrl: 'https://docs.volcengine.com/docs/ark/model-pricing?lang=zh',
  },
  {
    key: 'seedream-5.0-pro',
    match: /seedream[-_ ]?5[._-]?0[-_ ]?pro/i,
    rank: 2,
    grade: 'A+',
    displayName: 'Seedream 5.0 Pro',
    shortName: 'Seedream 5.0 Pro',
    strength: '专业编辑',
    highlights: '图层拆分 · 精准改图 · 多参考',
    priceCny: 0.60,
    priceLabel: '≈¥0.60/张',
    priceDetail: '2K 单图约价 · 首张参考图免费，第 2 张起 ¥0.02/张',
    tone: 'violet',
    officialUrl: 'https://docs.volcengine.com/docs/large-model-of-image-generation/package-billing-instructions?lang=zh',
  },
  {
    key: 'seedream-5.0-flash',
    match: /seedream[-_ ]?5[._-]?0[-_ ]?flash/i,
    rank: 3,
    grade: 'A',
    displayName: 'Seedream 5.0 Flash',
    shortName: 'Seedream 5.0 Flash',
    strength: '快速高性价比',
    highlights: '出图快 · 批量草稿 · 日常插画',
    priceCny: 0.12,
    priceLabel: '≈¥0.12/张',
    priceDetail: '2K 单图约价 · 参考图免费',
    tone: 'teal',
    officialUrl: 'https://ark.volcengine.com/region:cn-beijing/model/detail?Id=doubao-seedream-5-0-flash',
  },
  {
    key: 'seedream-4.0',
    match: /seedream[-_ ]?4/i,
    rank: 4,
    grade: 'B+',
    displayName: 'Seedream 4.0',
    shortName: 'Seedream 4.0',
    strength: '上代稳定',
    highlights: '通用插画 · 成本可控 · 多参考',
    priceCny: 0.20,
    priceLabel: '≈¥0.20/张',
    priceDetail: '2K 单图约价 · 参考图免费',
    tone: 'slate',
    officialUrl: 'https://docs.volcengine.com/docs/ark/model-pricing?lang=zh',
  },
];

/** 供测试和文档引用的只读摘要（不暴露正则对象）。 */
export const CURATED_IMAGE_MODELS = Object.freeze(
  CURATED.map((item) => Object.freeze({
    key: item.key,
    rank: item.rank,
    grade: item.grade,
    displayName: item.displayName,
    strength: item.strength,
    highlights: item.highlights,
    priceCny: item.priceCny,
    priceLabel: item.priceLabel,
    priceDetail: item.priceDetail,
    tone: item.tone,
    officialUrl: item.officialUrl,
  })),
);

export function isImageModelId(id) {
  const s = String(id || '');
  if (!s) return false;
  return /^ep[-_]/i.test(s)
    || /(seedream|seededit|flux|kolors|imagen|image[-_ ]?(gen|generation|edit|to[-_ ]?image|2image))/i.test(s);
}

/**
 * 把模型目录条目转成一个客户端可直接画的小对象。
 * 非生图模型只返回 `{ isImage: false }`，客户端据此把它们从下拉里排除。
 */
export function insightForModel(model) {
  const id = String(model?.id || '');
  const caps = model?.capabilities || {};
  const isImage = !!(caps.textToImage || caps.imageToImage)
    || isImageModelId(id)
    || model?.local === true;
  if (!isImage) return { isImage: false };

  const curated = CURATED.find((item) => item.match.test(id));
  if (curated) {
    return {
      isImage: true,
      key: curated.key,
      rank: curated.rank,
      grade: curated.grade,
      displayName: curated.displayName,
      shortName: curated.shortName,
      strength: curated.strength,
      highlights: curated.highlights,
      priceCny: curated.priceCny,
      priceLabel: curated.priceLabel,
      priceDetail: curated.priceDetail,
      tone: curated.tone,
      custom: false,
      officialUrl: curated.officialUrl,
    };
  }

  const label = prettyImageModelName(id);
  return {
    isImage: true,
    key: 'custom',
    rank: null,
    grade: '新',
    displayName: label,
    shortName: label,
    strength: '未评级',
    highlights: '自定义接入点 / 未收录模型 · 按实际能力调用',
    priceCny: null,
    priceLabel: '以账单为准',
    priceDetail: '未收录该模型的公开约价',
    tone: 'slate',
    custom: true,
    officialUrl: 'https://docs.volcengine.com/docs/ark/model-pricing?lang=zh',
  };
}

/** 把模型 ID 收拾成适合按钮/卡片显示的短名字。不会把未知 ep 接入点伪装成已知模型。 */
export function prettyImageModelName(id) {
  const raw = String(id || '').trim();
  if (!raw) return '未命名模型';
  if (/^ep[-_]/i.test(raw)) {
    const prefix = raw.match(/^ep[-_]\d{4,8}/i);
    if (prefix && raw.length > prefix[0].length) return '接入点 ' + prefix[0] + '…';
    return raw.length > 18 ? '接入点 ' + raw.slice(0, 16) + '…' : '接入点 ' + raw;
  }
  if (/seedream/i.test(raw)) {
    const curated = CURATED.find((item) => item.match.test(raw));
    if (curated) return curated.displayName;
  }
  const short = raw
    .replace(/^doubao[-_ ]?/i, '')
    .replace(/[-_]+(20\d{6}|\d{8})$/i, '')
    .replace(/[-_]+/g, ' ')
    .trim();
  const name = short || raw;
  return name.length > 32 ? name.slice(0, 30) + '…' : name;
}

/** 给测试 / README 用的一句话。 */
export function modelInsightNote() {
  return `${MODEL_RANK_NOTE}${MODEL_PRICE_NOTE}`;
}
