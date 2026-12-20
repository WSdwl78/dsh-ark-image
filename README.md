# dsh-ark-image · 火山方舟生图

DeepSeek Harness（DSH）插件：在对话输入框底栏加入「照片生成」开关、生图模型下拉、参考图小窗和「重新生成」菜单。调用火山方舟（Volcengine Ark）Seedream `/images/generations` 做**文生图**与**图生图**，生成结果以图片卡片直接显示在当前对话中。

在 DSH 0.3.0-rc.1 桌面版上验证；无第三方 npm 依赖。支持在 DSH「自定义插件索引」中一键安装（见下方「安装」）。

## 功能

- **文生图**：开启「照片生成」后，在主输入框按 Enter 或点发送按钮即走生图流程（不会被当普通聊天发送）。
- **图生图**：点底栏 `+` 打开参考图小窗，可点选、拖入文件、粘贴图片；小窗实时显示主输入框的草稿。参考图会转成 `data:image/...;base64,...` 随请求提交。
- **模型选择**：底栏模型下拉只列**生图模型**，内置实力排名与 2K 单图约价（非官方参考）；支持在线刷新（`GET /models`）与本地模型/推理接入点 ID；文生图、图生图、视觉描述模型可分别绑定，也可选「自动」。
- **图生图降级**：绑定到不支持参考图输入的模型时，不直接放弃：先尝试视觉模型把参考图转述成文字再用文生图模型生成；没有视觉模型时可用小窗里的「参考图描述」；`fallbackMode=off` 可关闭。
- **结果输出**：图片以 DeepSeek 输出样式的图片卡片显示，点图打开 DSH 原生预览，右键可保存。
- **重新生成**：底栏「重新生成 ▾」针对本会话最近一次成功结果，支持原样重生成、换模型重生成、去掉参考图改用文生图、把提示词和参考图载回输入框修改。旧图与原记录不变。
- **独立样式与弹层**：底栏、设置、参考图小窗、菜单、toast 全部使用独立 Shadow DOM；浮层 `z-index` 位于壁纸层与普通 UI 之上，无弹窗时不拦截任何点击。
- **错误处理**：API 报错、超时、无权限、模型未开通、内容审核拦截、参考图过大、返回异常等都有明确分类和可操作提示，不中断整个对话。

## 文件结构

```text
dsh-ark-image/
├─ package.json          # DSH 插件清单 / exports / engines.dsh
├─ icon.svg              # 插件图标（Plugin Manager 用）
├─ locale/{en,zh}.json   # 插件显示标题与描述
├─ cordis.patch.yml      # DSH bundle patch
├─ config.example.json   # 配置文件模板（复制到 data/config.json 后填写）
├─ .env.example          # 环境变量模板（可选）
├─ .gitignore
├─ LICENSE
├─ README.md
├─ market/
│  ├─ index.json         # DSH 自定义插件索引（「发现」页一键安装用）
│  └─ icon.svg           # 索引卡片图标
└─ lib/
   ├─ index.js           # host 插件：HTTP 路由、方舟调用、落盘、写入会话
   ├─ ark.js             # 纯函数：配置、能力推断、模型选择、请求/错误映射
   ├─ client.js          # 浏览器端：底栏、模型菜单、参考图小窗、设置、toast、重新生成
   └─ model-insights.js  # 4 个 Seedream 模型的实力排名与约价参考
```

## 安装

### 方式 A：DSH 插件市场（自定义插件索引，一键安装）

DSH 0.3.0-rc.1 的插件市场通过**自定义插件索引**实现，DSH 本身不内置任何索引源。把本仓库的索引 URL 添加一次后，「发现」页就会列出本插件；之后点「安装」即可。

1. 在 DSH 打开 **插件 → 实验性插件 → 自定义插件索引**（若尚未开启）。
2. 打开 **插件 → 发现 → 添加索引源**，填入：

   ```text
   https://raw.githubusercontent.com/WSdwl78/dsh-ark-image/main/market/index.json
   ```

   如果 `raw.githubusercontent.com` 访问不了，可改用同一份索引的镜像（国内网络更常用）：

   ```text
   https://testingcf.jsdelivr.net/gh/WSdwl78/dsh-ark-image@main/market/index.json
   ```

   备用镜像：

   ```text
   https://gh-proxy.com/https://raw.githubusercontent.com/WSdwl78/dsh-ark-image/main/market/index.json
   ```

   不同网络的可用性不一样；如果某个镜像打不开，换另一个即可（`cdn.jsdelivr.net` 在部分网络下也可能被重置）。

3. 在发现页找到「火山方舟生图」（英文名 **Ark Image**）→ 点 **安装**，确认弹窗中的来源是 `WSdwl78/dsh-ark-image` 的 Git commit；等待安装完成。
4. 安装后刷新 DSH 页面（必要时按 DSH 提示重载/重启）。进入一个已有会话，输入框底栏应出现「照片生成」开关、模型下拉、`+`、设置齿轮和「重新生成」。
5. 按下一节「配置」填入自己的火山方舟 API Key，并确认所用模型已开通。

> 索引条目固定到本仓库的某个 Git commit，而不是随 `main` 分支漂移。DSH 安装时会访问 GitHub 拉取该 commit；如果网络不可达，请用方式 B。DSH 0.3.0-rc.1 没有内置「插件市场」索引源，所以第一次需要手动添加索引 URL——这是 DSH 本身的设计，不是本插件额外要求。

### 方式 B：本地目录安装（备用）

1. 将本仓库克隆或下载并解压到本机一个目录（下称 `<插件目录>`，需为本机绝对路径）。
2. 在 DSH 的插件页用「添加插件」选择该目录；或使用插件管理工具安装这个本地 bundle：

   ```text
   plugin_manager install_bundle { "target": "<插件目录的绝对路径>" }
   ```

   Windows 上把 `<插件目录的绝对路径>` 换成资源管理器里复制的完整路径；如果路径里的反斜杠放进 JSON，需要按 JSON 规则写成 `\\`。

3. 安装后刷新 DSH 页面（必要时按 DSH 提示重载/重启）。
4. 进入一个已有会话，输入框底栏应出现「照片生成」开关、模型下拉、`+`、设置齿轮和「重新生成」。

> 插件版本 `0.1.0`，`engines.dsh` 为 `^0.3.0-rc.1`（只在 DSH 0.3.0-rc.1 上验证过）。每个人的火山方舟 API Key、账号与已开通模型需要自己配置。
>
> 更新本插件代码时：只改 `lib/client.js` 刷新页面即可；改了 host 侧文件（`index.js` / `ark.js` / `model-insights.js`）需要先停用再启用插件，或重启 DSH。

### 维护插件索引

- 索引文件：`market/index.json`（DSH 插件市场索引格式 1）；索引源 URL 指向它，图标用同目录 `icon.svg` 的相对路径。
- 版本条目固定到发布时的 Git commit。更新插件时：修改代码并提交 → 更新 `market/index.json` 的 `version`、`publishTimestamp`、`commit` → 提交并推送。
- 插件包的显示元数据在 `package.json` 的 `icon`、`exports["./icon"]`、`exports["./locale/*.json"]` 和 `locale/en.json`、`locale/zh.json`（`meta.title` / `meta.description`）；详情页未另设 `meta.detail`，使用仓库 README。

## 配置

### 方式一：设置面板（推荐）

点输入框底栏的齿轮打开「火山方舟生图设置」：

| 设置 | 默认值 | 说明 |
| --- | --- | --- |
| 火山方舟 API Key | 空 | 仅保存在本机插件数据目录的 `data/config.json`；配置接口不会回传明文，只显示是否已保存和尾 4 位 |
| Base URL | `https://ark.cn-beijing.volces.com/api/v3` | 支持自建/代理网关；只接受 `http(s)`，不能包含账号密码、查询串或 `#` |
| 文生图默认模型 | `auto` | 可填模型 ID 或推理接入点 ID（如 `ep-…`），留空/`auto` 为自动识别 |
| 图生图默认模型 | `auto` | 同上；建议绑定明确支持参考图输入的模型 |
| 视觉描述模型 | `auto` | 图生图降级时用 `/chat/completions` 转述参考图；可以填 `off` 或具体模型 |
| 本机模型列表 | `doubao-seedream-5-5-261028` | 每行一个，也支持逗号/空格分隔；与在线模型列表合并去重；下拉只展示生图模型 |
| 图片尺寸 | `2K` | `1K` / `1.5K` / `2K` / `4K`，或 `宽x高`（如 `2048x2048`） |
| 输出格式 | `jpeg` | `jpeg` / `png`（Seedream 4.0 不接受此字段，见限制） |
| 单次超时（秒） | `180` | 10–600 秒，含自动重试的总预算 |
| 图生图自动降级 | `auto` | `auto` 开启视觉转述/手写描述降级；`off` 直接报错 |
| 在图片上添加火山方舟水印 | 关 | 传给上游 `watermark` 字段 |

保存后立即生效。设置页的「刷新模型列表」调用 `GET {BaseURL}/models`，成功后写入 `data/models-cache.json`；没有刷新过也可以只用「本机模型列表」和默认模型。

### 方式二：配置文件 / 环境变量

1. 创建 `<插件目录>/data/`，把 `config.example.json` 复制为 `data/config.json`。
2. 把 `apiKey` 的占位符替换成自己的方舟 API Key（或留空并设置环境变量 `ARK_API_KEY`）。
3. 其他字段按需修改。字段含义见上表。

`data/` 已在 `.gitignore` 中，**不要提交**。默认数据文件（都位于 `data/`）：

| 文件 | 内容 |
| --- | --- |
| `config.json` | 配置（**含 API Key 明文**，仅本机） |
| `models-cache.json` | 最近一次在线模型列表缓存 |
| `results.json` | 生成记录（提示词、模型、参考图索引等） |
| `images/` | 生成的图片与参考图副本 |

环境变量（可选）：

- `ARK_API_KEY`：当设置/`config.json` 没有保存 API Key 时使用；保存里的 Key 优先。
- `DSH_ARK_IMAGE_DATA_DIR`：把插件数据目录覆盖到别的位置（默认为 `<插件目录>/data`）。

`.env.example` 列出了上述变量。**插件不会自动读取 `.env` 文件**：请用 shell/启动包装器把变量传给启动 DSH 的进程，或直接使用设置面板 / `data/config.json`。

## 使用

### 文生图

1. 打开底栏「照片生成」开关。
2. 在输入框输入提示词；按 Enter 或点发送（Shift+Enter 仍是换行）。
3. 结果以「用户提示词气泡 + DeepSeek 输出图片卡片」显示在对话中；下方 footer 写明「文生图 · 模型 ID」。

### 图生图

1. 点底栏 `+` 打开「参考图」小窗；点击虚线区域或拖入 PNG/JPEG/WebP/GIF，或粘贴图片。
2. 单张 ≤ 10 MB、最多 4 张；可逐张移除或清空。
3. 主输入框继续输入修改要求（小窗会逐字同步草稿）；点小窗「生成图片」，或关闭小窗后直接按主输入框发送。
4. 结果 footer 会标注「图生图 · 模型 ID · N 张参考图」。

参考图会先经过浏览器端校验，再由 host 端 `parseReference` 复核；任何一步失败都会在 toast 和小窗内提示，不会发起上游请求。

### 输出、预览与保存

- 生成完成后，提示词与结果写入当前会话；图片连同参考图副本保存在 `data/images/`。
- 点图片打开 DSH 原生图片预览（灯箱）；右键图片使用 DSH 原生菜单「下载 / 另存为…」保存。
- 关闭或失效插件后，已写入会话的图片与记录仍由 DSH 原生消息展示，不会丢失。

### 重新生成

底栏「重新生成 ▾」针对**本会话最近一次成功的结果**（从 `data/results.json` 读取），不需要打开照片生成开关：

| 选项 | 行为 |
| --- | --- |
| 原样重新生成 | 沿用上次提示词、参考图和模型（优先沿用上次的 `requestedModel`；没有记录则自动匹配），生成一张新图 |
| 换个模型重新生成 | 打开模型子菜单（自动 + 4 个 Seedream），选中后立即用该模型生成 |
| 去掉参考图，改用文生图 | 仅当上次结果带参考图时出现；保留提示词，不带参考图重新生成 |
| 载入提示词和参考图修改 | 把上次提示词填回输入框、把历史参考图取回参考图小窗；**不自动发送**，改完再按发送或「生成图片」 |

- 旧图、旧记录不会被替换或修改；新结果另存为一条新记录。
- 菜单支持键盘（↑/↓/Home/End/Enter，Esc 关闭/返回）和点击外部关闭；打开菜单或子菜单时不会遮住发送按钮。
- 失败（如模型未开通、内容审核、限流）不会写入历史；错误提示可手点「原样重试」（仅对可重试错误显示）。
- 若历史参考图文件已被清理，会提示改用「去掉参考图」或载入后手动重选。

## 模型选择逻辑

代码位于 `lib/ark.js` 的 `deriveCapabilities` / `buildCatalog` / `resolveModels` 和 `lib/model-insights.js`。

1. **模型来源**：在线缓存（`/models`）∪ 本机模型列表 ∪ 三个模型绑定字段里显式填写的模型；`buildCatalog` 去重并合并来源。
2. **能力识别**：优先读模型条目的显式 `capabilities`；否则读 `domain` / `task_type` / `modalities` 等字段，再按模型族名兜底（Seedream/SeedEdit/FLUX 等视作图像模型；视频/音频/向量模型排除）。视觉模型需能读图且不是纯生图模型。
3. **显式绑定优先**：设置里文生图/图生图/视觉模型非空时直接使用，即便它不在目录里（方便填 `ep-…` 推理接入点 ID）。
4. **自动选择**：默认 Seedream 5.5 分数最高，其后为 5.0 Pro / 5.0 Flash / 4.0；`refs.length > 0` 时用 `resolved.image`，否则用 `resolved.text`。
5. **本次请求临时覆盖**：底栏模型下拉的选择只作为本次 `POST /generate` 的 `textModel` / `imageModel`，不写回全局设置，也不影响其他会话。
6. **下拉过滤**：只展示生图模型，按内置 `insight.rank` 排序；未收录或无法识别的 `ep-…` 模型排在后面，显示「未评级 · 以账单为准」。

### 内置模型参考表（非官方）

排名是插件作者按模型代际、定位、编辑能力等做的综合参考，**不是官方评测**；价格为 2K 尺寸、成功输出单张的人民币约价，不含税费与套餐折扣，**实际以方舟账单为准**。参考：[官方模型价格](https://docs.volcengine.com/docs/ark/model-pricing?lang=zh)、[Seedream 5.0 套餐计费说明](https://docs.volcengine.com/docs/large-model-of-image-generation/package-billing-instructions?lang=zh)、[Seedream 5.0 Flash 模型详情](https://ark.volcengine.com/region:cn-beijing/model/detail?Id=doubao-seedream-5-0-flash)。

| 排名 | 模型（模型 ID） | 定位 | 2K 单图约价 |
| --- | --- | --- | --- |
| #1 | Seedream 5.5（`doubao-seedream-5-5-261028`） | 旗舰全能：精准编辑、多轮稳定、复杂文字 | ≈ ¥0.23/张 |
| #2 | Seedream 5.0 Pro（`doubao-seedream-5-0-pro-260628`） | 专业编辑：图层拆分、精准改图、多参考 | ≈ ¥0.60/张 |
| #3 | Seedream 5.0 Flash（`doubao-seedream-5-0-flash-260915`） | 快速高性价比：批量草稿、日常插画 | ≈ ¥0.12/张 |
| #4 | Seedream 4.0（`doubao-seedream-4-0-20260415`） | 上代稳定：通用插画、成本可控 | ≈ ¥0.20/张 |

参考图计费因模型而异（5.5 约 ¥0.05/张；5.0 Pro 首张免费、第 2 张起约 ¥0.02/张；Flash/4.0 免费），以官方账单为准。榜单只匹配已知模型族；其他生图模型仍会出现在下拉里，按「未评级」排列。

> 模型 ID 是带日期快照的后缀（如 `-261028`）；不带日期的别名可能返回 `InvalidEndpointOrModel.NotFound`。**模型出现在目录里不代表当前账号已开通**：未开通时 Ark 返回 404 `ModelNotOpen`。请到[火山方舟控制台](https://console.volcengine.com/ark)的「开通管理」为账号开通对应模型。刚开通后调用接口可能短暂仍报 `ModelNotOpen`（传播延迟，实测从 1–2 分钟到约 10 分钟不等），稍等后重试即可，不必重复开通。
>
> **Seedream 4.0 不接受 `output_format`**：带该字段会返回 400 `InvalidParameter`，因此插件只给 Seedream 5.x 发送 `output_format`；4.0 固定返回模型默认格式（实测 JPEG，2048×2048）。设置里的「输出格式」对 4.0 不生效，尺寸仍由 `size` 控制。

## 图生图接口适配

调用 `POST {baseUrl}/images/generations`，单张参考图用字符串，多张用 data URL 数组：

```json
{
  "model": "doubao-seedream-5-5-261028",
  "prompt": "用户提示词",
  "image": "data:image/jpeg;base64,...",
  "response_format": "url",
  "output_format": "jpeg",
  "size": "2K",
  "watermark": false
}
```

- 参考图由客户端读取为 data URL；host 端 `parseReference` 再校验格式和大小（PNG/JPEG/WebP/GIF，单张 ≤ 10 MB，最多 4 张）。
- 响应优先取 `data[].url` 下载（只有与 Base URL 同源时才附 `Authorization`，第三方签名 URL 不带 Key），也兼容 `data[].b64_json`；下载字节用 magic number 嗅探实际类型，限制 ≤ 64 MB。
- 单个请求只取第一张可用结果。结果保存到 `data/images/<id>.<ext>`（参考图存为 `<id>-ref-N.<ext>`），随后写入当前会话。
- `text-fallback` 结果 footer 会标注「图生图→文生图（参考图由视觉模型转述 / 参考图由文字描述替代）」。

### 不支持参考图时的降级

仅当上游返回 400/422 且错误文本符合「不支持图片/参考图输入、仅支持文本」等条件（排除 401/403/429/超时），并且设置 `fallbackMode=auto` 时触发：

1. **视觉转述**：用 `visionModel`（或自动解析出的视觉模型）调用 `/chat/completions`，把参考图转述为画面描述，再用 `textModel` 生成；
2. **手写描述兜底**：视觉转述不可用时，使用参考图小窗里的「参考图描述（兼容降级时使用）」；
3. 两者都没有则返回明确错误；`fallbackMode=off` 时直接报错。

默认的 Seedream 5.5 直接接受 `image` 字段，通常不会走到降级。

## UI、样式隔离与 wallpaper 兼容

- 底栏组件挂载在 DSH 的 `conversation.composer.dock` 插槽，使用 React `createPortal` + 独立 Shadow Root；样式全部在 Shadow DOM 内，类名均以 `.ark-` 为前缀，不注入全局 CSS。
- 参考图小窗、设置面板、模型/重新生成菜单、toast 在 body 级独立 Shadow DOM 中渲染；无弹窗时宿主 `pointer-events: none`、无命中面积。弹窗打开时才由遮罩临时接收点击，Esc/关闭/点遮罩后释放。
- 层级（由低到高）：wallpaper `.we-layer`（负 z-index）→ DSH 主界面 → 插件底栏/浮层根（`2147482000`）→ 参考图/设置遮罩（`2147482020`）→ 自带灯箱（`2147482040`）→ toast（`2147482100`）。壁纸不会遮住插件浮层，插件也不会用常驻全屏层挡住壁纸。
- 与 wallpaper 插件同装时：壁纸仍可见且可交互；打开参考图小窗后壁纸在实底遮罩后仍正常显示；关闭小窗后主界面和壁纸事件恢复。
- **拖入参考图**：`.ark-refwin` 根会认领文件拖拽（`dragenter`/`dragover`/`drop` 的 `preventDefault` + `stopPropagation`），避免 DSH 在 `document` 上维护的拖放遮罩被 Shadow DOM 里的 `drop` 卡住；没有 `Files` 的文本拖拽不拦截。关闭小窗后，向主输入框拖文件仍走 DSH 原生附件流程。

## 生命周期与清理

- host 的路由通过 `ctx.webServer.register` 注册并在 `ctx.effect` 中注销；停用/卸载时会中止在途请求，但保留 `data/` 中的图片与记录。
- client 在 `ctx.effect` 中注册槽位和输出节点定义，清理函数会注销它们、取消定时器、移除 dock 与 body 级 Shadow host、卸载 React 根。
- 生成结果以 DSH 标准 `user/message` + 附件写入；插件定义只负责把带 `source.producer === 'dsh-ark-image'` 标记的结果映射为 assistant 图片卡片。插件失效时这些消息退回 DSH 原生图片消息，仍能查看与预览。
- 在 DSH 0.3.0-rc.1 上，`plugin_manager set_plugin(enabled:false)` 可能需要重启 DSH 才卸载已加载的 client bundle；插件自身 disposer 已覆盖 DOM/监听/浮层清理。
- 「照片生成」开关按 `sessionId` 存在 `localStorage` 的 `dsh-ark-image:enabled-by-session:v1` 键里（关闭会话项时删除），刷新/重启后保留；其他会话读取各自状态。

## 错误处理

统一错误对象：`{ code, title, message, hint, detail, requestId, status, retryable }`。前端通过 toast + 行内提示展示；toast 停留 24 秒；上游错误原文折叠在「查看上游错误详情」中，`Request id` 单独显示。

| 场景 | 提示与处理 |
| --- | --- |
| 未配置 API Key | 「尚未配置火山方舟 API Key」，不发请求 |
| 401 / 403 | API Key 无效或没有权限；检查 Key、模型是否开通 |
| 429 | 限流/额度不足；尊重 `Retry-After`，自动重试一次 |
| 输出图内容审核（`OutputImageSensitiveContentDetected.PolicyViolation` 等） | 明确说明被拦的是输出图片、可能误判、本次未生成且未写入对话；给出「原样重试」手动按钮与 Request id；不自动重试、不绕过审核 |
| 输入图/提示词内容审核 | 分别提示换图或改写提示词 |
| 404 `ModelNotOpen` | 「这个模型未开通」；到方舟控制台开通；刚开通可能短暂传播延迟 |
| 其他 404 / 400 | 检查模型 ID、接入点、Base URL 或生图参数；400 支持降级场景除外 |
| 参考图过大/过多 | 本地先拦截（单张 > 10 MB / 超过 4 张），host 端再校验 |
| 5xx / 网络错误 | 自动重试一次；仍失败给出原因 |
| 超时 | 默认 180 秒；取消在途请求并保留当前提示词/参考图，可调大超时 |
| 返回异常/非图片/生成图 > 64 MB | 明确提示，不写入对话 |
| 写入会话失败 | 图片仍保存在 `data/images/` 与 `results.json`，UI 提示；不丢图 |
| 生成中重复发送 | 阻止第二次请求并提示正在生成 |

限制常量（`lib/ark.js` 的 `LIMITS`）：最多 4 张参考图、单张 10 MB、提示词 8000 字、参考图描述 2000 字、请求体 64 MB、生成图 64 MB；超时 10–600 秒。上游 429/5xx/网络错误自动重试 1 次（共享总超时预算）。

## 已知限制与取舍

1. **空白新会话页**：底栏挂在会话级 `conversation.composer.dock`；没有任何 `sessionId` 的空白 Hero 页不会显示底栏。进入已有会话或先发一条普通消息后即可使用。
2. **上游内容审核**：是否拦截由火山方舟决定，插件不会自动规避或绕过；如被误判可手动「原样重试」、换生图模型或降低对具体 IP/角色/画风的还原度。
3. **重新生成只针对本会话最近一次成功结果**：不会为每张历史图片单独加按钮；失败请求不入 `results.json`，不会成为“上次结果”。
4. **「原样」沿用历史模型**：若上次用的模型已下线/换名，可改用「换个模型」或自动匹配。历史参考图依赖 `data/images/` 中对应文件仍在；丢失时可改用「去掉参考图」或载入后重选。
5. **模型列表不代表已开通**：目录来自方舟 `/models`，当前账号未开通的模型仍可能出现，调用后返回 404 `ModelNotOpen`；不会生成图片或写入对话。
6. **内置排名/价格为静态参考**：可能随官方调价/新模型过时；以方舟控制台与账单为准。可在 `lib/model-insights.js` 更新。
7. **输出消息类型**：为兼容 DSH 并保证插件卸载后仍能查看，提示词与结果都写成标准 `user/message`；结果带 `source.producer` 标记由客户端映射为 assistant 图片卡片。DSH 可能把这两条计入模型上下文；插件失效时回退为普通图片消息。
8. **只取第一张结果**：如果上游一次返回多张，只写入第一张可用图片。
9. **输出格式**：Seedream 4.0 忽略 `output_format`，固定返回默认 JPEG；参考图与输出可能被上游缩放，具体尺寸以返回为准。
10. **数据在本地明文**：`data/config.json` 中的 API Key 是本机明文 JSON（与许多本地插件一致），接口永不回传明文；请勿提交/分享 `data/`。`localStorage` 的按会话开关在隐私模式或被禁用时只在当前页面内存有效。
11. **图生图降级链路**：默认 Seedream 5.5 直接支持参考图，降级是为绑定到不支持图片输入的模型准备的；该链路主要由单元测试与代码路径覆盖，真实上游的视觉转述质量取决于你配置的视觉模型。
12. **插件卸载**：DSH 0.3.0-rc.1 的 `set_plugin(enabled:false)` 可能要重启应用才真正卸载 client bundle；插件的清理逻辑本身会移除自己创建的 DOM、监听与浮层。
13. **DSH 版本兼容**：本插件依赖 DSH 0.3.0-rc.1 的 `conversation.composer.dock`、`conversation.chat.node` 等接口；其他 DSH 版本可能需要适配。
14. **插件市场入口**：DSH 0.3.0-rc.1 不带内置索引源。需要先在「发现」页添加本仓库 `market/index.json` 的索引 URL（见「安装」），之后才能一键安装；索引和 Git 安装都依赖能访问 GitHub（索引可用上面的 jsDelivr / gh-proxy 镜像；安装本身仍要能访问 GitHub）。

## 安全与隐私

- 本仓库不包含真实 API Key、账号数据、Cookie、私钥、日志、缓存、本地绝对路径、代理地址或个人配置。
- 真实配置只保存在本机 `<插件目录>/data/config.json`（或环境变量 `ARK_API_KEY`）；`data/`、`.env`、`config.json`、日志和密钥文件均在 `.gitignore` 中。
- 插件只向你在设置/配置中指定的 `baseUrl` 发送生成请求；不会读取或上传浏览器 Cookie、其他本地文件。参考图只有在你主动添加并发送生成时才作为请求内容发送到该 Base URL。
- 公开仓库不随附本地测试、验收截图、录屏或运行记录；这些属于开发机本地产物，不在发布包内。
