/*!
 * dsh-ark-image — client bundle
 * 火山方舟生图：输入区开关 / 模型选择 / 参考图小窗 / 设置页 / Toast
 *
 * 这是一个手写的 DSH 经典客户端插件（由 window.__ModuleLoader__ 加载），
 * 不经过打包器，也不使用 JSX；React / ReactDOM 从 DSH 客户端运行时 require。
 */
(function () {
  'use strict';

  window.__ModuleLoader__.load({
    id: 'dsh-ark-image',
    factory: function (require) {
      var module = { exports: {} };
      var exports = module.exports;

      var React = require('react');
      var ReactDOM = require('react-dom');
      var ReactDOMClient = require('react-dom/client');
      var h = React.createElement;
      var Fragment = React.Fragment;
      var useState = React.useState;
      var useEffect = React.useEffect;
      var useLayoutEffect = React.useLayoutEffect || React.useEffect;
      var useRef = React.useRef;
      var useCallback = React.useCallback;
      var useMemo = React.useMemo;

      var PLUGIN_ID = 'dsh-ark-image';
      var OUTPUT_PRODUCER = 'dsh-ark-image';
      var API_BASE = '/dsh-ark-image/api';
      var MAX_REFS = 10;
      var MAX_REF_BYTES = 30 * 1024 * 1024;
      var ACCEPTED_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
      var ACCEPT_ATTR = 'image/png,image/jpeg,image/webp,image/gif';
      var SEND_ICON_PREFIX = 'M8.3125 0.980183';
      var DEFAULT_TIMEOUT_MS = 180000;

      /* ======================================================================
       * 基础工具
       * ==================================================================== */

      function makeError(title, message, extra) {
        var e = new Error(message || title || '操作失败');
        e.ark = Object.assign({ title: title || '操作失败', message: message || title || '' }, extra || {});
        return e;
      }

      function errorInfo(err) {
        if (err && err.ark) return err.ark;
        if (err && err.error && typeof err.error === 'object') return err.error;
        if (err && err.error) return { title: '操作失败', message: String(err.error) };
        return { title: '操作失败', message: (err && err.message) || '发生未知错误，请稍后重试。' };
      }

      function messageOf(err) {
        var info = errorInfo(err);
        return info.message || info.title || '操作失败';
      }

      function fmtBytes(n) {
        if (typeof n !== 'number' || !isFinite(n)) return '';
        if (n < 1024) return n + ' B';
        if (n < 1024 * 1024) return (n / 1024).toFixed(n < 10240 ? 1 : 0) + ' KB';
        return (n / 1024 / 1024).toFixed(1) + ' MB';
      }

      function fmtDuration(ms) {
        if (typeof ms !== 'number' || !isFinite(ms)) return '';
        if (ms < 1000) return Math.max(0, Math.round(ms)) + ' ms';
        var s = ms / 1000;
        if (s < 60) return s.toFixed(s < 10 ? 1 : 0) + ' 秒';
        return Math.floor(s / 60) + ' 分 ' + Math.round(s % 60) + ' 秒';
      }

      function shortText(text, max) {
        var s = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
        if (s.length <= max) return s;
        return s.slice(0, Math.max(1, max - 1)) + '…';
      }

      function trimTrailing(text) {
        return String(text == null ? '' : text).replace(/\s+$/, '');
      }

      function classNames() {
        var out = [];
        for (var i = 0; i < arguments.length; i++) {
          var x = arguments[i];
          if (x) out.push(x);
        }
        return out.join(' ');
      }

      function modelTags(m) {
        var c = (m && m.capabilities) || {};
        var tags = [];
        if (c.textToImage) tags.push('文');
        if (c.imageToImage) tags.push('图');
        if (c.vision) tags.push('视');
        return tags;
      }

      function modelOptionText(m) {
        var tags = modelTags(m);
        var source = m.source === 'both' ? '本地+在线' : m.source === 'remote' ? '在线' : '本地';
        return source + ' · ' + m.id + (tags.length ? ' [' + tags.join('/') + ']' : ' [未识别能力]');
      }

      function pickCatalogModel(catalog, id) {
        if (!catalog) return null;
        for (var i = 0; i < catalog.length; i++) {
          if (catalog[i] && catalog[i].id === id) return catalog[i];
        }
        return null;
      }

      function imageInsightOfModel(m) {
        return m && m.insight && m.insight.isImage ? m.insight : null;
      }

      function imageCatalogOf(catalog) {
        var out = [];
        var seen = {};
        for (var i = 0; i < (catalog || []).length; i++) {
          var m = catalog[i];
          if (!m || !m.id || seen[m.id] || !imageInsightOfModel(m)) continue;
          seen[m.id] = true;
          out.push(m);
        }
        out.sort(function (a, b) {
          var ai = imageInsightOfModel(a);
          var bi = imageInsightOfModel(b);
          var ar = ai && ai.rank != null ? ai.rank : 999;
          var br = bi && bi.rank != null ? bi.rank : 999;
          return ar - br;
        });
        return out;
      }

      function modelRankChip(ins) {
        if (!ins) return '';
        return ins.rank ? '#' + ins.rank : '新';
      }

      function resolvedModelTitle(resolved) {
        if (!resolved || !resolved.model) return '';
        var m = pickCatalogModel((state.server && state.server.models) || [], resolved.model);
        var ins = imageInsightOfModel(m);
        if (!ins) return resolved.model;
        var name = (ins.rank ? '#' + ins.rank + ' ' : '') + ins.displayName;
        if (ins.priceCny != null) return name + '（' + ins.priceLabel + '，2K 单图约价）';
        return name + '（未评级，价格以账单为准）';
      }

      function resolvedLabel(resolved) {
        if (!resolved) return '—';
        if (!resolved.model) return resolved.source === 'disabled' ? '已关闭' : '未选择';
        var map = { bound: '已绑定', auto: '自动选择', 'auto-fallback': '自动回退' };
        var prefix = map[resolved.source] || resolved.source || '自动';
        var m = pickCatalogModel((state.server && state.server.models) || [], resolved.model);
        var ins = imageInsightOfModel(m);
        if (!ins) return prefix + ' → ' + resolved.model;
        var name = (ins.rank ? '#' + ins.rank + ' ' : '') + ins.displayName;
        return prefix + ' → ' + name + ' · ' + (ins.custom ? '未评级 · ' + ins.priceLabel : ins.priceLabel);
      }

      /* ======================================================================
       * 模块级 store（Dock / 参考图窗 / 设置页共用同一份状态）
       * ==================================================================== */

      /* ---------------------------------------------------------------------
       * 生图开关按会话独立保存（本机 localStorage），切会话/刷新/重开后互不影响。
       * 写入失败（如隐私模式）时自动退化为当前页面内存态，不影响主流程。
       * ------------------------------------------------------------------- */
      var ENABLED_STORAGE_KEY = 'dsh-ark-image:enabled-by-session:v1';

      function loadEnabledBySession() {
        var out = {};
        try {
          if (typeof window === 'undefined' || !window.localStorage) return out;
          var raw = window.localStorage.getItem(ENABLED_STORAGE_KEY);
          var data = raw ? JSON.parse(raw) : null;
          if (data && typeof data === 'object') {
            Object.keys(data).forEach(function (key) {
              if (key && data[key] === true) out[key] = true;
            });
          }
        } catch (e) { /* 存储不可用则只保留本次页面的内存状态 */ }
        return out;
      }

      function saveEnabledBySession(map) {
        try {
          if (typeof window !== 'undefined' && window.localStorage) {
            window.localStorage.setItem(ENABLED_STORAGE_KEY, JSON.stringify(map || {}));
          }
        } catch (e) { /* 写入失败不影响当前页面的开关 */ }
      }

      // 「每次生成几张」：1 / 2 / 4（本机记住，全局生效）。
      var IMAGE_COUNT_STORAGE_KEY = 'dsh-ark-image:image-count:v1';
      var IMAGE_COUNT_OPTIONS = [1, 2, 4];

      function loadImageCount() {
        try {
          if (typeof window === 'undefined' || !window.localStorage) return 1;
          var n = Number(window.localStorage.getItem(IMAGE_COUNT_STORAGE_KEY));
          return IMAGE_COUNT_OPTIONS.indexOf(n) >= 0 ? n : 1;
        } catch (e) { return 1; }
      }

      function saveImageCount(n) {
        try {
          if (typeof window !== 'undefined' && window.localStorage) window.localStorage.setItem(IMAGE_COUNT_STORAGE_KEY, String(n));
        } catch (e) { /* 写入失败不影响本次页面 */ }
      }

      // 「生图选项收起」：全局记住（不按会话区分）。收起后只留一个「展开照片生成选项」按钮；
      // 该按钮在照片生成开启时变蓝。
      var DOCK_COLLAPSED_STORAGE_KEY = 'dsh-ark-image:dock-collapsed:v1';

      function loadDockCollapsed() {
        try {
          if (typeof window === 'undefined' || !window.localStorage) return false;
          return window.localStorage.getItem(DOCK_COLLAPSED_STORAGE_KEY) === '1';
        } catch (e) { return false; }
      }

      function saveDockCollapsed(v) {
        try {
          if (typeof window !== 'undefined' && window.localStorage) window.localStorage.setItem(DOCK_COLLAPSED_STORAGE_KEY, v ? '1' : '0');
        } catch (e) { /* 写入失败不影响当前页面 */ }
      }

      function setDockCollapsed(v) {
        v = !!v;
        saveDockCollapsed(v);
        if (state.dockCollapsed === v) return;
        setState({ dockCollapsed: v, menuOpen: false, menuGeo: null, regenMenuOpen: false, regenGeo: null });
      }

      var state = {
        enabledBySession: loadEnabledBySession(),
        imageCount: loadImageCount(),
        dockCollapsed: loadDockCollapsed(),
        server: null,
        serverError: null,
        loading: false,
        configRev: 0,
        modelsBusy: false,
        modal: null,
        menuOpen: false,
        menuGeo: null,
        regenMenuOpen: false,
        regenGeo: null,
        recentBySession: {},
        lastRequestBySession: {},
        refs: [],
        note: '',
        refError: '',
        addingRefs: false,
        notice: null,
        busyBySession: {},
        refSession: null
      };
      var listeners = new Set();
      var loadPromise = null;
      var noticeSeq = 0;
      var noticeTimer = null;
      var syncTimer = null;

      function getState() { return state; }

      function setState(patch) {
        var changed = false;
        var keys = Object.keys(patch);
        for (var i = 0; i < keys.length; i++) {
          if (!Object.is(state[keys[i]], patch[keys[i]])) { changed = true; break; }
        }
        if (!changed) return;
        state = Object.assign({}, state, patch);
        listeners.forEach(function (fn) {
          try { fn(); } catch (e) { /* 单个订阅者出错不能影响其他 UI */ }
        });
      }

      function subscribe(fn) {
        listeners.add(fn);
        return function () { listeners.delete(fn); };
      }

      function isSessionEnabled(sessionId) {
        return !!(sessionId && state.enabledBySession && state.enabledBySession[sessionId] === true);
      }

      function setSessionEnabled(sessionId, enabled) {
        if (!sessionId) return;
        var prev = state.enabledBySession || {};
        if (!!prev[sessionId] === !!enabled) return;
        var next = Object.assign({}, prev);
        if (enabled) next[sessionId] = true; else delete next[sessionId];
        saveEnabledBySession(next);
        setState({ enabledBySession: next });
      }

      function setImageCount(n) {
        if (IMAGE_COUNT_OPTIONS.indexOf(n) < 0) return;
        saveImageCount(n);
        if (state.imageCount !== n) setState({ imageCount: n });
      }

      function useArkStore() {
        var pair = useState(0);
        var bump = pair[1];
        useEffect(function () {
          return subscribe(function () { bump(function (n) { return n + 1; }); });
        }, []);
        return state;
      }

      function pushNotice(kind, title, message, extra) {
        var id = (noticeSeq += 1);
        var n = Object.assign({ id: id, kind: kind || 'info', title: title || '', message: message || '' }, extra || {});
        setState({ notice: n });
        if (noticeTimer) clearTimeout(noticeTimer);
        noticeTimer = setTimeout(function () {
          var cur = state.notice;
          if (cur && cur.id === id) setState({ notice: null });
          noticeTimer = null;
        }, n.kind === 'error' ? 24000 : 6500);
      }

      function dismissNotice() {
        if (noticeTimer) { clearTimeout(noticeTimer); noticeTimer = null; }
        setState({ notice: null });
      }

      async function api(path, options) {
        var opts = options || {};
        var headers = { Accept: 'application/json' };
        var init = { method: opts.method || 'GET', credentials: 'same-origin', headers: headers, cache: 'no-store' };
        if (opts.body !== undefined) {
          headers['Content-Type'] = 'application/json';
          init.body = JSON.stringify(opts.body);
        }
        if (opts.signal) init.signal = opts.signal;

        var res;
        try {
          res = await fetch(API_BASE + path, init);
        } catch (cause) {
          if (cause && cause.name === 'AbortError') throw cause;
          throw makeError(
            '无法连接生图插件后台',
            '无法访问 ' + API_BASE + '：' + ((cause && cause.message) || '网络错误') + '确认插件已启用后刷新页面。',
            { code: 'network_error' }
          );
        }

        var text = '';
        try { text = await res.text(); } catch (e) { /* ignore */ }
        var data = null;
        if (text) {
          try { data = JSON.parse(text); } catch (e) { data = null; }
        }

        if (!res.ok || !data || data.ok === false) {
          var fallback;
          if (res.status === 401 || res.status === 403) {
            fallback = {
              code: 'auth', title: '没有权限访问插件后台',
              message: '插件后台拒绝了这次请求（HTTP ' + res.status + '刷新页面并重新登录后再试。'
            };
          } else if (res.status === 404) {
            fallback = {
              code: 'not_found', title: '插件后台接口不存在',
              message: '找不到 ' + path + '确认插件版本与页面一致后刷新。'
            };
          } else {
            fallback = {
              code: 'http_error', title: '插件后台请求失败',
              message: '插件后台返回 HTTP ' + res.status + '，请稍后重试。'
            };
          }
          var info = fallback;
          if (data && data.error && typeof data.error === 'object') {
            info = Object.assign({}, fallback, data.error);
          } else if (data && typeof data.error === 'string') {
            info = Object.assign({}, fallback, { message: data.error });
          }
          info.status = info.status || res.status;
          var err = new Error(info.message || info.title || '请求失败');
          err.error = info;
          throw err;
        }
        return data;
      }

      function adoptServer(data, opts) {
        var patch = { server: data, serverError: null, loading: false };
        if (opts && opts.bumpRev) patch.configRev = state.configRev + 1;
        setState(patch);
        return data;
      }

      function loadConfig(force) {
        if (loadPromise) return loadPromise;
        if (state.server && !force) return Promise.resolve(state);
        setState({ loading: true, serverError: null });
        loadPromise = api('/config').then(function (data) {
          adoptServer(data, { bumpRev: true });
          return data;
        }, function (err) {
          setState({ loading: false, serverError: errorInfo(err) });
          throw err;
        }).then(function (data) {
          loadPromise = null;
          return data;
        }, function (err) {
          loadPromise = null;
          throw err;
        });
        return loadPromise;
      }

      function ensureLoaded() {
        if (state.server || state.loading) return;
        loadConfig(false).catch(function () { /* serverError 已经写入 store */ });
      }

      async function saveConfig(patch) {
        var data = await api('/config', { method: 'POST', body: patch });
        adoptServer(data, { bumpRev: true });
        return data;
      }

      async function refreshModels() {
        if (state.modelsBusy) return { ok: false, error: { title: '正在刷新', message: '模型列表正在刷新，请稍候。' } };
        setState({ modelsBusy: true });
        try {
          var data = await api('/models?refresh=1');
          adoptServer(data, {});
          if (data.warning) return { ok: false, error: data.warning, data: data };
          return { ok: true, data: data };
        } catch (err) {
          return { ok: false, error: errorInfo(err) };
        } finally {
          setState({ modelsBusy: false });
        }
      }

      /* ------------------------------ 参考图读取 ------------------------------ */

      function decodeImage(dataUrl) {
        return new Promise(function (resolve, reject) {
          var img = new Image();
          img.onload = function () { resolve({ width: img.naturalWidth || 0, height: img.naturalHeight || 0 }); };
          img.onerror = function () { reject(new Error('无法解码这张图片（文件可能损坏，或并不是真正的图片）。')); };
          img.src = dataUrl;
        });
      }

      // 网格缩略图：≤320px 的 JPEG。10 张 30MB 原图若直接进 <img>，浏览器会全量解码位图（数百 MB）；
      // 小窗网格只展示缩略图，灯箱放大预览才用原图。失败时回退空串（调用方用原图兜底）。
      function makeThumb(dataUrl, dims) {
        return new Promise(function (resolve) {
          try {
            var w = dims.width || 0, hh = dims.height || 0;
            if (!w || !hh) { resolve(''); return; }
            var scale = Math.min(1, 320 / Math.max(w, hh));
            var tw = Math.max(1, Math.round(w * scale)), th = Math.max(1, Math.round(hh * scale));
            var img = new Image();
            img.onload = function () {
              try {
                var c = document.createElement('canvas');
                c.width = tw; c.height = th;
                var cx = c.getContext('2d');
                if (!cx) { resolve(''); return; }
                cx.drawImage(img, 0, 0, tw, th);
                resolve(c.toDataURL('image/jpeg', 0.82));
              } catch (e) { resolve(''); }
            };
            img.onerror = function () { resolve(''); };
            img.src = dataUrl;
          } catch (e) { resolve(''); }
        });
      }

      // 把一张参考图降分辨率重编码（仅在小窗总大小超预算时用，平时保持原图保真）。
      function compressRefDataUrl(dataUrl, maxDim) {
        return new Promise(function (resolve) {
          try {
            var img = new Image();
            img.onload = function () {
              try {
                var w = img.naturalWidth || 0, hh = img.naturalHeight || 0;
                if (!w || !hh) { resolve(null); return; }
                var scale = Math.min(1, maxDim / Math.max(w, hh));
                var tw = Math.max(1, Math.round(w * scale)), th = Math.max(1, Math.round(hh * scale));
                var c = document.createElement('canvas');
                c.width = tw; c.height = th;
                var cx = c.getContext('2d');
                if (!cx) { resolve(null); return; }
                cx.drawImage(img, 0, 0, tw, th);
                var out = c.toDataURL('image/jpeg', 0.88);
                resolve(out && out.length < dataUrl.length ? { dataUrl: out, width: tw, height: th } : null);
              } catch (e) { resolve(null); }
            };
            img.onerror = function () { resolve(null); };
            img.src = dataUrl;
          } catch (e) { resolve(null); }
        });
      }

      // 服务端 /generate 的 body 上限 64MB；base64 按字符计。10 张大图原样 base64 可达数百 MB，
      // 必然 413。这里在添加完成后检查总量，超预算才从最大的开始逐轮降分辨率压缩。
      var REF_BODY_BUDGET = 56 * 1024 * 1024;
      function refsPayloadSize(refs) {
        var n = 0;
        for (var i = 0; i < refs.length; i += 1) n += String((refs[i] && refs[i].dataUrl) || '').length;
        return n;
      }
      async function shrinkRefsToFit() {
        if (refsPayloadSize(getState().refs) <= REF_BODY_BUDGET) return 0;
        var passes = [2048, 1440, 1024];
        var changed = 0;
        for (var p = 0; p < passes.length; p += 1) {
          if (refsPayloadSize(getState().refs) <= REF_BODY_BUDGET) break;
          var order = getState().refs.slice().sort(function (a, b) {
            return String(b.dataUrl || '').length - String(a.dataUrl || '').length;
          });
          for (var i = 0; i < order.length; i += 1) {
            if (refsPayloadSize(getState().refs) <= REF_BODY_BUDGET) break;
            var r = order[i];
            var next = await compressRefDataUrl(String(r.dataUrl || ''), passes[p]);
            if (!next) continue;
            setState({
              refs: getState().refs.map(function (x) {
                if (x.id !== r.id) return x;
                return Object.assign({}, x, {
                  dataUrl: next.dataUrl, width: next.width, height: next.height,
                  size: Math.round(next.dataUrl.length * 3 / 4), compressed: true
                });
              })
            });
            changed += 1;
          }
        }
        return changed;
      }

      function readReferenceFile(file) {
        return new Promise(function (resolve, reject) {
          var type = String(file.type || '').toLowerCase();
          if (ACCEPTED_TYPES.indexOf(type) === -1) {
            reject(new Error('“' + (file.name || '未命名文件') + '”不是支持的图片格式（仅支持 PNG、JPEG、WebP、GIF）。'));
            return;
          }
          if (!file.size) {
            reject(new Error('“' + (file.name || '未命名文件') + '”是空文件，无法用作参考图。'));
            return;
          }
          if (file.size > MAX_REF_BYTES) {
            reject(new Error('“' + (file.name || '未命名文件') + '”有 ' + fmtBytes(file.size) + '，超过单张 ' + fmtBytes(MAX_REF_BYTES) + ' 的上限。请压缩或换一张更小的图。'));
            return;
          }
          var reader = new FileReader();
          reader.onerror = function () { reject(new Error('读取“' + (file.name || '未命名文件') + '”失败，请重新选择文件。')); };
          reader.onload = function () {
            var dataUrl = String(reader.result || '');
            if (dataUrl.indexOf('data:image/') !== 0) {
              reject(new Error('“' + (file.name || '未命名文件') + '”读取后不是图片数据。'));
              return;
            }
            decodeImage(dataUrl).then(function (dims) {
              makeThumb(dataUrl, dims).then(function (thumb) {
                resolve({
                  id: 'ref-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
                  name: file.name || '参考图',
                  size: file.size,
                  type: type,
                  dataUrl: dataUrl,
                  thumb: thumb || '',
                  width: dims.width,
                  height: dims.height
                });
              });
            }, reject);
          };
          reader.readAsDataURL(file);
        });
      }

      async function addReferenceFiles(fileList) {
        var files = Array.prototype.slice.call(fileList || []);
        if (!files.length) return [];
        if (state.addingRefs) {
          pushNotice('info', '正在读取参考图', '请等当前图片读取完成后再添加。');
          return [];
        }
        var free = MAX_REFS - state.refs.length;
        if (free <= 0) {
          var fullMsg = '最多只能添加 ' + MAX_REFS + ' 张参考图，请先移除一张再添加。';
          setState({ refError: fullMsg });
          pushNotice('error', '参考图已满', fullMsg);
          return [];
        }
        var overflow = files.length > free ? files.slice(free) : [];
        files = files.slice(0, free);
        setState({ addingRefs: true, refError: '' });
        var added = [];
        var errors = [];
        for (var i = 0; i < files.length; i++) {
          try { added.push(await readReferenceFile(files[i])); }
          catch (e) { errors.push(messageOf(e)); }
        }
        var room = Math.max(0, MAX_REFS - state.refs.length);
        var kept = added.slice(0, room);
        var overflowCount = overflow.length + Math.max(0, added.length - kept.length);
        var notes = errors.slice();
        if (overflowCount > 0) notes.push('最多 ' + MAX_REFS + ' 张参考图，已忽略多出的 ' + overflowCount + ' 张。');
        if (kept.length) {
          setState({ refs: state.refs.concat(kept), addingRefs: false, refError: notes.join(' ') });
        } else {
          setState({ addingRefs: false, refError: notes.join(' ') });
        }
        if (kept.length) {
          var shrunk = await shrinkRefsToFit();
          if (shrunk) pushNotice('info', '参考图已自动压缩', '参考图总大小超过一次发送的上限，已把 ' + shrunk + ' 张过大的图降分辨率压缩，避免发送被拒。');
        }
        if (notes.length) pushNotice('error', '部分参考图未添加', notes.join(' '));
        return kept;
      }

      function removeReference(id) {
        setState({ refs: state.refs.filter(function (r) { return r.id !== id; }), refError: '' });
      }

      function clearReferences() {
        setState({ refs: [], refError: '' });
      }

      function openModal(name) { setState({ modal: name, refError: '', menuOpen: false, menuGeo: null, regenMenuOpen: false, regenGeo: null }); }
      function closeModal() { setState({ modal: null }); }

      function onDockSession(sessionId) {
        if (!sessionId) return;
        if (state.refSession === sessionId) return;
        var patch = { refSession: sessionId };
        if (state.refSession !== null) {
          patch.refs = [];
          patch.note = '';
          patch.refError = '';
          patch.addingRefs = false;
          if (state.modal === 'refs') patch.modal = null;
        }
        setState(patch);
      }

      /* 刷新 / 重开页面后的任务找回：把进行中任务的 clientRequestId 记在 localStorage
       * （只记轻量元数据，不保存图片数据），DockWeb 重新挂载时读回来继续轮询 /tasks。 */
      function pendingKey(sessionId) { return 'dsh-ark-image.pending.' + sessionId; }
      function clearPendingTask(sessionId) {
        try { window.localStorage.removeItem(pendingKey(sessionId)); } catch (e) { /* ignore */ }
      }
      function readPendingTask(sessionId) {
        try {
          var raw = window.localStorage.getItem(pendingKey(sessionId));
          if (!raw) return null;
          var o = JSON.parse(raw);
          return (o && typeof o.clientRequestId === 'string' && o.clientRequestId) ? o : null;
        } catch (e) { return null; }
      }

      function setBusy(sessionId, info) {
        var next = Object.assign({}, state.busyBySession);
        if (info) {
          next[sessionId] = info;
          if (sessionId && info.clientRequestId) {
            try {
              window.localStorage.setItem(pendingKey(sessionId), JSON.stringify({
                clientRequestId: info.clientRequestId,
                startedAt: info.startedAt || Date.now(),
                prompt: info.prompt || '',
                refCount: info.refCount || 0,
                note: info.note || '',
                regen: info.regen === true
              }));
            } catch (e) { /* localStorage 不可用时忽略，内存态仍然生效 */ }
          }
        } else {
          delete next[sessionId];
          if (sessionId) clearPendingTask(sessionId);
        }
        setState({ busyBySession: next });
      }

      function isBusy(sessionId) {
        return !!(sessionId && state.busyBySession[sessionId]);
      }

      function mergeRecentResults(sessionId, list) {
        if (!sessionId) return;
        var map = Object.assign({}, state.recentBySession || {});
        map[sessionId] = (Array.isArray(list) ? list : []).slice(0, 12);
        setState({ recentBySession: map });
      }

      function mergeLastRequest(sessionId, req) {
        if (!sessionId) return;
        var map = Object.assign({}, state.lastRequestBySession || {});
        if (req) map[sessionId] = req; else delete map[sessionId];
        setState({ lastRequestBySession: map });
      }

      // 把服务端的「上次请求」记录整理成与 /results 结果同形的对象，
      // 这样「重新生成」菜单不关心上次是成功、失败还是取消，都用同一套字段。
      function normalizeLastRequest(req) {
        if (!req || typeof req.prompt !== 'string' || !req.prompt) return null;
        var status = req.status === 'done' ? 'done' : req.status === 'failed' ? 'failed' : req.status === 'cancelled' ? 'cancelled' : 'running';
        return {
          id: req.resultId ? String(req.resultId) : ('last:' + String(req.requestId || '')),
          requestId: req.requestId || '',
          lastRequest: true,
          prompt: req.prompt,
          referenceNote: req.referenceNote || '',
          mode: req.mode === 'image' ? 'image' : 'text',
          requestedModel: req.requestedModel || null,
          requestedModelSource: req.requestedModelSource || '',
          model: req.model || '',
          createdAt: req.createdAt || '',
          references: Array.isArray(req.references) ? req.references : [],
          outcome: status,
          error: req.error || null,
          resultId: req.resultId || null,
          clientRequestId: req.clientRequestId || ''
        };
      }

      // 「重新生成」以服务端「上次请求」为准（含失败/取消）；只有没有请求记录时
      // 才退回旧行为：取 /results 里最近一条成功结果。
      function currentRequestOf(sessionId) {
        var req = (sessionId && state.lastRequestBySession && state.lastRequestBySession[sessionId]) || null;
        if (req) return req;
        return ((state.recentBySession || {})[sessionId] || [])[0] || null;
      }

      // 「重新生成」以服务端持久化的 /results 与「上次请求」为准：即使用户刷新了页面、
      // 切换过会话，也仍能找到上次请求的提示词、模型与参考图——失败的请求同样保留。
      function refreshRecentResults(sessionId) {
        if (!sessionId) return Promise.resolve([]);
        return api('/results?sessionId=' + encodeURIComponent(sessionId) + '&limit=200').then(function (data) {
          var list = (data && Array.isArray(data.results)) ? data.results : [];
          mergeRecentResults(sessionId, list);
          mergeLastRequest(sessionId, data && data.lastRequest ? normalizeLastRequest(data.lastRequest) : null);
          return list;
        }, function () { return []; });
      }

      /* ------------------------ 幂等与后台任务跟踪 ------------------------ */

      function newRequestId() {
        if (window.crypto && typeof window.crypto.randomUUID === 'function') {
          try {
            return window.crypto.randomUUID();
          } catch (e) { /* 回退 */ }
        }
        return 'ark-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 10);
      }

      var pollTimers = {};
      var TASK_POLL_INTERVAL_MS = 3000;
      var TASK_POLL_MAX = 100;

      function stopTaskPoll(sessionId) {
        var t = pollTimers[sessionId];
        if (t) {
          clearInterval(t);
          delete pollTimers[sessionId];
        }
      }

      // 等待超时/断线后进入“后台跟踪”：轮询 /tasks，完成即回填结果，失败即还原输入。
      function startTaskPoll(sessionId, reqId) {
        stopTaskPoll(sessionId);
        var tries = 0;
        pollTimers[sessionId] = setInterval(function () {
          tries += 1;
          api('/tasks?sessionId=' + encodeURIComponent(sessionId) + '&clientRequestId=' + encodeURIComponent(reqId)).then(function (data) {
            var busyInfo = getState().busyBySession[sessionId];
            if (!busyInfo || busyInfo.clientRequestId !== reqId) {
              stopTaskPoll(sessionId);
              return;
            }
            if (data.state === 'done' && data.result) {
              stopTaskPoll(sessionId);
              setBusy(sessionId, null);
              reportGenerationSuccess(sessionId, { ok: true, result: data.result, appended: data.appended, persistWarning: data.persistWarning || null });
            } else if (data.state === 'failed') {
              stopTaskPoll(sessionId);
              setBusy(sessionId, null);
              refreshRecentResults(sessionId);
              var info = (data && data.error) || { title: '生成失败', message: '后台生成任务失败了。' };
              restoreAfterFailure(sessionId, busyInfo.prompt || '', busyInfo.refs || [], busyInfo.note || '');
              var failureExtra = {
                hint: info.hint, code: info.code, requestId: info.requestId,
                detail: info.detail, imageUrl: info.imageUrl, downloadUrl: info.downloadUrl
              };
              if (info.code === 'output_policy_blocked' || info.code === 'upstream_error' || info.code === 'upstream_unavailable' || info.code === 'rate_limited') {
                failureExtra.retry = function () { startGeneration(sessionId, busyInfo.prompt || ''); };
              }
              pushNotice('error', info.title || '后台生成失败', info.message || '后台生成任务失败了。', failureExtra);
            } else if (data.state === 'unknown' && tries >= 2) {
              stopTaskPoll(sessionId);
              setBusy(sessionId, null);
              refreshRecentResults(sessionId);
              pushNotice('info', '没有找到正在进行的任务', '任务可能已结束；已刷新结果，可重新发送。');
            } else if (tries >= TASK_POLL_MAX) {
              stopTaskPoll(sessionId);
              setBusy(sessionId, null);
              pushNotice('info', '生成仍在进行', '仍在后台生成，完成后会自动出现在对话里。');
            }
          }, function () { /* 单次轮询失败继续等下一次 */ });
        }, TASK_POLL_INTERVAL_MS);
      }

      async function cancelGeneration(sessionId) {
        var busyInfo = getState().busyBySession[sessionId] || {};
        var reqId = busyInfo.clientRequestId || '';
        stopTaskPoll(sessionId);
        if (!reqId) {
          setBusy(sessionId, null);
          return;
        }
        try {
          var data = await api('/cancel', { method: 'POST', body: { sessionId: sessionId, clientRequestId: reqId } });
          setBusy(sessionId, null);
          if (data.alreadyDone && data.result) {
            reportGenerationSuccess(sessionId, { ok: true, result: data.result, appended: data.appended, persistWarning: data.persistWarning || null });
          } else if (data.cancelled) {
            pushNotice('info', '已取消生成', '后台任务已停止，不写入图片和记录；计费以厂商账单为准。');
          } else {
            pushNotice('info', '已停止等待', data.message || '没有正在进行的生成任务。');
          }
          // 刷新「上次请求」：取消后菜单里要能按上次请求原样重来（不再只认成功结果）。
          refreshRecentResults(sessionId);
        } catch (err) {
          setBusy(sessionId, null);
          refreshRecentResults(sessionId);
          pushNotice('error', '取消失败', messageOf(err));
        }
      }

      // 供生成流程在其他模块/回调中访问最新输入状态的桥接（由 ArkDockContent 更新）
      var activeBridge = null;

      /* ======================================================================
       * 图标（内联 SVG，不依赖图标库）
       * ==================================================================== */

      function svgIcon(name, size, extraProps) {
        var p = Object.assign({ width: size || 16, height: size || 16, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true', focusable: 'false' }, extraProps || {});
        var children = [];
        if (name === 'plus') {
          children.push(h('path', { key: 'p', d: 'M8 2.4v11.2M2.4 8h11.2', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round' }));
        } else if (name === 'close') {
          children.push(h('path', { key: 'p', d: 'M3.6 3.6l8.8 8.8M12.4 3.6l-8.8 8.8', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' }));
        } else if (name === 'gear') {
          children.push(h('path', { key: 'p', d: 'M8 5.1a2.9 2.9 0 1 0 0 5.8 2.9 2.9 0 0 0 0-5.8Zm5.5 2.9c0-.4 0-.8-.1-1.1l1.3-1-.9-1.5-1.5.5c-.5-.5-1-.8-1.6-1.1L10.4 2H8.5l-.2 1.6c-.6.2-1.1.5-1.6.9l-1.5-.5-.9 1.5 1.3 1c-.1.4-.1.8-.1 1.1 0 .4 0 .8.1 1.1l-1.3 1 .9 1.5 1.5-.5c.5.5 1 .8 1.6 1.1l.2 1.6h1.9l.2-1.6c.6-.2 1.1-.5 1.6-.9l1.5.5.9-1.5-1.3-1c.1-.4.1-.8.1-1.1Z', stroke: 'currentColor', strokeWidth: 1.15, strokeLinejoin: 'round', transform: 'translate(0 0)' }));
        } else if (name === 'image') {
          children.push(h('rect', { key: 'r', x: 2.2, y: 2.8, width: 11.6, height: 10.4, rx: 2.1, stroke: 'currentColor', strokeWidth: 1.3 }));
          children.push(h('circle', { key: 'c', cx: 5.7, cy: 6.2, r: 1.05, fill: 'currentColor' }));
          children.push(h('path', { key: 'p', d: 'M3.1 11.5l2.9-2.7 2.2 2 1.8-1.6 2.6 2.4', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round' }));
        } else if (name === 'upload') {
          children.push(h('path', { key: 'p', d: 'M8 10.7V2.9M4.7 6L8 2.7 11.3 6M2.6 11.6v1.7h10.8v-1.7', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round' }));
        } else if (name === 'trash') {
          children.push(h('path', { key: 'p', d: 'M2.8 4.3h10.4M6.2 4.3V2.9h3.6v1.4M4 4.3l.6 8.8h6.8l.6-8.8M6.6 6.7v4M9.4 6.7v4', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round' }));
        } else if (name === 'refresh') {
          children.push(h('path', { key: 'p', d: 'M13 8a5 5 0 1 1-1.5-3.6M13 2.5v2.8h-2.8', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round' }));
        } else if (name === 'check') {
          children.push(h('path', { key: 'p', d: 'M2.8 8.4l3.2 3.2 7.2-7.2', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round' }));
        } else if (name === 'warning') {
          children.push(h('path', { key: 'p', d: 'M8 1.9l6.3 11.4H1.7L8 1.9Z', stroke: 'currentColor', strokeWidth: 1.25, strokeLinejoin: 'round' }));
          children.push(h('path', { key: 'q', d: 'M8 6.1v3.1M8 11.2v.25', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' }));
        } else if (name === 'info') {
          children.push(h('circle', { key: 'c', cx: 8, cy: 8, r: 6.3, stroke: 'currentColor', strokeWidth: 1.25 }));
          children.push(h('path', { key: 'q', d: 'M8 7.2v3.4M8 4.9v.2', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' }));
        } else if (name === 'download') {
          children.push(h('path', { key: 'p', d: 'M8 2.5v8.2M4.5 7.5L8 11l3.5-3.5M2.5 13.3h11', stroke: 'currentColor', strokeWidth: 1.45, strokeLinecap: 'round', strokeLinejoin: 'round' }));
        } else if (name === 'chevron') {
          children.push(h('path', { key: 'p', d: 'M4 6l4 4 4-4', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' }));
        } else if (name === 'sparkle') {
          children.push(h('path', { key: 'p', d: 'M8 1.8l1.65 4.55L14.2 8l-4.55 1.65L8 14.2 6.35 9.65 1.8 8l4.55-1.65L8 1.8Z', fill: 'currentColor', opacity: 0.9 }));
          children.push(h('path', { key: 'q', d: 'M12.7 1.4l.5 1.35 1.4.5-1.4.5-.5 1.35-.5-1.35-1.4-.5 1.4-.5.5-1.35Z', fill: 'currentColor', opacity: 0.65 }));
        } else if (name === 'search') {
          children.push(h('circle', { key: 'c', cx: 7.1, cy: 7.1, r: 4.3, stroke: 'currentColor', strokeWidth: 1.45 }));
          children.push(h('path', { key: 'p', d: 'M10.3 10.3l3 3', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' }));
        } else if (name === 'grid') {
          children.push(h('rect', { key: 'a', x: 2.4, y: 2.4, width: 4.6, height: 4.6, rx: 1.2, stroke: 'currentColor', strokeWidth: 1.3 }));
          children.push(h('rect', { key: 'b', x: 9, y: 2.4, width: 4.6, height: 4.6, rx: 1.2, stroke: 'currentColor', strokeWidth: 1.3 }));
          children.push(h('rect', { key: 'c', x: 2.4, y: 9, width: 4.6, height: 4.6, rx: 1.2, stroke: 'currentColor', strokeWidth: 1.3 }));
          children.push(h('rect', { key: 'd', x: 9, y: 9, width: 4.6, height: 4.6, rx: 1.2, stroke: 'currentColor', strokeWidth: 1.3 }));
        } else if (name === 'sliders') {
          children.push(h('path', { key: 'p', d: 'M2.4 4.6h6.2M12.2 4.6h1.4M2.4 8h1.4M7.4 8h6.2M2.4 11.4h6.2M12.2 11.4h1.4', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' }));
          children.push(h('circle', { key: 'a', cx: 10.4, cy: 4.6, r: 1.7, stroke: 'currentColor', strokeWidth: 1.35 }));
          children.push(h('circle', { key: 'b', cx: 5.6, cy: 8, r: 1.7, stroke: 'currentColor', strokeWidth: 1.35 }));
          children.push(h('circle', { key: 'c', cx: 10.4, cy: 11.4, r: 1.7, stroke: 'currentColor', strokeWidth: 1.35 }));
        }
        return h('svg', Object.assign({ xmlns: 'http://www.w3.org/2000/svg' }, p), children);
      }

      function spanIcon(name, size) {
        return h('span', { className: 'ark-ico', 'aria-hidden': 'true' }, svgIcon(name, size || 14));
      }

      /* ======================================================================
       * 样式：全部前缀 .ark-；Shadow DOM 内天然隔离，设置页使用的 light DOM
       * 版本只存在 .ark-* 选择器与 .ark-scope 下的自定义属性，不写任何全局选择器。
       * ==================================================================== */

      var CSS = `
:host { all: initial; }
:host([data-ark-dock]) { display:inline-flex; align-items:center; min-width:0; max-width:100%; vertical-align:middle; }
:host([data-ark-overlay]) { position:fixed !important; inset:0 !important; width:0; height:0; display:block !important; pointer-events:none !important; z-index:2147482000 !important; }

.ark-scope {
  --ark-blue: var(--dsw-alias-brand-primary-new-colorprimary-new-color, #3d6df2);
  --ark-blue-soft: color-mix(in srgb, var(--ark-blue) 12%, transparent);
  --ark-blue-line: color-mix(in srgb, var(--ark-blue) 46%, transparent);
  --ark-danger: var(--dsw-alias-state-error-primary, #d14343);
  --ark-danger-soft: color-mix(in srgb, var(--ark-danger) 12%, transparent);
  --ark-ok: var(--dsw-alias-state-success-primary, #1d9465);
  --ark-ok-soft: color-mix(in srgb, var(--ark-ok) 13%, transparent);
  --ark-warn: var(--dsw-alias-state-warn-primary, #b87418);
  --ark-warn-soft: color-mix(in srgb, var(--ark-warn) 13%, transparent);
  --ark-bg: var(--dsw-alias-bg-layer-1, #ffffff);
  --ark-bg-base: var(--dsw-alias-bg-base, #ffffff);
  --ark-bg-soft: var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.08));
  --ark-bg-input: var(--dsw-alias-bg-base, #ffffff);
  --ark-line: var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.22));
  --ark-line-soft: var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.12));
  --ark-line-strong: var(--dsw-alias-border-l3, rgba(127, 127, 127, 0.34));
  --ark-text: var(--dsw-alias-label-primary, #1f2328);
  --ark-text-2: var(--dsw-alias-label-secondary, #57606a);
  --ark-text-3: var(--dsw-alias-label-tertiary, #8c959f);
  --ark-inverted: var(--dsw-alias-label-primary-inverted, #ffffff);
  --ark-hover: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.10));
  --ark-shadow: 0 18px 60px rgba(15, 23, 42, 0.22), 0 2px 8px rgba(15, 23, 42, 0.06);
  box-sizing: border-box;
  font-family: var(--dsw-font-family, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif);
  font-size: 13px;
  line-height: 1.5;
  color: var(--ark-text);
  -webkit-font-smoothing: antialiased;
}
/* 弹层 / 独立面板：自带不透明底色，任何壁纸上都可读。默认浅色；
 * DSH 深色主题或深色壁纸时，由 JS 在宿主上挂 data-ark-dark / data-ark-light。 */
.ark-scope.ark-overlay-scope {
  --ark-bg: #ffffff;
  --ark-bg-base: #f6f7f9;
  --ark-bg-soft: rgba(15, 23, 42, 0.05);
  --ark-bg-input: #ffffff;
  --ark-line: rgba(15, 23, 42, 0.16);
  --ark-line-soft: rgba(15, 23, 42, 0.09);
  --ark-line-strong: rgba(15, 23, 42, 0.30);
  --ark-text: #1f2328;
  --ark-text-2: #4c5666;
  --ark-text-3: #7c8697;
  --ark-inverted: #ffffff;
  --ark-hover: rgba(15, 23, 42, 0.06);
  --ark-ok: #1d9465;
  --ark-ok-soft: rgba(29, 148, 101, 0.11);
  --ark-danger: #c53a3a;
  --ark-danger-soft: rgba(197, 58, 58, 0.10);
  --ark-warn: #a4610f;
  --ark-warn-soft: rgba(164, 97, 15, 0.11);
  --ark-blue: #3d6df2;
  --ark-blue-soft: rgba(61, 109, 242, 0.11);
  --ark-blue-line: rgba(61, 109, 242, 0.46);
  --ark-shadow: 0 18px 60px rgba(15, 23, 42, 0.22), 0 2px 8px rgba(15, 23, 42, 0.06);
  color: var(--ark-text);
}
/* 跟随 DSH 深色主题 / 深色壁纸：工具行与弹层都用不透明深色面板 */
:host([data-ark-dark]) .ark-scope {
  --ark-bg: #171d28;
  --ark-bg-base: #111722;
  --ark-bg-soft: rgba(255, 255, 255, 0.055);
  --ark-bg-input: #0f1520;
  --ark-line: rgba(255, 255, 255, 0.14);
  --ark-line-soft: rgba(255, 255, 255, 0.09);
  --ark-line-strong: rgba(255, 255, 255, 0.25);
  --ark-text: #eef3fb;
  --ark-text-2: #c4cedd;
  --ark-text-3: #94a2b8;
  --ark-inverted: #101620;
  --ark-hover: rgba(255, 255, 255, 0.085);
  --ark-ok: #64d8ac;
  --ark-ok-soft: rgba(38, 166, 120, 0.18);
  --ark-danger: #ff9696;
  --ark-danger-soft: rgba(215, 72, 72, 0.18);
  --ark-warn: #f1bd65;
  --ark-warn-soft: rgba(184, 116, 24, 0.22);
  --ark-blue: #6f9bff;
  --ark-blue-soft: rgba(75, 121, 238, 0.20);
  --ark-blue-line: rgba(111, 155, 255, 0.62);
  --ark-shadow: 0 28px 84px rgba(0, 0, 0, 0.55), 0 2px 10px rgba(0, 0, 0, 0.32);
  color: var(--ark-text);
}
/* 亮壁纸 + 深色主题时强制浅色面板（避免亮底白字） */
:host([data-ark-light]) .ark-scope {
  --ark-bg: #ffffff;
  --ark-bg-base: #f6f7f9;
  --ark-bg-soft: rgba(15, 23, 42, 0.05);
  --ark-bg-input: #ffffff;
  --ark-line: rgba(15, 23, 42, 0.16);
  --ark-line-soft: rgba(15, 23, 42, 0.09);
  --ark-line-strong: rgba(15, 23, 42, 0.30);
  --ark-text: #1f2328;
  --ark-text-2: #4c5666;
  --ark-text-3: #7c8697;
  --ark-inverted: #ffffff;
  --ark-hover: rgba(15, 23, 42, 0.06);
  --ark-ok: #1d9465;
  --ark-ok-soft: rgba(29, 148, 101, 0.11);
  --ark-danger: #c53a3a;
  --ark-danger-soft: rgba(197, 58, 58, 0.10);
  --ark-warn: #a4610f;
  --ark-warn-soft: rgba(164, 97, 15, 0.11);
  --ark-blue: #3d6df2;
  --ark-blue-soft: rgba(61, 109, 242, 0.11);
  --ark-blue-line: rgba(61, 109, 242, 0.46);
  --ark-shadow: 0 18px 60px rgba(15, 23, 42, 0.22), 0 2px 8px rgba(15, 23, 42, 0.06);
  color: var(--ark-text);
}
.ark-scope *, .ark-scope *::before, .ark-scope *::after { box-sizing: border-box; }
.ark-scope button, .ark-scope input, .ark-scope textarea, .ark-scope select { font: inherit; color: inherit; }
.ark-scope button { appearance: none; -webkit-appearance: none; margin: 0; }
.ark-scope a { color: var(--ark-blue); }
.ark-scope :focus-visible { outline: 2px solid var(--ark-blue); outline-offset: 2px; }
.ark-scope ::selection { background: color-mix(in srgb, var(--ark-blue) 24%, transparent); }
.ark-ico { display: inline-flex; align-items: center; justify-content: center; flex: none; line-height: 0; }
.ark-muted { color: var(--ark-text-3); }
.ark-soft2 { color: var(--ark-text-2); }
.ark-spin { animation: ark-spin 0.9s linear infinite; }
@keyframes ark-spin { to { transform: rotate(360deg); } }
@keyframes ark-fade-in { from { opacity: 0; } to { opacity: 1; } }
@keyframes ark-rise-in { from { opacity: 0; transform: translateY(8px) scale(0.985); } to { opacity: 1; transform: translateY(0) scale(1); } }
@keyframes ark-pop-in { from { opacity: 0; transform: translateY(6px) scale(0.96); } to { opacity: 1; transform: translateY(0) scale(1); } }
@keyframes ark-pulse { 0%, 100% { opacity: 1; transform: scale(1); } 50% { opacity: 0.45; transform: scale(0.82); } }

/* ---------------------------------- Dock ---------------------------------- */
.ark-dock-root { display: inline-flex; min-width: 0; max-width: 100%; }
.ark-dock { display: inline-flex; align-items: center; gap: 2px; min-width: 0; max-width: 100%; flex-wrap: nowrap; padding: 1px 0; }
.ark-dock-toggle {
  display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 6px;
  border: 0; border-radius: 8px; background: transparent;
  color: var(--ark-text-2); font-size: 12.5px; font-weight: 500; white-space: nowrap;
  cursor: pointer; flex: none;
  transition: background 0.15s ease, color 0.15s ease;
}
.ark-dock-toggle:hover { background: var(--ark-hover); color: var(--ark-text); }
.ark-dock-toggle[aria-checked="true"] { color: var(--ark-text); background: transparent; }
.ark-dock-toggle[aria-checked="true"]:hover { background: var(--ark-hover); }
.ark-dock-toggle[aria-checked="true"] .ark-track { background: var(--ark-blue); }
.ark-dock-toggle[aria-checked="true"] .ark-track::after { transform: translateX(12px); }
.ark-track {
  position: relative; display: inline-block; width: 28px; height: 16px; border-radius: 999px;
  background: color-mix(in srgb, var(--ark-text-3) 52%, transparent); flex: none; transition: background 0.18s ease;
}
.ark-track::after {
  content: ""; position: absolute; top: 2px; left: 2px; width: 12px; height: 12px; border-radius: 50%;
  background: #fff; box-shadow: 0 1px 2px rgba(0, 0, 0, 0.25); transition: transform 0.18s cubic-bezier(0.2, 0.8, 0.2, 1);
}
.ark-dock-label { display: inline-flex; align-items: center; gap: 4px; }
.ark-dock-label-on { display: none; }
.ark-dock-toggle[aria-checked="true"] .ark-dock-label-off { display: none; }
.ark-dock-toggle[aria-checked="true"] .ark-dock-label-on { display: inline; }

/* ---- 收起 / 展开（缩小化）：收起后只剩「开关 + 向内小箭头」；开启时开关/箭头变蓝 ---- */
.ark-dock-collapse {
  display: inline-flex; align-items: center; justify-content: center; flex: none;
  width: 24px; height: 28px; padding: 0; border: 0; border-radius: 8px;
  background: transparent; color: var(--ark-text-3); cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease;
}
.ark-dock-collapse:hover { background: var(--ark-hover); color: var(--ark-text); }
.ark-dock-collapse svg { transform: rotate(90deg); }
.ark-dock-collapsed { display: inline-flex; align-items: center; gap: 0; flex: none; }
.ark-dock .ark-dock-collapsed .ark-dock-toggle.ark-dock-mini { width: 32px; padding: 0; gap: 0; justify-content: center; }
.ark-dock-reopen {
  display: inline-flex; align-items: center; justify-content: center; flex: none;
  width: 22px; height: 28px; padding: 0; border: 0; border-radius: 8px;
  background: transparent; color: var(--ark-text-3); cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease;
}
.ark-dock-reopen:hover { background: var(--ark-hover); color: var(--ark-text); }
.ark-dock-reopen svg { transform: rotate(-90deg); }
.ark-dock-collapsed.is-on .ark-dock-reopen { color: var(--ark-blue); }
.ark-dock-collapsed.is-on .ark-dock-reopen:hover { color: var(--ark-blue); background: var(--ark-blue-soft); }
.ark-dock-collapsed.is-busy .ark-track { animation: ark-pulse 1.1s ease-in-out infinite; }
:host([data-ark-inline]) .ark-dock-collapse { height: 28px; }
:host([data-ark-inline]) .ark-dock-reopen { height: 28px; }

.ark-model-wrap { position: relative; display: inline-flex; align-items: center; min-width: 0; flex: 0 1 auto; }
.ark-model-btn {
  display: inline-flex; align-items: center; gap: 5px; height: 28px; min-width: 0; max-width: 236px;
  padding: 0 20px 0 8px; border-radius: 8px; border: 0;
  background: transparent; color: var(--ark-text-2); font-size: 12px; line-height: 1; cursor: pointer;
  white-space: nowrap; overflow: hidden; text-align: left;
  transition: background 0.15s ease, color 0.15s ease;
}
.ark-model-btn:hover:not(:disabled) { background: var(--ark-hover); color: var(--ark-text); }
.ark-model-btn:disabled { opacity: 0.55; cursor: default; }
.ark-model-btn:focus-visible, .ark-model-btn[aria-expanded="true"] { outline: none; background: var(--ark-hover); color: var(--ark-text); }
.ark-model-chev { position: absolute; right: 7px; top: 50%; transform: translateY(-50%); pointer-events: none; color: var(--ark-text-3); transition: transform 0.16s ease; }
.ark-model-wrap.is-open .ark-model-chev { transform: translateY(-50%) rotate(180deg); }
.ark-model-rank {
  display: inline-flex; align-items: center; justify-content: center; flex: none; height: 19px; min-width: 25px; padding: 0 5px;
  border-radius: 999px; border: 1px solid var(--ark-blue-line); background: var(--ark-blue-soft); color: var(--ark-blue);
  font-size: 10px; font-weight: 750; letter-spacing: 0.01em; line-height: 1;
}
.ark-model-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; font-weight: 550; }

/* 独立浮层：通过 overlay shadow root 挂载，fixed 定位在 composer 上方（不遮挡发送键） */
.ark-model-menu {
  position: fixed; display: flex; flex-direction: column; overflow: hidden; pointer-events: auto; outline: none;
  background: var(--ark-bg); color: var(--ark-text); border: 1px solid var(--ark-line); border-radius: 16px;
  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.42), 0 2px 10px rgba(0, 0, 0, 0.22);
  animation: ark-rise-in 0.16s cubic-bezier(0.2, 0.8, 0.2, 1); transform-origin: bottom center; z-index: 2;
}
.ark-mm-head { flex: none; display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 11px 14px 8px; }
.ark-mm-title { display: inline-flex; align-items: center; gap: 6px; min-width: 0; font-size: 12.5px; font-weight: 650; letter-spacing: 0.01em; white-space: nowrap; }
.ark-mm-title .ark-ico { color: var(--ark-blue); }
.ark-mm-count { font-size: 10.5px; font-weight: 500; color: var(--ark-text-3); margin-left: 2px; }
.ark-mm-basis { font-size: 10.5px; color: var(--ark-text-3); white-space: nowrap; }
.ark-mm-body { flex: 1 1 auto; overflow-y: auto; padding: 2px 7px 6px; scrollbar-width: thin; overscroll-behavior: contain; }
.ark-mm-body::-webkit-scrollbar { width: 7px; }
.ark-mm-body::-webkit-scrollbar-thumb { background: var(--ark-line); border-radius: 999px; }
.ark-mm-divider { height: 1px; margin: 4px 7px 6px; background: var(--ark-line-soft); }
.ark-mm-option {
  position: relative; width: 100%; display: flex; align-items: center; gap: 10px; padding: 8px; margin: 0 0 2px;
  border: 1px solid transparent; border-radius: 11px; background: transparent; color: inherit; text-align: left;
  font: inherit; line-height: 1.25; cursor: pointer; transition: background 0.12s ease, border-color 0.12s ease;
}
.ark-mm-option:hover { background: var(--ark-hover); }
.ark-mm-option:focus-visible { outline: none; background: var(--ark-hover); border-color: var(--ark-blue-line); }
.ark-mm-option[aria-selected="true"] { background: var(--ark-blue-soft); border-color: var(--ark-blue-line); }
.ark-mm-option[disabled] { opacity: 0.48; cursor: default; }
.ark-mm-option.auto { background: linear-gradient(90deg, rgba(77, 127, 255, 0.11), rgba(77, 127, 255, 0.02)); }
.ark-mm-option.auto:hover { background: rgba(77, 127, 255, 0.14); }
.ark-mm-option.auto[aria-selected="true"] { background: var(--ark-blue-soft); border-color: var(--ark-blue-line); }
.ark-mm-rank {
  flex: none; display: flex; flex-direction: column; align-items: center; justify-content: center; width: 38px; height: 42px;
  border-radius: 11px; border: 1px solid var(--ark-line); background: var(--ark-bg-soft); color: var(--ark-text-2); line-height: 1;
}
.ark-mm-rank b { font-size: 14px; font-weight: 750; letter-spacing: -0.02em; }
.ark-mm-rank small { margin-top: 3px; font-size: 9px; font-weight: 650; opacity: 0.75; letter-spacing: 0.04em; }
.ark-mm-rank.tone-gold { color: #f7cf72; border-color: rgba(247, 207, 114, 0.48); background: rgba(247, 207, 114, 0.11); }
.ark-mm-rank.tone-violet { color: #bca9ff; border-color: rgba(188, 169, 255, 0.44); background: rgba(188, 169, 255, 0.1); }
.ark-mm-rank.tone-teal { color: #6bddc8; border-color: rgba(107, 221, 200, 0.4); background: rgba(107, 221, 200, 0.1); }
.ark-mm-rank.tone-slate { color: #a6b8d4; border-color: rgba(166, 184, 212, 0.34); background: rgba(166, 184, 212, 0.08); }
.ark-mm-rank.auto { color: var(--ark-blue); border-color: var(--ark-blue-line); background: var(--ark-blue-soft); }
.ark-mm-main { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.ark-mm-row1 { display: flex; align-items: center; gap: 6px; min-width: 0; flex-wrap: nowrap; }
.ark-mm-name { display: inline-flex; align-items: center; gap: 4px; font-size: 13px; font-weight: 650; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ark-mm-checkmark { display: inline-flex; color: var(--ark-blue); flex: none; }
.ark-mm-tag {
  flex: none; display: inline-flex; align-items: center; height: 18px; padding: 0 6px; border-radius: 6px;
  background: var(--ark-bg-soft); color: var(--ark-text-2); font-size: 10px; font-weight: 500; white-space: nowrap;
}
.ark-mm-cap {
  flex: none; display: inline-flex; align-items: center; height: 18px; padding: 0 5px; border-radius: 6px;
  border: 1px solid var(--ark-line); color: var(--ark-text-3); font-size: 9.5px; font-weight: 600; white-space: nowrap;
}
.ark-mm-desc { font-size: 10.5px; color: var(--ark-text-3); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ark-mm-id { font-family: var(--ark-mono); font-size: 9.5px; color: var(--ark-text-3); opacity: 0.8; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ark-mm-price { flex: none; display: flex; flex-direction: column; align-items: flex-end; gap: 2px; margin-left: 2px; white-space: nowrap; }
.ark-mm-price strong { font-size: 12px; font-weight: 700; color: var(--ark-text); letter-spacing: -0.01em; }
.ark-mm-price small { font-size: 9.5px; color: var(--ark-text-3); }
.ark-mm-option[aria-selected="true"] .ark-mm-price strong { color: var(--ark-blue); }
.ark-mm-foot {
  flex: none; display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 8px 14px 10px;
  border-top: 1px solid var(--ark-line-soft); font-size: 10px; color: var(--ark-text-3); line-height: 1.45; flex-wrap: wrap;
}
.ark-mm-empty { padding: 20px 14px 16px; text-align: center; color: var(--ark-text-3); font-size: 12px; line-height: 1.7; }
.ark-mm-countrow { flex: none; display: flex; align-items: center; gap: 6px; padding: 8px 14px 4px; border-top: 1px solid var(--ark-line-soft); }
.ark-mm-countlabel { font-size: 11px; color: var(--ark-text-3); margin-right: 2px; }
.ark-mm-countopt { min-width: 46px; height: 26px; padding: 0 12px; border-radius: 999px; border: 1px solid transparent; background: transparent; color: var(--ark-text-2); font-size: 11.5px; cursor: pointer; }
.ark-mm-countopt:hover { background: var(--ark-hover); color: var(--ark-text); }
.ark-mm-countopt.is-on { background: var(--ark-blue-soft); color: var(--ark-blue); border-color: var(--ark-blue-line); }

.ark-addbtn {
  position: relative; display: inline-flex; align-items: center; justify-content: center; gap: 3px;
  min-width: 28px; height: 28px; padding: 0 7px; border-radius: 8px; border: 0;
  background: transparent; color: var(--ark-text-2); cursor: pointer; flex: none;
  transition: background 0.15s ease, color 0.15s ease;
}
.ark-addbtn:hover { background: var(--ark-hover); color: var(--ark-text); }
.ark-addbtn.has-refs { color: var(--ark-blue); }
.ark-addbtn[disabled] { opacity: 0.55; cursor: default; }
.ark-addcount {
  display: inline-flex; align-items: center; justify-content: center; min-width: 15px; height: 15px; padding: 0 3px;
  border-radius: 999px; background: var(--ark-blue); color: #fff; font-size: 10px; line-height: 1; font-weight: 650;
}

.ark-statuschip {
  display: inline-flex; align-items: center; gap: 5px; padding: 0 3px; height: 26px; max-width: 180px;
  font-size: 11.5px; color: var(--ark-text-3); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex: 0 1 auto;
}
.ark-statuschip .ark-dot { display: inline-block; width: 6px; height: 6px; border-radius: 50%; background: var(--ark-text-3); flex: none; opacity: 0.55; }
.ark-statuschip.is-on { color: var(--ark-text-2); }
.ark-statuschip.is-on .ark-dot { background: var(--ark-blue); opacity: 1; }
.ark-statuschip.is-busy { color: var(--ark-blue); }
.ark-statuschip.is-busy .ark-dot { background: var(--ark-blue); opacity: 1; animation: ark-pulse 1.1s ease-in-out infinite; }
.ark-statuschip.is-warn { color: var(--ark-warn); }
.ark-statuschip.is-warn .ark-dot { background: var(--ark-warn); opacity: 1; }
.ark-statuschip.is-err { color: var(--ark-danger); }
.ark-statuschip.is-err .ark-dot { background: var(--ark-danger); opacity: 1; }
.ark-cancel-btn {
  display: inline-flex; align-items: center; gap: 4px; height: 26px; padding: 0 8px;
  border: 0; border-radius: 8px; background: transparent;
  color: var(--ark-danger); font-size: 11.5px; font-weight: 550; white-space: nowrap; cursor: pointer; flex: none;
  transition: background 0.15s ease;
}
.ark-cancel-btn:hover { background: var(--ark-danger-soft); }
.ark-cancel-btn .ark-ico { color: var(--ark-danger); }
.ark-dock.is-refdrag { outline: 2px dashed var(--ark-blue); outline-offset: 3px; border-radius: 12px; }
.ark-dock.is-refdrag .ark-addbtn { border-color: var(--ark-blue); background: var(--ark-blue); color: #fff; }
.ark-dock.is-refdrag .ark-addbtn .ark-addcount { background: #fff; color: var(--ark-blue); }
.ark-statuschip.is-drop { color: var(--ark-blue); }
.ark-statuschip.is-drop .ark-dot { background: var(--ark-blue); opacity: 1; animation: ark-pulse 1.1s ease-in-out infinite; }
.ark-gear {
  display: inline-flex; align-items: center; justify-content: center; width: 30px; height: 30px; padding: 0;
  border: 1px solid transparent; border-radius: 999px; background: transparent; color: var(--ark-text-3); cursor: pointer; flex: none;
  transition: background 0.15s ease, color 0.15s ease;
}
.ark-gear:hover { background: var(--ark-hover); color: var(--ark-text); }

/* 重新生成：底栏入口只在有最近结果时可用；菜单浮层与模型菜单同源同层级 */
.ark-regen-btn {
  position: relative; display: inline-flex; align-items: center; gap: 4px; height: 28px; padding: 0 20px 0 7px;
  border: 0; border-radius: 8px; background: transparent; color: var(--ark-text-2);
  font-size: 12px; font-weight: 500; white-space: nowrap; cursor: pointer; flex: none;
  transition: background 0.15s ease, color 0.15s ease;
}
.ark-regen-btn:hover:not(:disabled) { background: var(--ark-hover); color: var(--ark-text); }
.ark-regen-btn:disabled { opacity: 0.45; cursor: default; }
.ark-regen-btn .ark-ico { color: var(--ark-blue); }
.ark-regen-btn.is-open, .ark-regen-btn[aria-expanded="true"] { outline: none; background: var(--ark-hover); color: var(--ark-text); }
.ark-regen-chev { position: absolute; right: 7px; top: 50%; transform: translateY(-50%); color: var(--ark-text-3); pointer-events: none; display: inline-flex; transition: transform 0.16s ease; }
.ark-regen-btn.is-open .ark-regen-chev { transform: translateY(-50%) rotate(180deg); }

/* ---- 嵌入 composer 工具行（conversation.input.left、自动审查旁边）时的紧凑布局 ---- */
:host([data-ark-inline]) .ark-dock { gap: 0; }
:host([data-ark-inline]) .ark-dock-label { display: none; }
:host([data-ark-inline]) .ark-dock-toggle { height: 28px; padding: 0; gap: 0; }
:host([data-ark-inline]) .ark-model-btn { max-width: 160px; padding: 0 13px 0 2px; font-size: 11px; }
:host([data-ark-inline]) .ark-model-chev { right: 2px; }
:host([data-ark-inline]) .ark-model-chev svg { width: 10px; height: 10px; }
:host([data-ark-inline]) .ark-model-rank { display: none; }
:host([data-ark-inline]) .ark-addbtn { padding: 0; min-width: 24px; width: 24px; }
:host([data-ark-inline]) .ark-regen-btn { font-size: 11.5px; }
:host([data-ark-inline]) .ark-gear { width: 22px; height: 28px; }
:host([data-ark-inline]) .ark-dock-collapse { width: 16px; }
:host([data-ark-inline]) .ark-statuschip { height: 24px; font-size: 11px; }
/* 空闲时的「已开启/已关闭」不再重复显示——开关本身就表达了状态；只保留生成中/异常/拖图提示。 */
:host([data-ark-inline]) .ark-statuschip.is-on,
:host([data-ark-inline]) .ark-statuschip:not(.is-busy):not(.is-warn):not(.is-err):not(.is-drop) { display: none; }
/* 生成中 / 拖图提示占宽度：把禁用状态的模型与重新生成先收起来，保证同一行不换行。 */
:host([data-ark-inline]) .ark-dock.is-busy .ark-model-wrap,
:host([data-ark-inline]) .ark-dock.is-busy .ark-regen-btn,
:host([data-ark-inline]) .ark-dock.is-refdrag .ark-model-wrap,
:host([data-ark-inline]) .ark-dock.is-refdrag .ark-regen-btn { display: none; }

.ark-regen-menu .ark-mm-body { padding: 2px 7px 8px; }
.ark-regen-prev { margin: 2px 7px 8px; padding: 9px 10px; border: 1px solid var(--ark-line-soft); border-radius: 11px; background: var(--ark-bg-soft); }
.ark-regen-prev-cap { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 4px; font-size: 10.5px; color: var(--ark-text-3); white-space: nowrap; overflow: hidden; }
.ark-regen-prev-cap span:last-child { overflow: hidden; text-overflow: ellipsis; }
.ark-regen-prev-prompt { margin: 0; font-size: 12px; line-height: 1.5; color: var(--ark-text); word-break: break-word; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }
.ark-regen-badge { display: inline-flex; align-items: center; height: 15px; padding: 0 5px; margin-left: 5px; border-radius: 999px; font-style: normal; font-size: 9.5px; font-weight: 650; line-height: 1; letter-spacing: 0.2px; vertical-align: 1px; white-space: nowrap; flex: none; }
.ark-regen-badge.is-ok { color: var(--ark-ok); background: var(--ark-ok-soft); }
.ark-regen-badge.is-fail { color: var(--ark-danger); background: var(--ark-danger-soft); }
.ark-regen-badge.is-cancel { color: var(--ark-text-2); background: var(--ark-bg); border: 1px solid var(--ark-line); }
.ark-regen-badge.is-busy { color: var(--ark-blue); background: var(--ark-blue-soft); }
.ark-regen-why { margin: 5px 0 0; font-size: 10.5px; line-height: 1.5; color: var(--ark-text-3); word-break: break-word; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }
.ark-regen-why.is-fail { color: var(--ark-danger); }
.ark-regen-option {
  width: 100%; display: flex; align-items: center; gap: 10px; padding: 8px; margin: 0 0 3px;
  border: 1px solid transparent; border-radius: 11px; background: transparent; color: inherit; text-align: left;
  font: inherit; line-height: 1.25; cursor: pointer; transition: background 0.12s ease, border-color 0.12s ease;
}
.ark-regen-option:hover { background: var(--ark-hover); }
.ark-regen-option:focus-visible { outline: none; background: var(--ark-hover); border-color: var(--ark-blue-line); }
.ark-regen-option.primary { background: linear-gradient(90deg, rgba(77, 127, 255, 0.11), rgba(77, 127, 255, 0.02)); border-color: var(--ark-line-soft); }
.ark-regen-option.primary:hover { background: rgba(77, 127, 255, 0.14); border-color: var(--ark-blue-line); }
.ark-regen-option[disabled] { opacity: 0.45; cursor: default; }
.ark-regen-ic {
  flex: none; display: inline-flex; align-items: center; justify-content: center; width: 30px; height: 30px;
  border-radius: 9px; border: 1px solid var(--ark-line); background: var(--ark-bg); color: var(--ark-text-2);
}
.ark-regen-option.primary .ark-regen-ic { color: var(--ark-blue); border-color: var(--ark-blue-line); background: var(--ark-blue-soft); }
.ark-regen-main { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.ark-regen-name { font-size: 12.5px; font-weight: 650; color: var(--ark-text); }
.ark-regen-desc { font-size: 10.5px; line-height: 1.45; color: var(--ark-text-3); }
.ark-regen-arrow { flex: none; display: inline-flex; color: var(--ark-text-3); transform: rotate(-90deg); }
.ark-regen-back {
  flex: none; display: inline-flex; align-items: center; gap: 3px; height: 24px; padding: 0 7px;
  border: 1px solid var(--ark-line); border-radius: 7px; background: var(--ark-bg); color: var(--ark-text-2);
  font-size: 10.5px; cursor: pointer;
}
.ark-regen-back:hover { background: var(--ark-hover); color: var(--ark-text); }
.ark-regen-back .ark-ico { transform: rotate(90deg); }
.ark-regen-model .ark-mm-rank { width: 30px; height: 34px; border-radius: 9px; }
.ark-regen-model .ark-mm-rank b { font-size: 12px; }
.ark-regen-model .ark-mm-rank small { font-size: 8px; margin-top: 2px; }
.ark-regen-empty { padding: 14px 14px 16px; text-align: center; color: var(--ark-text-3); font-size: 12px; line-height: 1.7; }
@media (max-width: 760px) {
  .ark-statuschip { display: none; }
  .ark-cancel-btn { display: none; }
  .ark-model-btn { max-width: 168px; }
  .ark-dock-label { display: none; }
  .ark-dock-toggle { padding: 0 7px; }
  .ark-regen-label { display: none; }
  .ark-regen-btn { padding: 0 8px; }
  .ark-regen-chev { display: none; }
}

/* --------------------------- Overlay / modal 通用 --------------------------- */
.ark-overlay-root { position: fixed; inset: 0; pointer-events: none; z-index: 2147482000; }
.ark-fixed-scope { position: fixed; inset: 0; pointer-events: none; z-index: 2147482000; }
.ark-backdrop {
  position: fixed; inset: 0; display: flex; align-items: center; justify-content: center; padding: 26px;
  background: rgba(13, 18, 28, 0.42); backdrop-filter: blur(3px); -webkit-backdrop-filter: blur(3px);
  pointer-events: auto; animation: ark-fade-in 0.15s ease-out;
}
.ark-overlay-scope .ark-backdrop {
  background: rgba(5, 8, 13, 0.68); backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px);
}
.ark-overlay-scope .ark-modal { isolation: isolate; }
.ark-modal {
  width: min(700px, 100%); max-height: min(88vh, 840px); display: flex; flex-direction: column; overflow: hidden;
  background: var(--ark-bg); border: 1px solid var(--ark-line); border-radius: 20px; box-shadow: var(--ark-shadow);
  animation: ark-rise-in 0.18s cubic-bezier(0.2, 0.8, 0.2, 1);
}
.ark-modal-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; padding: 18px 20px 12px; flex: none; }
.ark-modal-title { font-size: 16px; font-weight: 650; letter-spacing: 0.01em; margin: 0; display: flex; align-items: center; gap: 8px; }
.ark-modal-sub { margin: 4px 0 0; font-size: 12px; color: var(--ark-text-3); line-height: 1.55; }
.ark-modal-body { flex: 1 1 auto; overflow-y: auto; padding: 4px 20px 16px; scrollbar-width: thin; }
.ark-modal-foot { flex: none; display: flex; align-items: center; justify-content: flex-end; gap: 8px; padding: 12px 20px 16px; border-top: 1px solid var(--ark-line-soft); background: var(--ark-bg); }

.ark-iconbtn {
  display: inline-flex; align-items: center; justify-content: center; width: 30px; height: 30px; padding: 0; flex: none;
  border: 1px solid transparent; border-radius: 9px; background: transparent; color: var(--ark-text-2); cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease;
}
.ark-iconbtn:hover { background: var(--ark-hover); color: var(--ark-text); }
.ark-iconbtn:disabled { opacity: 0.45; cursor: default; }
.ark-iconbtn.sm { width: 26px; height: 26px; border-radius: 8px; }

.ark-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: 34px; padding: 0 15px;
  border: 1px solid var(--ark-line); border-radius: 10px; background: var(--ark-bg); color: var(--ark-text);
  font-size: 12.5px; font-weight: 550; white-space: nowrap; cursor: pointer; flex: none;
  transition: background 0.15s ease, border-color 0.15s ease, opacity 0.15s ease, transform 0.08s ease;
}
.ark-btn:hover { background: var(--ark-hover); }
.ark-btn:active { transform: translateY(1px); }
.ark-btn:disabled { opacity: 0.5; cursor: default; transform: none; }
.ark-btn.primary { background: var(--dsw-alias-brand-primary, #252a33); color: var(--dsw-alias-label-primary-inverted, #fff); border-color: transparent; }
.ark-btn.primary:hover { opacity: 0.9; background: var(--dsw-alias-brand-primary, #252a33); }
.ark-btn.blue { background: var(--ark-blue); color: #fff; border-color: transparent; }
.ark-btn.blue:hover { filter: brightness(0.95); background: var(--ark-blue); }
.ark-btn.danger { color: var(--ark-danger); }
.ark-btn.danger:hover { background: var(--ark-danger-soft); }
.ark-btn.ghost { border-color: transparent; background: transparent; color: var(--ark-text-2); }
.ark-btn.ghost:hover { background: var(--ark-hover); color: var(--ark-text); }
.ark-btn.sm { height: 29px; padding: 0 10px; border-radius: 9px; font-size: 12px; }

/* --------------------------------- 参考图小窗 -------------------------------- */
.ark-refwin {
  position: fixed; pointer-events: auto; z-index: 2147482020; display: flex; flex-direction: column; overflow: hidden;
  width: min(440px, calc(100vw - 24px)); max-height: min(70vh, 660px);
  right: 24px; bottom: 156px;
  background: var(--ark-bg); border: 1px solid var(--ark-line); border-radius: 18px; box-shadow: var(--ark-shadow);
  animation: ark-pop-in 0.17s cubic-bezier(0.2, 0.8, 0.2, 1);
}
.ark-refwin-head { flex: none; display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; padding: 14px 14px 8px 17px; }
.ark-refwin-title { display: flex; align-items: center; gap: 7px; font-size: 14.5px; font-weight: 650; margin: 0; letter-spacing: 0.01em; }
.ark-refwin-sub { margin: 3px 0 0; font-size: 11.5px; color: var(--ark-text-3); line-height: 1.5; }
.ark-refwin-body { flex: 1 1 auto; min-height: 0; overflow-y: auto; padding: 4px 17px 12px; display: flex; flex-direction: column; gap: 11px; scrollbar-width: thin; }
.ark-refwin-foot { flex: none; display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 10px 17px 13px; border-top: 1px solid var(--ark-line-soft); }
.ark-refwin-foot .ark-foot-hint { font-size: 11px; color: var(--ark-text-3); line-height: 1.45; min-width: 0; }
.ark-refwin-foot .ark-foot-actions { display: flex; gap: 6px; flex: none; }
.ark-count-cyan { display: inline-flex; align-items: center; height: 19px; padding: 0 7px; border-radius: 999px; background: var(--ark-blue-soft); color: var(--ark-blue); font-size: 11px; font-weight: 650; }

.ark-prompt-box {
  border: 1px solid var(--ark-line-soft); border-radius: 11px; padding: 8px 10px; background: var(--ark-bg-soft);
  font-size: 12px; line-height: 1.55; color: var(--ark-text); white-space: pre-wrap; word-break: break-word; max-height: 68px; overflow: auto;
}
.ark-prompt-box.empty { color: var(--ark-text-3); font-style: normal; }
.ark-prompt-label { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 4px; font-size: 11.5px; color: var(--ark-text-3); }

.ark-dropzone {
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4px; text-align: center;
  border: 1.5px dashed var(--ark-line-strong); border-radius: 14px; padding: 15px 12px 13px; cursor: pointer;
  background: transparent; color: var(--ark-text-2); transition: border-color 0.15s ease, background 0.15s ease;
  font-size: 12px; line-height: 1.5; user-select: none;
}
.ark-dropzone:hover, .ark-dropzone.is-drag { border-color: var(--ark-blue); background: var(--ark-blue-soft); color: var(--ark-text); }
.ark-dropzone.is-full, .ark-dropzone.is-busy { cursor: default; opacity: 0.72; }
.ark-dropzone.is-full:hover { border-color: var(--ark-line-strong); background: transparent; color: var(--ark-text-2); }
.ark-dropzone .ark-dz-ico { display: inline-flex; align-items: center; justify-content: center; width: 30px; height: 30px; border-radius: 50%; background: var(--ark-blue-soft); color: var(--ark-blue); margin-bottom: 2px; }
.ark-dropzone .ark-dz-title { font-weight: 550; color: var(--ark-text); }
.ark-dropzone .ark-dz-sub { font-size: 11px; color: var(--ark-text-3); }
.ark-dropzone.is-compact { flex-direction: row; padding: 8px 11px; gap: 7px; }
.ark-dropzone.is-compact .ark-dz-ico { width: 22px; height: 22px; margin: 0; }
.ark-dropzone.is-compact .ark-dz-sub { display: none; }

.ark-ref-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 9px; }
.ark-ref-card { position: relative; border: 1px solid var(--ark-line); border-radius: 12px; overflow: hidden; background: var(--ark-bg-soft); min-width: 0; }
.ark-ref-thumb { display: block; width: 100%; height: 96px; padding: 0; border: 0; background: transparent; cursor: zoom-in; overflow: hidden; }
.ark-ref-thumb img { display: block; width: 100%; height: 100%; object-fit: cover; background: rgba(127, 127, 127, 0.1); }
.ark-ref-remove {
  position: absolute; top: 5px; right: 5px; width: 23px; height: 23px; border-radius: 999px; border: 0; padding: 0;
  display: inline-flex; align-items: center; justify-content: center; cursor: pointer;
  background: rgba(16, 20, 28, 0.62); color: #fff; backdrop-filter: blur(6px);
  transition: background 0.15s ease;
}
.ark-ref-remove:hover { background: rgba(190, 45, 45, 0.92); }
.ark-ref-meta { display: flex; flex-direction: column; gap: 1px; padding: 6px 8px 7px; min-width: 0; }
.ark-ref-name { font-size: 11.5px; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ark-ref-dim { font-size: 10.5px; color: var(--ark-text-3); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

.ark-field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.ark-field-label { font-size: 12px; font-weight: 550; color: var(--ark-text); display: flex; align-items: center; gap: 6px; }
.ark-field-hint { font-size: 11px; color: var(--ark-text-3); line-height: 1.55; }
.ark-input, .ark-textarea {
  width: 100%; min-width: 0; border: 1px solid var(--ark-line); border-radius: 10px; background: var(--ark-bg-input);
  color: var(--ark-text); font-size: 12.5px; padding: 8px 10px; outline: none;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}
.ark-input { height: 34px; padding-top: 0; padding-bottom: 0; }
.ark-textarea { resize: vertical; line-height: 1.55; min-height: 58px; }
.ark-input::placeholder, .ark-textarea::placeholder { color: var(--ark-text-3); opacity: 0.8; }
.ark-input:hover, .ark-textarea:hover { border-color: var(--ark-line-strong); }
.ark-input:focus, .ark-textarea:focus { border-color: var(--ark-blue); box-shadow: 0 0 0 3px var(--ark-blue-soft); }
.ark-input[disabled], .ark-textarea[disabled] { opacity: 0.6; }
.ark-ref-note { font-size: 11px; color: var(--ark-text-3); line-height: 1.55; margin-top: 2px; }
.ark-vision-line { display: flex; align-items: flex-start; gap: 6px; padding: 7px 9px; border-radius: 9px; background: var(--ark-bg-soft); font-size: 11px; color: var(--ark-text-2); line-height: 1.5; }
.ark-vision-line .ark-ico { margin-top: 2px; color: var(--ark-blue); }
.ark-inline-error { display: flex; align-items: flex-start; gap: 6px; padding: 7px 9px; border-radius: 9px; background: var(--ark-danger-soft); color: var(--ark-danger); font-size: 11.5px; line-height: 1.5; word-break: break-word; }
.ark-inline-error .ark-ico { margin-top: 2px; flex: none; }

.ark-lightbox { position: fixed; inset: 0; z-index: 2147482040; pointer-events: auto; display: flex; align-items: center; justify-content: center; padding: 28px; background: rgba(7, 10, 16, 0.82); backdrop-filter: blur(5px); animation: ark-fade-in 0.13s ease-out; }
.ark-lightbox-img { display: block; max-width: min(92vw, 1200px); max-height: 84vh; border-radius: 12px; box-shadow: 0 24px 80px rgba(0, 0, 0, 0.5); background: #111; object-fit: contain; }
.ark-lightbox-close { position: absolute; top: 18px; right: 20px; width: 36px; height: 36px; border-radius: 999px; border: 1px solid rgba(255, 255, 255, 0.22); background: rgba(20, 24, 32, 0.68); color: #fff; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; }
.ark-lightbox-close:hover { background: rgba(50, 57, 70, 0.9); }
.ark-lightbox-cap { position: absolute; bottom: 18px; left: 50%; transform: translateX(-50%); color: rgba(255, 255, 255, 0.86); font-size: 12px; background: rgba(15, 19, 26, 0.66); padding: 5px 12px; border-radius: 999px; max-width: 80vw; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

/* ---------------------------------- Toast ---------------------------------- */
.ark-toast {
  position: fixed; top: 18px; left: 50%; transform: translateX(-50%); z-index: 2147482100; width: min(570px, calc(100vw - 28px));
  pointer-events: auto; display: flex; align-items: flex-start; gap: 10px; padding: 11px 11px 11px 13px;
  border: 1px solid var(--ark-line); border-radius: 14px; background: var(--ark-bg); color: var(--ark-text);
  box-shadow: 0 14px 44px rgba(15, 23, 42, 0.22), 0 2px 6px rgba(15, 23, 42, 0.06);
  animation: ark-rise-in 0.2s cubic-bezier(0.2, 0.8, 0.2, 1);
}
.ark-toast.accent-error { border-color: rgba(209, 67, 67, 0.36); }
.ark-toast.accent-success { border-color: rgba(29, 148, 101, 0.32); }
.ark-toast-icon { flex: none; width: 26px; height: 26px; border-radius: 999px; display: inline-flex; align-items: center; justify-content: center; margin-top: 1px; }
.ark-toast.accent-error .ark-toast-icon { background: var(--ark-danger-soft); color: var(--ark-danger); }
.ark-toast.accent-success .ark-toast-icon { background: var(--ark-ok-soft); color: var(--ark-ok); }
.ark-toast.accent-info .ark-toast-icon { background: var(--ark-blue-soft); color: var(--ark-blue); }
.ark-toast-body { flex: 1 1 auto; min-width: 0; padding-top: 1px; }
.ark-toast-title { font-size: 13px; font-weight: 650; line-height: 1.45; word-break: break-word; }
.ark-toast-msg { margin-top: 2px; font-size: 12px; line-height: 1.55; color: var(--ark-text-2); word-break: break-word; }
.ark-toast-hint { margin-top: 4px; font-size: 11.5px; line-height: 1.55; color: var(--ark-text-2); word-break: break-word; }
.ark-toast-actions { margin-top: 7px; display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.ark-toast-requestid { margin-top: 4px; font-size: 10.5px; line-height: 1.45; color: var(--ark-text-3); word-break: break-all; font-family: var(--ds-font-family-code, Consolas, monospace); }
.ark-toast-details { margin-top: 5px; font-size: 11px; color: var(--ark-text-3); }
.ark-toast-details summary { cursor: pointer; user-select: none; }
.ark-toast-details pre { margin: 5px 0 0; max-height: 120px; overflow: auto; white-space: pre-wrap; word-break: break-word; font-family: var(--ds-font-family-code, Consolas, monospace); font-size: 10.5px; line-height: 1.5; background: var(--ark-bg-soft); padding: 7px 8px; border-radius: 8px; }
.ark-toast-thumb { display: block; margin-top: 7px; max-width: 180px; max-height: 130px; border-radius: 9px; border: 1px solid var(--ark-line); }
.ark-toast-close { margin-top: -2px; margin-right: -2px; }

/* --------------------------------- 设置表单 -------------------------------- */
.ark-settings-section { margin: 0 0 10px; }
.ark-settings-card { border: 1px solid var(--ark-line); border-radius: 16px; background: var(--ark-bg-base); overflow: hidden; }
.ark-settings-card-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 14px; padding: 15px 17px 11px; }
.ark-settings-card-title { margin: 0; font-size: 14px; font-weight: 650; display: flex; align-items: center; gap: 7px; }
.ark-settings-badge { display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; border-radius: 8px; background: var(--ark-blue-soft); color: var(--ark-blue); }
.ark-settings-card-desc { margin: 4px 0 0; font-size: 11.5px; color: var(--ark-text-3); line-height: 1.55; }
.ark-settings-card-body { padding: 2px 17px 16px; }
.ark-settings-form { display: flex; flex-direction: column; gap: 13px; }
.ark-form-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 11px 12px; }
.ark-form-grid.cols-3 { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.ark-form-grid .span2 { grid-column: 1 / -1; }
.ark-form-subhead { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin: 5px 0 -3px; padding-top: 10px; border-top: 1px solid var(--ark-line-soft); }
.ark-form-subhead-title { font-size: 12.5px; font-weight: 650; color: var(--ark-text); }
.ark-form-note { font-size: 11px; color: var(--ark-text-3); line-height: 1.55; }
.ark-wish { margin: 6px 0 0; text-align: center; font-size: 11.5px; line-height: 1.5; color: var(--ark-text-3); letter-spacing: 0.02em; }
.ark-mgr { margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--ark-line-soft); }
.ark-mgr-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.ark-mgr-stats { margin: 4px 0 8px; font-size: 11px; line-height: 1.6; color: var(--ark-text-3); }
.ark-mgr-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-bottom: 4px; }
.ark-mgr-keep { width: 56px; height: 26px; padding: 0 6px; border: 1px solid var(--ark-line); border-radius: 8px; background: var(--ark-bg-input); color: var(--ark-text); font-size: 11.5px; }
.ark-mgr-fb { margin: 4px 0 0; font-size: 11px; line-height: 1.5; color: var(--ark-text-2); }
.ark-mgr-fb.err { color: var(--ark-danger); }
.ark-mgr-fb.ok { color: var(--ark-ok); }
.ark-mgr-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)); gap: 8px; margin-top: 8px; }
.ark-mgr-item { position: relative; border: 1px solid var(--ark-line-soft); border-radius: 10px; background: var(--ark-bg-soft); overflow: hidden; }
.ark-mgr-thumb { display: block; width: 100%; height: 76px; object-fit: cover; background: var(--ark-bg-soft); }
.ark-mgr-del { position: absolute; top: 4px; right: 4px; width: 22px; height: 22px; border-radius: 999px; border: 1px solid var(--ark-line); background: var(--ark-bg); color: var(--ark-text-2); font-size: 12px; line-height: 1; cursor: pointer; padding: 0; }
.ark-mgr-del:hover { color: var(--ark-danger); border-color: var(--ark-danger); }
.ark-mgr-cap { padding: 4px 6px; font-size: 10.5px; color: var(--ark-text-3); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ark-mgr-more { margin: 6px 0 0; font-size: 11px; color: var(--ark-text-3); }
.ark-mgr-searchrow { display: flex; align-items: center; gap: 6px; margin: 0 0 6px; }
.ark-mgr-search { flex: 1; min-width: 0; height: 30px; padding: 0 8px; font-size: 11.5px; }
.ark-mgr-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 6px; }
.ark-mgr-foot .ark-mgr-more { margin: 0; }
.ark-form-inline { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.ark-password-wrap { position: relative; }
.ark-password-wrap .ark-input { padding-right: 62px; }
.ark-password-toggle { position: absolute; right: 5px; top: 50%; transform: translateY(-50%); height: 25px; padding: 0 8px; border: 0; border-radius: 7px; background: transparent; color: var(--ark-text-3); font-size: 11px; cursor: pointer; }
.ark-password-toggle:hover { background: var(--ark-hover); color: var(--ark-text); }
.ark-check { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--ark-text); cursor: pointer; user-select: none; }
.ark-check input { width: 15px; height: 15px; accent-color: var(--ark-blue); margin: 0; }
.ark-resolved-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
.ark-resolved-card { border: 1px solid var(--ark-line-soft); border-radius: 10px; background: var(--ark-bg-soft); padding: 7px 9px; min-width: 0; }
.ark-resolved-label { font-size: 10.5px; color: var(--ark-text-3); display: flex; align-items: center; gap: 4px; }
.ark-resolved-value { margin-top: 2px; font-size: 11.5px; line-height: 1.45; word-break: keep-all; overflow-wrap: anywhere; color: var(--ark-text); }
.ark-settings-feedback { display: flex; align-items: flex-start; gap: 7px; padding: 8px 10px; border-radius: 10px; font-size: 12px; line-height: 1.55; word-break: break-word; }
.ark-settings-feedback.ok { background: var(--ark-ok-soft); color: var(--ark-ok); }
.ark-settings-feedback.err { background: var(--ark-danger-soft); color: var(--ark-danger); }
.ark-settings-feedback.info { background: var(--ark-blue-soft); color: var(--ark-blue); }
.ark-settings-feedback .ark-ico { margin-top: 2px; flex: none; }
.ark-settings-feedback-body { min-width: 0; }
.ark-settings-feedback-hint { opacity: 0.88; font-size: 11px; margin-top: 2px; }
.ark-guide {
  display: flex; flex-direction: column; gap: 7px; padding: 11px 13px;
  border: 1px solid var(--ark-blue-line); border-radius: 10px; background: rgba(61, 109, 242, 0.07);
}
.ark-guide-step { display: flex; align-items: flex-start; gap: 8px; font-size: 12.5px; color: var(--ark-text-2); line-height: 1.55; }
.ark-guide-step b {
  display: inline-flex; align-items: center; justify-content: center; width: 18px; height: 18px; flex: none;
  margin-top: 1px; border-radius: 50%; background: var(--ark-blue); color: #fff; font-size: 11px; font-weight: 700;
}
.ark-settings-actions { display: flex; align-items: center; justify-content: flex-end; gap: 8px; flex-wrap: wrap; padding-top: 4px; }
.ark-settings-actions .ark-spacer { flex: 1 1 auto; }
.ark-loadstate { display: flex; align-items: center; gap: 8px; padding: 12px 2px; color: var(--ark-text-3); font-size: 12px; }
.ark-settings-empty { display: flex; flex-direction: column; align-items: center; gap: 7px; padding: 16px 8px; text-align: center; color: var(--ark-text-3); font-size: 12px; }

@media (max-width: 720px) {
  .ark-form-grid, .ark-form-grid.cols-3, .ark-resolved-grid { grid-template-columns: 1fr; }
  .ark-refwin { right: 12px; }
  .ark-modal-head { padding: 15px 15px 10px; }
  .ark-modal-body { padding: 4px 15px 12px; }
  .ark-modal-foot { padding: 10px 15px 13px; }
  .ark-backdrop { padding: 12px; }
}
@media (prefers-reduced-motion: reduce) {
  .ark-scope *, .ark-scope *::before, .ark-scope *::after { animation-duration: 0.001ms !important; transition-duration: 0.001ms !important; }
}

/* ===================== 0.5.0 UI 精修 ===================== */
/* 设置弹窗：稍宽的内容列 + 分段标签（模型与连接 / 结果与空间） */
.ark-modal { width: min(740px, 100%); }
.ark-modal-head { padding: 20px 22px 10px; }
.ark-modal-title { font-size: 17px; letter-spacing: -0.01em; }
.ark-modal-sub { margin-top: 4px; }
.ark-modal-body { padding: 2px 22px 16px; }
.ark-modal-foot { padding: 12px 22px 15px; }
.ark-tabs { display: flex; gap: 3px; padding: 3px; margin: 6px 0 14px; border: 1px solid var(--ark-line-soft); border-radius: 12px; background: var(--ark-bg-soft); }
.ark-tab { flex: 1 1 0; display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: 33px; padding: 0 12px; border: 0; border-radius: 9px; background: transparent; color: var(--ark-text-2); font-size: 12.5px; font-weight: 550; line-height: 1; cursor: pointer; white-space: nowrap; transition: background 0.15s ease, color 0.15s ease, box-shadow 0.15s ease; }
.ark-tab:hover { color: var(--ark-text); background: var(--ark-hover); }
.ark-tab.is-active { color: var(--ark-text); background: var(--ark-bg); box-shadow: 0 1px 3px rgba(15, 23, 42, 0.16), 0 0 0 1px var(--ark-line-soft); }
.ark-tab .ark-ico { display: inline-flex; color: var(--ark-text-3); transition: color 0.15s ease; }
.ark-tab.is-active .ark-ico { color: var(--ark-blue); }
.ark-tab:focus-visible { outline: none; box-shadow: 0 0 0 2px var(--ark-blue-soft); }
.ark-tab.is-active:focus-visible { box-shadow: 0 1px 3px rgba(15, 23, 42, 0.16), 0 0 0 1px var(--ark-line-soft), 0 0 0 3px var(--ark-blue-soft); }
.ark-tabpane { display: flex; flex-direction: column; gap: 13px; }
.ark-tabpane .ark-settings-actions { margin-top: 2px; }

/* 结果与空间：统计卡 / 搜索框 / 工具行 / 网格 */
.ark-mgr { display: flex; flex-direction: column; }
.ark-mgr-head { margin-bottom: 4px; }
.ark-mgr-stats-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; margin: 8px 0 11px; }
.ark-stat { min-width: 0; padding: 9px 12px 10px; border: 1px solid var(--ark-line-soft); border-radius: 12px; background: var(--ark-bg-soft); }
.ark-stat-label { display: flex; align-items: center; gap: 4px; font-size: 10.5px; color: var(--ark-text-3); letter-spacing: 0.01em; }
.ark-stat-num { margin-top: 2px; font-size: 19px; font-weight: 700; line-height: 1.2; letter-spacing: -0.01em; color: var(--ark-text); font-variant-numeric: tabular-nums; }
.ark-stat-num small { margin-left: 3px; font-size: 11px; font-weight: 500; color: var(--ark-text-3); }
.ark-stat-sub { margin-top: 1px; font-size: 10.5px; color: var(--ark-text-3); font-variant-numeric: tabular-nums; }
.ark-mgr-searchrow { gap: 8px; margin: 0 0 8px; }
.ark-mgr-searchwrap { position: relative; flex: 1 1 auto; min-width: 0; display: flex; align-items: center; }
.ark-mgr-searchwrap .ark-search-ico { position: absolute; left: 10px; top: 50%; transform: translateY(-50%); display: inline-flex; color: var(--ark-text-3); pointer-events: none; }
.ark-mgr-searchwrap .ark-mgr-search { flex: 1; min-width: 0; height: 33px; padding: 0 30px; font-size: 12px; }
.ark-mgr-searchwrap .ark-mgr-search::-webkit-search-cancel-button { -webkit-appearance: none; appearance: none; display: none; }
.ark-mgr-clear { position: absolute; right: 4px; top: 50%; transform: translateY(-50%); width: 24px; height: 24px; display: inline-flex; align-items: center; justify-content: center; border: 0; border-radius: 50%; background: transparent; color: var(--ark-text-3); cursor: pointer; }
.ark-mgr-clear:hover { background: var(--ark-hover); color: var(--ark-text); }
.ark-mgr-match { flex: none; padding: 0 2px; font-size: 11px; color: var(--ark-text-3); white-space: nowrap; font-variant-numeric: tabular-nums; }
.ark-mgr-row { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; margin: 0 0 10px; padding-top: 10px; border-top: 1px dashed var(--ark-line-soft); }
.ark-mgr-sep { flex: 1 1 auto; }
.ark-mgr-keep { width: 58px; height: 29px; padding: 0 8px; border: 1px solid var(--ark-line); border-radius: 8px; background: var(--ark-bg); color: var(--ark-text); font-size: 12px; font-variant-numeric: tabular-nums; outline: none; }
.ark-mgr-keep:focus-visible { border-color: var(--ark-blue); box-shadow: 0 0 0 2px var(--ark-blue-soft); }
.ark-mgr-grid { gap: 10px; margin-top: 2px; grid-template-columns: repeat(auto-fill, minmax(128px, 1fr)); }
.ark-mgr-item { position: relative; border: 1px solid var(--ark-line-soft); border-radius: 12px; background: var(--ark-bg-soft); transition: transform 0.15s ease, box-shadow 0.15s ease, border-color 0.15s ease; }
.ark-mgr-item:hover { transform: translateY(-1px); border-color: var(--ark-line); box-shadow: 0 6px 16px rgba(15, 23, 42, 0.16); }
.ark-mgr-thumb { height: auto; aspect-ratio: 4 / 3; }
.ark-mgr-del { top: 6px; right: 6px; width: 24px; height: 24px; display: inline-flex; align-items: center; justify-content: center; padding: 0; border: 0; border-radius: 50%; background: rgba(14, 18, 26, 0.58); color: #fff; line-height: 1; -webkit-backdrop-filter: blur(6px); backdrop-filter: blur(6px); opacity: 0.86; transition: opacity 0.15s ease, background 0.15s ease; }
.ark-mgr-item:hover .ark-mgr-del, .ark-mgr-del:focus-visible { opacity: 1; }
.ark-mgr-del:hover { background: rgba(196, 48, 48, 0.94); color: #fff; border-color: transparent; }
.ark-mgr-cap { padding: 6px 8px 7px; font-size: 11px; color: var(--ark-text-2); }
.ark-mgr-count { position: absolute; left: 6px; top: 6px; display: inline-flex; align-items: center; height: 20px; padding: 0 7px; border-radius: 999px; background: rgba(14, 18, 26, 0.62); color: #fff; font-size: 10.5px; font-weight: 600; -webkit-backdrop-filter: blur(6px); backdrop-filter: blur(6px); }
.ark-mgr-empty { display: flex; flex-direction: column; align-items: center; gap: 4px; margin-top: 2px; padding: 24px 14px 22px; border: 1px dashed var(--ark-line); border-radius: 14px; text-align: center; color: var(--ark-text-3); font-size: 11.5px; line-height: 1.6; }
.ark-mgr-empty .ark-ico { display: inline-flex; margin-bottom: 3px; color: var(--ark-text-3); opacity: 0.85; }
.ark-mgr-empty strong { color: var(--ark-text-2); font-size: 12.5px; font-weight: 600; }
.ark-linkbtn { border: 0; background: transparent; padding: 0; color: var(--ark-blue); font: inherit; cursor: pointer; text-decoration: underline; text-underline-offset: 2px; }
.ark-linkbtn:hover { color: var(--ark-text); }
.ark-mgr-foot { margin-top: 10px; padding-top: 9px; border-top: 1px dashed var(--ark-line-soft); }
.ark-mgr-fb { margin: 0 0 8px; }

/* 参考图小窗：标题图标胶囊 */
.ark-refwin-badge { display: inline-flex; align-items: center; justify-content: center; width: 26px; height: 26px; flex: none; border-radius: 8px; background: var(--ark-blue-soft); color: var(--ark-blue); }

/* 0.6.0：内嵌确认框（把 window.confirm 换成插件自己的浮层，跟主题走、Esc 取消、默认焦点在「取消」） */
.ark-confirm-backdrop { position: fixed; inset: 0; z-index: 2147482120; display: flex; align-items: center; justify-content: center; padding: 22px; background: rgba(5, 8, 13, 0.56); -webkit-backdrop-filter: blur(5px); backdrop-filter: blur(5px); pointer-events: auto; animation: ark-fade-in 0.14s ease-out; }
.ark-confirm { width: min(404px, 100%); padding: 18px 20px 16px; border: 1px solid var(--ark-line); border-radius: 16px; background: var(--ark-bg); box-shadow: var(--ark-shadow); animation: ark-rise-in 0.16s cubic-bezier(0.2, 0.8, 0.2, 1); }
.ark-confirm-head { display: flex; align-items: center; gap: 9px; }
.ark-confirm-ico { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; flex: none; border-radius: 9px; background: var(--ark-danger-soft); color: var(--ark-danger); }
.ark-confirm-title { font-size: 14px; font-weight: 650; color: var(--ark-text); letter-spacing: 0.01em; }
.ark-confirm-text { margin: 10px 0 15px; font-size: 12.5px; line-height: 1.72; color: var(--ark-text-2); white-space: pre-line; word-break: break-word; }
.ark-confirm-actions { display: flex; justify-content: flex-end; gap: 8px; }
.ark-confirm-actions .ark-btn { min-width: 76px; }
.ark-confirm-actions .ark-btn.danger { border-color: color-mix(in srgb, var(--ark-danger) 42%, var(--ark-line)); background: var(--ark-danger-soft); color: var(--ark-danger); font-weight: 600; }
.ark-confirm-actions .ark-btn.danger:hover { background: color-mix(in srgb, var(--ark-danger) 22%, transparent); }
.ark-confirm-actions .ark-btn:focus-visible { outline: none; box-shadow: 0 0 0 2px var(--ark-blue-soft); }

@media (max-width: 720px) {
  .ark-modal-head { padding: 15px 16px 8px; }
  .ark-modal-body { padding: 2px 16px 12px; }
  .ark-modal-foot { padding: 10px 16px 13px; }
  .ark-mgr-stats-grid { gap: 6px; }
  .ark-stat { padding: 8px 9px 9px; }
  .ark-stat-num { font-size: 17px; }
}
`;

      /* ======================================================================
       * Shadow DOM 挂载 / Dock 锚定 / 发送拦截 / 生成流程
       * ==================================================================== */

      var mounted = {
        dockHost: null,
        dockMount: null,
        overlayHost: null,
        overlayMount: null,
        overlayRoot: null,
        overlayShadowRoot: null,
        modelMenuMount: null,
        reanchorTimer: null,
        started: false
      };
      var latestDock = null;
      var pluginCtx = null;
      var liveDock = { text: '', sessionId: null };
      var liveDraftListeners = new Set();
      var shadowHostSeq = 0;
      var themeSync = { timer: null, observer: null };

      function publishLiveDraft(text, sessionId) {
        var t = String(text || '');
        var sid = sessionId || null;
        if (liveDock.text === t && liveDock.sessionId === sid) return;
        liveDock = { text: t, sessionId: sid };
        liveDraftListeners.forEach(function (fn) {
          try { fn(); } catch (e) { /* ignore */ }
        });
      }

      function useLiveDraft() {
        var pair = useState(0);
        var bump = pair[1];
        useEffect(function () {
          var fn = function () { bump(function (n) { return n + 1; }); };
          liveDraftListeners.add(fn);
          return function () { liveDraftListeners.delete(fn); };
        }, []);
        return liveDock;
      }

      function createShadowHost(kind) {
        shadowHostSeq += 1;
        var host = document.createElement('div');
        host.setAttribute('data-dsh-ark-ui', '1');
        host.setAttribute('data-ark-shadow', kind + '-' + shadowHostSeq);
        host.style.cssText = kind === 'overlay'
          ? 'all: initial; position: fixed !important; inset: 0 !important; display: block !important; width: 0 !important; height: 0 !important; pointer-events: none !important; z-index: 2147482000 !important;'
          : 'all: initial; display: inline-flex; align-items: center; max-width: 100%; vertical-align: middle;';
        if (kind === 'overlay') host.setAttribute('data-ark-overlay', '');
        else host.setAttribute('data-ark-dock', '');

        var root = host.attachShadow({ mode: 'open' });
        var style = document.createElement('style');
        style.textContent = CSS;
        root.appendChild(style);
        var mount = document.createElement('div');
        mount.className = 'ark-scope';
        mount.setAttribute('data-ark-scope', '');
        root.appendChild(mount);
        return { host: host, root: root, mount: mount };
      }

      function ensureDockHost() {
        if (mounted.dockHost) return mounted;
        var made = createShadowHost('dock');
        mounted.dockHost = made.host;
        mounted.dockMount = made.mount;
        return mounted;
      }

      function ensureOverlayHost() {
        if (mounted.overlayHost && mounted.overlayHost.isConnected) return mounted;
        // 旧宿主被 DSH 重渲染摘掉时，先卸载旧 React 树，否则它的 window 级监听会残留。
        if (mounted.overlayRoot) {
          try { mounted.overlayRoot.unmount(); } catch (e) { /* ignore */ }
          mounted.overlayRoot = null;
        }
        var made = createShadowHost('overlay');
        made.mount.classList.add('ark-overlay-scope');
        document.body.appendChild(made.host);
        mounted.overlayHost = made.host;
        mounted.overlayMount = made.mount;
        mounted.overlayShadowRoot = made.root;
        mounted.modelMenuMount = null;
        mounted.overlayRoot = ReactDOMClient.createRoot(made.mount);
        mounted.overlayRoot.render(h(OverlayApp));
        return mounted;
      }

      function ensureModelMenuMount() {
        ensureOverlayHost();
        if (mounted.modelMenuMount && mounted.modelMenuMount.isConnected) return mounted.modelMenuMount;
        var el = document.createElement('div');
        el.className = 'ark-scope ark-overlay-scope';
        el.setAttribute('data-ark-model-menu-root', '1');
        mounted.overlayShadowRoot.appendChild(el);
        mounted.modelMenuMount = el;
        return el;
      }

      function rectVisible(el) {
        if (!el || !el.getBoundingClientRect) return false;
        var r = el.getBoundingClientRect();
        return r.width > 1 && r.height > 1 && r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth;
      }

      function findActiveComposerCard() {
        var cards = document.querySelectorAll('[data-composer-card]');
        var best = null;
        var bestTop = -Infinity;
        for (var i = 0; i < cards.length; i++) {
          var card = cards[i];
          if (!rectVisible(card)) continue;
          if (!card.querySelector('[contenteditable="true"]')) continue;
          var r = card.getBoundingClientRect();
          // 优先底部、面积较大（真正的对话输入框）的 composer。
          var score = r.top + Math.min(60, r.height);
          if (score >= bestTop) { bestTop = score; best = card; }
        }
        return best;
      }

      function findDockForCard(card) {
        if (!card) return null;
        var p = card.parentElement;
        for (var depth = 0; depth < 6 && p; depth++, p = p.parentElement) {
          var docks = p.querySelectorAll('[data-composer-dock]');
          for (var i = 0; i < docks.length; i++) {
            if (mounted.dockHost && docks[i].contains(mounted.dockHost)) return docks[i];
          }
          for (var j = 0; j < docks.length; j++) {
            if (docks[j].closest('[data-composer-card]') === card) continue;
            if (rectVisible(docks[j])) return docks[j];
          }
        }
        return null;
      }

      function ensureDockAnchor() {
        if (!mounted.dockHost) ensureDockHost();
        // 已稳定挂在锚点后面时直接返回：避免每次定时 tick 都全量扫 composer + 强制布局。
        if (mounted.dockHost.isConnected && mounted.dockHost.hasAttribute('data-ark-inline')) {
          var prev = mounted.dockHost.previousSibling;
          if (prev && prev.nodeType === 1 && prev.hasAttribute && prev.hasAttribute('data-ark-dock-anchor')) return;
        }
        var card = findActiveComposerCard();
        // 主路径：控件挂在 composer 工具行里（conversation.input.left 插槽的锚点之后），
        // 与「自动审查」并排同一行。
        if (card) {
          var anchor = card.querySelector('[data-ark-dock-anchor]');
          if (anchor && anchor.parentNode) {
            if (anchor.nextSibling !== mounted.dockHost) {
              anchor.parentNode.insertBefore(mounted.dockHost, anchor.nextSibling);
            }
            if (!mounted.dockHost.hasAttribute('data-ark-inline')) mounted.dockHost.setAttribute('data-ark-inline', '');
            return;
          }
        }
        // 兜底：锚点还没渲染出来时，先放回旧的输入框底栏行，避免控件消失。
        if (mounted.dockHost.hasAttribute('data-ark-inline')) mounted.dockHost.removeAttribute('data-ark-inline');
        if (!card) return;
        var dock = findDockForCard(card);
        if (!dock) return;
        if (mounted.dockHost.parentNode !== dock) {
          dock.insertBefore(mounted.dockHost, dock.firstChild);
        }
      }

      function hasVisiblePopup() {
        if (state.menuOpen) return true;
        if (state.regenMenuOpen) return true;
        var nodes = document.querySelectorAll('[role="listbox"], [role="menu"]');
        for (var i = 0; i < nodes.length; i++) {
          var n = nodes[i];
          if (n.closest && n.closest('[data-dsh-ark-ui]')) continue;
          if (rectVisible(n)) return true;
        }
        return false;
      }

      function buttonHasSendIcon(btn) {
        if (!btn) return false;
        if (btn.disabled) return false;
        if (btn.hasAttribute('data-sending') || btn.getAttribute('aria-busy') === 'true') return false;
        var paths = btn.querySelectorAll('svg path');
        for (var i = 0; i < paths.length; i++) {
          var d = String(paths[i].getAttribute('d') || '').trim();
          if (d.indexOf(SEND_ICON_PREFIX) === 0) return true;
        }
        return false;
      }

      function findSendButtonIn(card) {
        if (!card) return null;
        var buttons = card.querySelectorAll('button');
        for (var i = 0; i < buttons.length; i++) {
          if (buttonHasSendIcon(buttons[i]) && rectVisible(buttons[i])) return buttons[i];
        }
        return null;
      }

      function activeComposerOfTarget(target) {
        if (!target || !target.closest) return null;
        if (target.closest('[data-dsh-ark-ui]')) return null;
        var editor = target.closest('[contenteditable="true"]');
        if (!editor) return null;
        var card = editor.closest('[data-composer-card]');
        if (!card) return null;
        // dockHost 现在挂在 composer 卡片内的工具行里（input.left 锚点旁），
        // 所以以 card.contains 为准。
        if (!mounted.dockHost || !card.contains(mounted.dockHost)) return null;
        return card;
      }

      /* ------------------------ 图片拖进输入框 → 参考图 ------------------------ */

      var DSH_FILE_TOKEN_TYPE = 'application/x-dsh-file';

      function fileLooksLikeImage(file) {
        if (!file) return false;
        var type = String(file.type || '').toLowerCase();
        if (type) return type.indexOf('image/') === 0;
        return /\.(png|jpe?g|webp|gif|bmp|avif|heic|heif|svg)$/i.test(String(file.name || ''));
      }

      // 一次拖拽能否当参考图：操作系统图片文件（Files）或 DSH 应用内文件拖拽（application/x-dsh-file，如对话里的图片/工作区图片）。
      // 返回 '' 表示不接管文字拖拽、混了非图片文件的拖拽，交回 DSH 默认行为。
      function imageDragKindOf(dt) {
        if (!dt) return '';
        var types = [];
        try { types = Array.prototype.slice.call(dt.types || []); } catch (e) { types = []; }
        if (types.indexOf('Files') !== -1) {
          var items = [];
          try { items = Array.prototype.slice.call(dt.items || []); } catch (e) { items = []; }
          var fileItems = items.filter(function (it) { return it && it.kind === 'file'; });
          for (var i = 0; i < fileItems.length; i += 1) {
            var t = String(fileItems[i].type || '').toLowerCase();
            if (t && t.indexOf('image/') !== 0) return ''; // 带了非图片文件 → 让 DSH 走普通附件
          }
          return 'files';
        }
        if (types.indexOf(DSH_FILE_TOKEN_TYPE) !== -1) return 'token';
        return '';
      }

      // dragover 是持续高频事件：rect 缓存 150ms，避免每帧全量 querySelectorAll + 强制布局。
      var dropRectCache = { at: 0, rects: null };
      function composerDropRects() {
        var now = Date.now();
        if (dropRectCache.rects && now - dropRectCache.at < 150) return dropRectCache.rects;
        var rects = [];
        var card = findActiveComposerCard();
        if (card) rects.push(card.getBoundingClientRect());
        var host = mounted.dockHost;
        if (host && typeof host.getBoundingClientRect === 'function') {
          var hr = host.getBoundingClientRect();
          if (hr.width > 0 && hr.height > 0) rects.push(hr);
        }
        dropRectCache = { at: now, rects: rects };
        return rects;
      }

      // 指针是否在“输入框卡片 / 本插件底栏”附近（外扩 16px，方便甩到输入框下沿）。
      function pointInComposerDropZone(x, y) {
        if (typeof x !== 'number' || typeof y !== 'number' || !isFinite(x) || !isFinite(y)) return false;
        var rects = composerDropRects();
        for (var i = 0; i < rects.length; i += 1) {
          var r = rects[i];
          if (x >= r.left - 16 && x <= r.right + 16 && y >= r.top - 16 && y <= r.bottom + 16) return true;
        }
        return false;
      }

      // DSH 把应用内拖图（DraggableImage / 侧栏文件）做成 token 拖拽；token 由 fileDrag 服务解析回原 File。
      function getFileDragService() {
        try { return pluginCtx && typeof pluginCtx.get === 'function' ? pluginCtx.get('fileDrag') || null : null; } catch (e) { return null; }
      }

      async function addDroppedReferenceFiles(files, sessionId) {
        var list = Array.prototype.slice.call(files || []);
        if (!list.length) return [];
        var added = [];
        try { added = await addReferenceFiles(list) || []; } catch (e) { added = []; }
        if (added.length) {
          var on = sessionId ? isSessionEnabled(sessionId) : false;
          pushNotice('success', '已添加 ' + added.length + ' 张参考图',
            (on ? '发送时会按这些参考图来图生图。' : '开启「照片生成」后发送，就会按参考图图生图。') + '点 ＋ 可查看或移除。');
        }
        return added;
      }

      function restoreAfterFailure(sessionId, prompt, refs, note) {
        var b = activeBridge;
        var st = getState();
        var patch = {};
        if (b && b.sessionId === sessionId) {
          try {
            var cur = typeof b.getDraft === 'function' ? b.getDraft() : '';
            if (!String(cur || '').trim() && typeof b.setDraft === 'function') b.setDraft(prompt);
          } catch (e) { /* 输入框可能刚刚被卸载 */ }
        }
        // 参考图/描述属于发起请求的那个会话：用户已切到别的会话时不要塞进别人的小窗。
        if (refs && refs.length && st.refSession === sessionId && !(st.refs && st.refs.length)) patch.refs = refs;
        if (note && !st.note && st.refSession === sessionId) patch.note = note;
        if (Object.keys(patch).length) {
          patch.refError = '';
          setState(patch);
        }
      }

      function reportGenerationSuccess(sessionId, data, isImage) {
        var res = (data && data.result) || {};
        var resList = (data && Array.isArray(data.results) && data.results.length) ? data.results : [res];
        var total = resList.length;
        var mode = res.mode || (isImage ? 'image' : 'text');
        var title = total > 1 ? '已生成 ' + total + ' 张图片' : (mode === 'image' ? '图生图完成' : mode === 'text-fallback' ? '已生成图片（兼容降级）' : '文生图完成');
        var parts = [];
        if (res.model) parts.push('模型：' + res.model);
        if (typeof res.executionMs === 'number') parts.push('耗时 ' + fmtDuration(res.executionMs));
        if (total > 1) parts.push('共 ' + total + ' 张（按张计费）');
        var notes = [];
        if (mode === 'text-fallback') {
          var fb = res.fallback || {};
          if (fb.kind === 'text-note') notes.push('模型不支持参考图，已用「参考图描述」转文生图。');
          else notes.push('模型不支持参考图，已用视觉模型转述后转文生图。');
        }
        var appended = data.appended !== false && res.appended !== false;
        if (data.persistWarning) notes.push(String(data.persistWarning));
        else if (data.partial && data.partial.message) notes.push(String(data.partial.message));
        else if (!appended) notes.push('图片已生成，但未写入对话记录；可点上方链接查看原图。');
        var extra = {};
        if (!appended) {
          if (res.imageUrl) extra.imageUrl = res.imageUrl;
          if (res.downloadUrl) extra.downloadUrl = res.downloadUrl;
        }
        pushNotice('success', title, parts.join(' · ') + (notes.length ? (parts.length ? '。' : '') + notes.join(' ') : ''), extra);
        refreshRecentResults(sessionId);
      }

      function blobToDataUrl(blob) {
        return new Promise(function (resolve, reject) {
          var fr = new FileReader();
          fr.onerror = function () { reject(new Error('读取图片数据失败。')); };
          fr.onload = function () { resolve(String(fr.result || '')); };
          fr.readAsDataURL(blob);
        });
      }

      // 取回一条历史结果保存的参考图（同源 /image/ 地址，不重新上传）。
      async function fetchResultReferenceBlobs(result) {
        var refs = (result && Array.isArray(result.references)) ? result.references : [];
        var out = [];
        for (var i = 0; i < refs.length; i += 1) {
          var r = refs[i] || {};
          if (!r.url) throw makeError('读取参考图失败', '第 ' + (i + 1) + ' 张参考图没有可用的地址。');
          var resp;
          try { resp = await fetch(r.url, { credentials: 'same-origin', cache: 'no-store' }); }
          catch (e) { throw makeError('读取参考图失败', '无法取回第 ' + (i + 1) + ' 张参考图：' + ((e && e.message) || '网络错误')); }
          if (!resp.ok) {
            throw makeError('读取参考图失败', '取回第 ' + (i + 1) + ' 张参考图失败（HTTP ' + resp.status + '），原文件可能已被清理。');
          }
          var blob = await resp.blob();
          var type = r.mediaType || blob.type || 'image/png';
          out.push({ name: r.name || ('ark-ref-' + (i + 1) + '.jpg'), type: type, blob: blob });
        }
        return out;
      }

      function resultHasReferences(result) {
        if (!result) return false;
        if (result.mode === 'image' || result.mode === 'text-fallback') return true;
        return Array.isArray(result.references) && result.references.length > 0;
      }

      // 重新生成：不经过输入框草稿/当前参考图状态，直接用一条历史结果保存的
      // 提示词、参考图与模型发起一次新的 /generate。旧图与旧记录不会被修改。
      async function regenerateFromResult(sessionId, result, opts, reuseReqId) {
        opts = opts || {};
        var st = getState();
        var cfg = st.server && st.server.config;
        if (!sessionId || !result || (!result.id && !result.requestId)) return;
        if (!st.server || !cfg) {
          ensureLoaded();
          pushNotice('error', '还无法读取生图配置', st.serverError ? (st.serverError.message || '插件后台暂时不可用。') : '插件配置尚未加载完成，请稍后再试。');
          return;
        }
        if (!cfg.hasApiKey) {
          pushNotice('error', '还没有配置生图 API Key', '先在设置里填写并保存 API Key。');
          openModal('settings');
          return;
        }
        if (isBusy(sessionId)) {
          pushNotice('info', '正在生成中', '上一张还在生成，请稍候。');
          return;
        }

        var originalHadRefs = resultHasReferences(result);
        var hasRefObjects = Array.isArray(result.references) && result.references.length > 0;
        var wantRefs = opts.useReferences !== false && originalHadRefs;
        if (wantRefs && !hasRefObjects) {
          pushNotice('error', '原参考图已不可用', '参考图文件可能已被清理；可“去掉参考图重新生成”，或载入提示词后重选参考图。', {
            hint: '旧图仍在对话里，不会被替换。'
          });
          return;
        }
        var useReferences = wantRefs && hasRefObjects;

        var reqId = reuseReqId || newRequestId();
        setState({ regenMenuOpen: false, regenGeo: null, menuOpen: false, menuGeo: null });
        setBusy(sessionId, { startedAt: Date.now(), prompt: result.prompt || '', refCount: useReferences ? result.references.length : 0, regen: true, clientRequestId: reqId });

        // 迟到回调守卫：取消后立刻重发 / 超时转后台后重发时，旧请求的回调不能清掉新任务的 busy、
        // 停掉新轮询，或把旧提示词还原进正在生成的新草稿。
        function takenOver() {
          var cur = getState().busyBySession[sessionId];
          return !!(cur && cur.clientRequestId && cur.clientRequestId !== reqId);
        }

        var refDataUrls = [];
        if (useReferences) {
          try {
            var blobs = await fetchResultReferenceBlobs(result);
            for (var i = 0; i < blobs.length; i += 1) refDataUrls.push(await blobToDataUrl(blobs[i].blob));
          } catch (e) {
            if (!takenOver()) setBusy(sessionId, null);
            pushNotice('error', '读取原参考图失败', messageOf(e) + ' 可“去掉参考图重新生成”，或载入提示词后重选参考图。');
            return;
          }
        }
        if (useReferences && refDataUrls.length !== result.references.length) {
          if (!takenOver()) setBusy(sessionId, null);
          pushNotice('error', '原参考图数量不一致', '没能完整取回上次的参考图；可“去掉参考图重新生成”或载入提示词后重选。');
          return;
        }

        // 模型选择：
        // - 不传 model（原样）：参考图模式沿用上次的 requestedModel，纯文生图沿用上次请求模型；
        // - model === 'auto'：不传覆盖，让当前设置/自动识别重新选；
        // - model === 某个 id：参考图模式传 imageModel，文生图模式传 textModel。
        var modelId = null;
        var omitModel = opts.model === 'auto';
        if (!omitModel && typeof opts.model === 'string' && opts.model) modelId = opts.model;
        if (!omitModel && !modelId) {
          if (useReferences) modelId = result.requestedModel || null;
          else if (result.mode === 'text' && result.requestedModel) modelId = result.requestedModel;
        }

        var body = {
          prompt: result.prompt || '',
          sessionId: sessionId,
          referenceNote: result.referenceNote || '',
          references: refDataUrls,
          clientRequestId: reqId
        };
        // 「每次张数」对重新生成同样生效：优先沿用原结果的张数，否则用当前设置。
        var regenCount = Number(result.count) || getState().imageCount;
        if (regenCount === 2 || regenCount === 4) body.count = regenCount;
        if (modelId) {
          if (useReferences) body.imageModel = modelId;
          else body.textModel = modelId;
        }

        var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
        var budget = Math.max(10000, Number(cfg.timeoutMs) || DEFAULT_TIMEOUT_MS) + 20000;
        var timedOut = false;
        var timer = setTimeout(function () {
          timedOut = true;
          if (controller) { try { controller.abort(); } catch (e) { /* ignore */ } }
        }, budget);

        api('/generate', { method: 'POST', body: body, signal: controller ? controller.signal : undefined }).then(function (data) {
          clearTimeout(timer);
          if (takenOver()) return;
          stopTaskPoll(sessionId);
          setBusy(sessionId, null);
          reportGenerationSuccess(sessionId, data, useReferences);
        }, function (err) {
          clearTimeout(timer);
          if (takenOver()) return;
          var info = timedOut
            ? {
                title: '等待超时，图片仍在后台生成',
                message: '等待 ' + Math.round(budget / 1000) + ' 秒后仍未收到结果；后台不会停，完成后自动出现在对话里。',
                hint: '可点“取消”停止等待，或继续等。'
              }
            : errorInfo(err);
          var isBackground = timedOut || (err && err.name === 'AbortError') || info.code === 'network_error';
          if (isBackground || info.code === 'generation_in_progress') {
            var busyNow = getState().busyBySession[sessionId];
            setBusy(sessionId, Object.assign({}, busyNow || {}, {
              background: true,
              startedAt: (busyNow && busyNow.startedAt) ? busyNow.startedAt : Date.now(),
              clientRequestId: reqId
            }));
            startTaskPoll(sessionId, reqId);
            pushNotice('info', info.code === 'generation_in_progress' ? '正在生成中' : '图片仍在后台生成',
              info.code === 'generation_in_progress'
                ? '请求已在后台生成，完成后会自动出现在对话里。'
                : (info.message || '等待已中断；后台仍在生成，完成后会自动出现在对话里。'));
            refreshRecentResults(sessionId);
            return;
          }
          if (info.code === 'cancelled') {
            // 用户主动取消：由 cancelGeneration 给出提示，这里只收尾，不再弹一条“错误”。
            setBusy(sessionId, null);
            refreshRecentResults(sessionId);
            return;
          }
          setBusy(sessionId, null);
          var failureExtra = {
            hint: info.hint, code: info.code, requestId: info.requestId,
            detail: info.detail, imageUrl: info.imageUrl, downloadUrl: info.downloadUrl
          };
          if (info.code === 'output_policy_blocked' || info.code === 'upstream_error' || info.code === 'upstream_unavailable' || info.code === 'rate_limited') {
            failureExtra.retry = function () { regenerateFromResult(sessionId, result, opts, reqId); };
          }
          if (info.code === 'auth_error' || info.code === 'permission_denied' || info.code === 'invalid_config' || info.code === 'missing_api_key' || info.code === 'model_not_open' || info.code === 'model_not_found') {
            failureExtra.actions = [{
              label: '打开设置', icon: 'gear',
              run: function () { ensureOverlayHost(); openModal('settings'); }
            }];
          }
          pushNotice('error', info.title || '重新生成失败', info.message || (err && err.message) || '重新生成失败，请稍后重试。', failureExtra);
          // 失败也要刷新：把「上次请求」更新成这次失败的请求与原因，下次重新生成仍以它为准。
          refreshRecentResults(sessionId);
        });
      }

      // 按结果消息的 messageId 找历史结果：先看客户端缓存的最近结果；老照片可能排在缓存之外，
      // 再按需向服务端要一次该会话的完整列表（limit=200，覆盖保留上限）。
      // 「↻ 重新生成」「＋ 用作参考图」「✎ 改提示词」共用。第三个参数 info 用来区分「确实没这条记录」
      // 和「后台请求失败」：后者以前会被当成找不到，提示会误导人。
      async function findResultByMessageId(sessionId, messageId, info) {
        if (info && typeof info === 'object') info.error = null;
        var found = null;
        var list = (getState().recentBySession || {})[sessionId] || [];
        for (var i = 0; i < list.length; i += 1) {
          if (list[i] && String(list[i].messageId) === String(messageId)) { found = list[i]; break; }
        }
        if (!found) {
          try {
            var data = await api('/results?sessionId=' + encodeURIComponent(sessionId) + '&limit=200');
            var all = (data && Array.isArray(data.results)) ? data.results : [];
            for (var j = 0; j < all.length; j += 1) {
              if (all[j] && String(all[j].messageId) === String(messageId)) { found = all[j]; break; }
            }
            mergeRecentResults(sessionId, all);
            mergeLastRequest(sessionId, data && data.lastRequest ? normalizeLastRequest(data.lastRequest) : null);
          } catch (e) { if (info && typeof info === 'object') info.error = e; }
        }
        return found;
      }

      function pushResultLookupError(info) {
        var detail = '';
        try { detail = messageOf(info && info.error); } catch (e) { detail = ''; }
        pushNotice('error', '读取结果失败', '没能从插件后台取到这张图片的记录' + (detail ? '（' + detail + '）' : '') + '。确认插件后台还在运行后再试；也可以右键另存图片。');
      }

      // 从「生成过的照片」底下的「↻ 重新生成」点进来：按这条结果消息的 messageId 找到历史结果，
      // 再走同一套 regenerateFromResult（用它当时的提示词 / 参考图 / 模型重跑一次）。
      // 不要求本会话先生成过一次（老照片也能用），也不要求「照片生成」开关处于开启。
      async function regenerateByMessageId(sessionId, messageId) {
        if (!sessionId || !messageId) return;
        if (isBusy(sessionId)) {
          pushNotice('info', '正在生成中', '上一张还在生成，请稍候。');
          return;
        }
        var lookup = {};
        var found = await findResultByMessageId(sessionId, messageId, lookup);
        if (!found) {
          if (lookup.error) { pushResultLookupError(lookup); return; }
          pushNotice('error', '找不到这张图片的记录', '它可能已被清理或不在当前会话；可右键另存图片，或把提示词载入输入框再生成。');
          return;
        }
        return regenerateFromResult(sessionId, found, {});
      }

      // 从结果卡片底部的「＋ 用作参考图」点进来：把那张生成图取回来当下一轮的参考图。
      // 走的是和拖入/粘贴图片完全相同的 addReferenceFiles（30MB 上限、缩略图、超 56MB 自动压缩、
      // 最多 10 张都复用），所以之后用户只要在输入框写「把背景换成傍晚海边」再发送就行。
      async function useResultAsReference(sessionId, messageId) {
        if (!sessionId || !messageId) return;
        var st = getState();
        if (st.addingRefs) {
          pushNotice('info', '正在读取参考图', '等当前图片处理完再点。');
          return;
        }
        if (st.refs.length >= MAX_REFS) {
          pushNotice('error', '参考图已满', '最多只能添加 ' + MAX_REFS + ' 张参考图，请先移除一张再添加。');
          return;
        }
        var lookup = {};
        var found = await findResultByMessageId(sessionId, messageId, lookup);
        if (!found) {
          if (lookup.error) { pushResultLookupError(lookup); return; }
          pushNotice('error', '找不到这张图片的记录', '它可能已被清理或不在当前会话；可右键另存图片，或把提示词载入输入框再生成。');
          return;
        }
        // 等 /results 期间如果已经切到别的会话（onDockSession 会清空 refs），就不要再往新会话里加旧图。
        if (getState().refSession !== sessionId) return;
        var url = found.imageUrl || '';
        if (!url) {
          pushNotice('error', '这张图片没有可用的文件地址', '它可能还在保存，稍后再试；也可以点「↻ 重新生成」再出一张。');
          return;
        }
        var resp = null;
        try { resp = await fetch(url, { credentials: 'same-origin', cache: 'no-store' }); }
        catch (e) { pushNotice('error', '取回这张生成图失败', messageOf(e) + ' 请稍后重试，或右键另存图片后在参考图小窗里手动添加。'); return; }
        if (!resp || !resp.ok) {
          pushNotice('error', '这张生成图已经被清理', '图片文件不在本机了（HTTP ' + (resp ? resp.status : '?') + '）；可以点「↻ 重新生成」再出一张。');
          return;
        }
        var blob = null;
        try { blob = await resp.blob(); }
        catch (e) { pushNotice('error', '取回这张生成图失败', messageOf(e)); return; }
        if (getState().refSession !== sessionId) return;
        var type = String(found.mediaType || blob.type || 'image/png').toLowerCase();
        if (ACCEPTED_TYPES.indexOf(type) === -1) type = 'image/png';
        var ext = type === 'image/jpeg' ? 'jpg' : type === 'image/webp' ? 'webp' : type === 'image/gif' ? 'gif' : 'png';
        var name = 'ark-result-' + String(found.id || 'image').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 12) + '.' + ext;
        // 同一张结果反复点「＋ 用作参考图」时不重复塞入（文件名 + 字节数一致即视为同一张）。
        var already = (getState().refs || []).filter(function (r) { return r && r.name === name && Number(r.size) === Number(blob.size); });
        if (already.length) {
          pushNotice('info', '这张图已经在参考图里了', '不用重复添加；直接在输入框写一句要怎么改再发送即可。');
          try { ensureOverlayHost(); openModal('refs'); } catch (e) { /* ignore */ }
          return;
        }
        var kept = [];
        try { kept = await addReferenceFiles([new File([blob], name, { type: type })]); }
        catch (e) { pushNotice('error', '添加参考图失败', messageOf(e)); return; }
        if (!kept || !kept.length) return; // 失败原因 addReferenceFiles 已经提示（参考图已满 / 格式或读取失败等）
        if (getState().refSession !== sessionId) return; // 读图期间切走：onDockSession 已清空新会话的 refs，别再弹窗/提示
        var now = getState();
        if (now.refError) return; // 有部分失败 / 溢出的提示时保留它，不再覆盖
        var count = (now.refs || []).length;
        var compressed = !!(kept[0] && kept[0].compressed);
        pushNotice('info', '已设为参考图', (compressed ? '参考图总大小超过一次发送的上限，已自动降分辨率压缩。' : '') + '这张生成图已加入参考图（' + count + ' / ' + MAX_REFS + ' 张）。在输入框写清要怎么改（例如「把背景换成傍晚海边」）再发送；「照片生成」开关要开着才会带上参考图。');
        try { ensureOverlayHost(); openModal('refs'); } catch (e) { /* ignore */ }
      }

      // 从结果卡片底部的「✎ 改提示词」点进来：把这张结果的提示词、参考图描述与参考图载回输入框，
      // 复用底部「重新生成」菜单里的「载入提示词和参考图」同一套 prefillFromResult。
      async function prefillByMessageId(sessionId, messageId) {
        if (!sessionId || !messageId) return;
        var lookup = {};
        var found = await findResultByMessageId(sessionId, messageId, lookup);
        if (!found) {
          if (lookup.error) { pushResultLookupError(lookup); return; }
          pushNotice('error', '找不到这张图片的记录', '它可能已被清理或不在当前会话；可右键另存图片，或把提示词载入输入框再生成。');
          return;
        }
        return prefillFromResult(sessionId, found);
      }

      // 生成结果卡片底部那一行动作（「↻ 重新生成」/「＋ 用作参考图」/「✎ 改提示词」）：先认被点元素上的文字，
      // 再从所在消息节点的 data-chat-node-key（形如「16:ark-image-result<messageId>」）里取回 messageId。
      var RESULT_ACTION_REGEN = '↻ 重新生成';
      var RESULT_ACTION_USE_AS_REF = '＋ 用作参考图';
      var RESULT_ACTION_PREFILL = '✎ 改提示词';
      function resultActionOf(target) {
        if (!target || !target.closest) return null;
        var el = null;
        try { el = target.closest('p, code'); } catch (e) { el = null; }
        if (!el) return null;
        var label = String(el.textContent || '').trim();
        var action = label === RESULT_ACTION_REGEN ? 'regen'
          : (label === RESULT_ACTION_USE_AS_REF ? 'use-as-ref'
            : (label === RESULT_ACTION_PREFILL ? 'prefill' : ''));
        if (!action) return null;
        var host = null;
        try { host = target.closest('[data-chat-node-key]'); } catch (e) { host = null; }
        if (!host) return null;
        var key = String(host.getAttribute('data-chat-node-key') || '');
        var m = /ark-image-result([0-9a-fA-F-]{36})/.exec(key);
        return m ? { messageId: m[1], action: action } : null;
      }

      async function prefillFromResult(sessionId, result) {
        if (!result) return;
        setState({ regenMenuOpen: false, regenGeo: null, menuOpen: false, menuGeo: null });
        var b = activeBridge;
        if (b && b.sessionId === sessionId && typeof b.setDraft === 'function') {
          try { b.setDraft(result.prompt || ''); } catch (e) { /* ignore */ }
        }
        var files = [];
        try {
          var blobs = await fetchResultReferenceBlobs(result);
          for (var i = 0; i < blobs.length; i += 1) {
            files.push(new File([blobs[i].blob], blobs[i].name, { type: blobs[i].type }));
          }
        } catch (e) {
          pushNotice('error', '载入参考图失败', messageOf(e) + ' 提示词已放回输入框，可手动重选参考图。');
          return;
        }
        clearReferences();
        setState({ note: result.referenceNote || '', refError: '' });
        if (files.length) await addReferenceFiles(files);
        pushNotice('info', '已载入上次的提示词和参考图', '已放回主输入框和参考图小窗（' + (files.length ? files.length + ' 张参考图' : '无参考图') + '），改完按发送即可。');
      }

      function startGeneration(sessionId, prompt, reuseRefs, reuseNote, reuseReqId) {
        var st = getState();
        var cfg = st.server && st.server.config;
        var cleanPrompt = trimTrailing(prompt);
        if (!sessionId || !cleanPrompt.trim()) return;

        if (!st.server || !cfg) {
          if (st.loading) {
            pushNotice('info', '正在读取生图配置', '稍等片刻再发送，提示词还在输入框里。');
          } else {
            ensureLoaded();
            pushNotice('error', '还无法读取生图配置', st.serverError ? (st.serverError.message || '插件后台暂时不可用。') : '插件配置尚未加载完成。', {
              hint: '已打开设置窗口，保存后重试。'
            });
            openModal('settings');
          }
          return;
        }
        if (!cfg.hasApiKey) {
          pushNotice('error', '还没有配置生图 API Key', '先在设置里填写并保存 API Key。', {
            hint: '提示词已保留，保存后重新发送。'
          });
          openModal('settings');
          return;
        }
        if (isBusy(sessionId)) {
          pushNotice('info', '正在生成中', '上一张还在生成，请稍候。');
          return;
        }

        var sentRefs = Array.isArray(reuseRefs) && reuseRefs.length ? reuseRefs.slice() : st.refs.slice();
        var sentNote = reuseNote !== undefined ? reuseNote : (st.note || '');
        var reqId = reuseReqId || newRequestId();
        var b = activeBridge;
        if (b && b.sessionId === sessionId && typeof b.setDraft === 'function') {
          try { b.setDraft(''); } catch (e) { /* ignore */ }
        }
        setState({ modal: null, refs: [], note: '', refError: '', regenMenuOpen: false, regenGeo: null });
        setBusy(sessionId, { startedAt: Date.now(), prompt: cleanPrompt, refCount: sentRefs.length, refs: sentRefs, note: sentNote, clientRequestId: reqId });

        // 迟到回调守卫：见 regenerateFromResult 的同名函数。
        function takenOver() {
          var cur = getState().busyBySession[sessionId];
          return !!(cur && cur.clientRequestId && cur.clientRequestId !== reqId);
        }

        var isImage = sentRefs.length > 0;
        var body = { prompt: cleanPrompt, sessionId: sessionId, referenceNote: sentNote, references: sentRefs.map(function (r) { return r.dataUrl; }), clientRequestId: reqId };
        if (st.imageCount === 2 || st.imageCount === 4) body.count = st.imageCount;
        var chosen = latestDock && latestDock.sessionId === sessionId ? latestDock.modelChoice : '';
        if (chosen) {
          if (isImage) body.imageModel = chosen;
          else body.textModel = chosen;
        }

        var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
        var budget = Math.max(10000, Number(cfg.timeoutMs) || DEFAULT_TIMEOUT_MS) + 20000;
        var timedOut = false;
        var timer = setTimeout(function () {
          timedOut = true;
          if (controller) { try { controller.abort(); } catch (e) { /* ignore */ } }
        }, budget);

        api('/generate', { method: 'POST', body: body, signal: controller ? controller.signal : undefined }).then(function (data) {
          clearTimeout(timer);
          if (takenOver()) return;
          stopTaskPoll(sessionId);
          setBusy(sessionId, null);
          reportGenerationSuccess(sessionId, data, isImage);
        }, function (err) {
          clearTimeout(timer);
          if (takenOver()) return;
          var info = timedOut
            ? {
                title: '等待超时，图片仍在后台生成',
                message: '等待 ' + Math.round(budget / 1000) + ' 秒后仍未收到结果；后台不会停，完成后自动出现在对话里。',
                hint: '可点“取消”停止等待，或继续等。'
              }
            : errorInfo(err);
          // 等待超时 / 用户刷新或断线 / 网络错误：请求可能已经在后台继续，绝不能盲重试。
          // 改用“后台跟踪”轮询 /tasks，按同一 clientRequestId 找回结果，避免重复扣费。
          var isBackground = timedOut || (err && err.name === 'AbortError') || info.code === 'network_error';
          if (isBackground || info.code === 'generation_in_progress') {
            if (info.code === 'generation_in_progress') {
              // 服务端已有同一 id 的进行中任务（例如刷新前的请求），把输入还回去并接管跟踪。
              restoreAfterFailure(sessionId, cleanPrompt, sentRefs, sentNote);
            }
            var busyNow = getState().busyBySession[sessionId];
            setBusy(sessionId, Object.assign({}, busyNow || {}, {
              background: true,
              startedAt: (busyNow && busyNow.startedAt) ? busyNow.startedAt : Date.now(),
              clientRequestId: reqId
            }));
            startTaskPoll(sessionId, reqId);
            pushNotice('info', info.code === 'generation_in_progress' ? '正在生成中' : '图片仍在后台生成',
              info.code === 'generation_in_progress'
                ? '请求已在后台生成，完成后会自动出现在对话里。'
                : (info.message || '等待已中断；后台仍在生成，完成后会自动出现在对话里。'));
            refreshRecentResults(sessionId);
            return;
          }
          if (info.code === 'cancelled') {
            // 用户主动取消：由 cancelGeneration 给出提示，这里只收尾还原输入。
            setBusy(sessionId, null);
            restoreAfterFailure(sessionId, cleanPrompt, sentRefs, sentNote);
            refreshRecentResults(sessionId);
            return;
          }
          setBusy(sessionId, null);
          restoreAfterFailure(sessionId, cleanPrompt, sentRefs, sentNote);
          var failureExtra = {
            hint: info.hint, code: info.code, requestId: info.requestId,
            detail: info.detail, imageUrl: info.imageUrl, downloadUrl: info.downloadUrl
          };
          if (info.code === 'output_policy_blocked' || info.code === 'upstream_error' || info.code === 'upstream_unavailable' || info.code === 'rate_limited') {
            // 复用同一个 clientRequestId：若上次其实已在服务端完成，重试只会回放结果，不会重复扣费。
            failureExtra.retry = function () { startGeneration(sessionId, cleanPrompt, sentRefs, sentNote, reqId); };
          }
          if (info.code === 'auth_error' || info.code === 'permission_denied' || info.code === 'invalid_config' || info.code === 'missing_api_key' || info.code === 'model_not_open' || info.code === 'model_not_found') {
            failureExtra.actions = [{
              label: '打开设置', icon: 'gear',
              run: function () { ensureOverlayHost(); openModal('settings'); }
            }];
          }
          pushNotice('error', info.title || '生成失败', info.message || (err && err.message) || '发生未知错误，请稍后重试。', failureExtra);
          // 失败也要刷新：把「上次请求」更新成这次失败的请求与原因，下次重新生成仍以它为准。
          refreshRecentResults(sessionId);
        });
      }

      function requestGenerateFromDock(sessionId) {
        var L = latestDock;
        if (!L || L.sessionId !== sessionId) return;
        if (isBusy(sessionId)) {
          pushNotice('info', '正在生成中', '上一张还在生成，请稍候。');
          return;
        }
        if (L.phase && L.phase !== 'plain') return;
        var text = trimTrailing(L.draft);
        if (!text.trim()) return;
        if (/^\s*\//.test(text)) return;
        if (getState().menuOpen || getState().regenMenuOpen) setState({ menuOpen: false, menuGeo: null, regenMenuOpen: false, regenGeo: null });
        if (!isSessionEnabled(sessionId)) setSessionEnabled(sessionId, true);
        startGeneration(sessionId, text);
      }

      function infoOf(x) {
        if (!x) return { title: '操作未完成', message: '' };
        if (typeof x === 'string') return { title: '操作未完成', message: x };
        if (x.title || x.message) return x;
        return errorInfo(x);
      }

      /* ---------------------------------------------------------------------
       * DockWeb：真正被 portal 到 composer.dock 的 React 组件。
       * 它消费 slot 的 session 标准 props（useInput / inputActions），因此
       * 草稿始终与主输入框共用同一份状态，不读取或改写 DSH 的 contenteditable DOM。
       * ------------------------------------------------------------------- */

      function ModelMenu(props) {
        var st = useArkStore();
        var rootRef = useRef(null);
        var catalog = (st.server && st.server.models) || [];
        var imageModels = imageCatalogOf(catalog);
        var resolved = st.server && st.server.resolved ? (props.refsCount ? st.server.resolved.image : st.server.resolved.text) : null;
        var resolvedInfo = resolved ? imageInsightOfModel(pickCatalogModel(catalog, resolved.model)) : null;
        var selected = props.selected || 'auto';
        var need = props.refsCount ? 'imageToImage' : 'textToImage';
        var geo = st.menuGeo || {};
        var count = imageModels.length;
        var autoSelected = selected === 'auto';
        var autoSub = resolved
          ? (resolvedInfo
              ? '当前 → ' + (resolvedInfo.rank ? '#' + resolvedInfo.rank + ' ' : '') + resolvedInfo.displayName + ' · ' + resolvedInfo.priceLabel
              : '当前 → ' + resolved.model)
          : (count ? '按实力与能力自动匹配' : '还没有可用的生图模型');

        function optionsInMenu() {
          if (!rootRef.current) return [];
          return Array.prototype.slice.call(rootRef.current.querySelectorAll('[data-ark-option]:not([disabled])'));
        }

        useEffect(function () {
          var root = rootRef.current;
          if (!root) return;
          var target = root.querySelector('[data-ark-option][aria-selected="true"]:not([disabled])') || root.querySelector('[data-ark-option]:not([disabled])');
          if (target) {
            try { target.focus({ preventScroll: true }); } catch (e) { target.focus(); }
          }
        }, []);

        function onKeyDown(ev) {
          var k = ev.key;
          if (k === 'Escape') {
            ev.preventDefault();
            ev.stopPropagation();
            if (ev.stopImmediatePropagation) ev.stopImmediatePropagation();
            props.onClose(true);
            return;
          }
          if (k !== 'ArrowDown' && k !== 'ArrowUp' && k !== 'Home' && k !== 'End') return;
          var list = optionsInMenu();
          if (!list.length) return;
          ev.preventDefault();
          ev.stopPropagation();
          var active = rootRef.current && rootRef.current.getRootNode ? rootRef.current.getRootNode().activeElement : document.activeElement;
          var idx = list.indexOf(active);
          var next = 0;
          if (k === 'ArrowDown') next = (idx + 1) % list.length;
          else if (k === 'ArrowUp') next = idx <= 0 ? list.length - 1 : idx - 1;
          else if (k === 'End') next = list.length - 1;
          try { list[next].focus({ preventScroll: true }); } catch (e) { list[next].focus(); }
        }

        var autoRow = h('button', {
          type: 'button', role: 'option', 'data-ark-option': 'auto', 'data-model-id': 'auto',
          'aria-selected': autoSelected ? 'true' : 'false', className: 'ark-mm-option auto',
          title: '按当前模式自动选模型，优先匹配能力与绑定模型。',
          onClick: function () { props.onPick('auto'); }
        },
          h('span', { className: 'ark-mm-rank auto', 'aria-hidden': 'true' }, svgIcon('sparkle', 18)),
          h('span', { className: 'ark-mm-main' },
            h('span', { className: 'ark-mm-row1' },
              h('span', { className: 'ark-mm-name' }, '自动选择模型',
                autoSelected ? h('span', { className: 'ark-mm-checkmark' }, svgIcon('check', 12)) : null
              ),
              h('span', { className: 'ark-mm-tag' }, '推荐')
            ),
            h('span', { className: 'ark-mm-desc' }, autoSub)
          )
        );

        var optionRows = imageModels.map(function (m) {
          var ins = imageInsightOfModel(m);
          if (!ins) return null;
          var id = m.id;
          var caps = m.capabilities || {};
          var unsupported = !m.local && caps[need] === false;
          var capLabel = caps.textToImage && caps.imageToImage ? '文 / 图' : (caps.imageToImage ? '仅图' : (caps.textToImage ? '仅文' : '生图'));
          var selectedRow = selected === id;
          var titleLines = [
            id,
            '实力：' + (ins.rank ? '#' + ins.rank + ' · ' + ins.grade + ' 级 · ' + ins.strength : '未评级 · 自定义接入点'),
            '特点：' + ins.highlights,
            '价格：' + (ins.priceDetail || '以厂商账单为准')
          ];
          if (unsupported) titleLines.push('该模型未声明支持' + (props.refsCount ? '图生图（参考图）' : '文生图'));
          return h('button', {
            key: id, type: 'button', role: 'option', 'data-ark-option': id, 'data-model-id': id,
            'aria-selected': selectedRow ? 'true' : 'false', 'aria-disabled': unsupported ? 'true' : undefined,
            disabled: unsupported, className: 'ark-mm-option', title: titleLines.join('\n'),
            onClick: function () { if (!unsupported) props.onPick(id); }
          },
            h('span', { className: 'ark-mm-rank tone-' + (ins.tone || 'slate'), 'aria-hidden': 'true' },
              h('b', null, ins.rank ? '#' + ins.rank : '新'),
              h('small', null, ins.grade || '新')
            ),
            h('span', { className: 'ark-mm-main' },
              h('span', { className: 'ark-mm-row1' },
                h('span', { className: 'ark-mm-name' }, ins.displayName,
                  selectedRow ? h('span', { className: 'ark-mm-checkmark' }, svgIcon('check', 12)) : null
                ),
                h('span', { className: 'ark-mm-tag' }, ins.strength),
                h('span', { className: 'ark-mm-cap' }, unsupported ? '不可用' : capLabel)
              ),
              h('span', { className: 'ark-mm-desc' }, ins.highlights),
              h('span', { className: 'ark-mm-id' }, id)
            ),
            h('span', { className: 'ark-mm-price' },
              h('strong', null, ins.priceLabel),
              h('small', null, ins.custom ? '未收录约价' : '2K 单图约价')
            )
          );
        });

        return h('div', {
          ref: rootRef, className: 'ark-model-menu', 'data-ark-model-menu': '1', id: 'ark-model-menu', role: 'listbox',
          'aria-label': '选择生图模型', tabIndex: -1, onKeyDown: onKeyDown,
          style: {
            left: (geo.left || 0) + 'px', bottom: (geo.bottom || 0) + 'px',
            width: (geo.width || 420) + 'px', maxHeight: (geo.maxHeight || 520) + 'px'
          }
        },
          h('div', { className: 'ark-mm-head' },
            h('span', { className: 'ark-mm-title' }, svgIcon('image', 14), '选择生图模型',
              h('span', { className: 'ark-mm-count' }, count ? '· 仅生图 ' + count + ' 个 · 按实力' : '· 仅生图')
            ),
            h('span', { className: 'ark-mm-basis' }, '2K 单图约价')
          ),
          h('div', { className: 'ark-mm-body', role: 'presentation' },
            autoRow,
            count ? h('div', { className: 'ark-mm-divider', 'aria-hidden': 'true' }) : null,
            optionRows,
            count ? null : h('div', { className: 'ark-mm-empty' },
              '还没有生图模型。',
              h('br'),
              '到设置里“刷新模型列表”，或在本机模型列表添加。'
            )
          ),
          h('div', { className: 'ark-mm-countrow', role: 'group', 'aria-label': '每次生成张数' },
            h('span', { className: 'ark-mm-countlabel' }, '每次张数'),
            IMAGE_COUNT_OPTIONS.map(function (n) {
              return h('button', {
                key: n, type: 'button', 'data-ark-count': String(n),
                className: 'ark-mm-countopt' + (st.imageCount === n ? ' is-on' : ''),
                'aria-pressed': st.imageCount === n ? 'true' : 'false',
                title: n === 1 ? '每次生成 1 张' : '一次生成 ' + n + ' 张（按张计费）',
                onClick: function (ev) { ev.stopPropagation(); setImageCount(n); }
              }, n + ' 张');
            })
          ),
          h('div', { className: 'ark-mm-foot' },
            h('span', null, '排名为内置参考（非官方）'),
            h('span', null, '2K 单图约价，以厂商账单为准')
          )
        );
      }

      /* 「重新生成」选项浮层：从本会话最近一条结果重建 prompt/参考图/模型。
       * 生成不会修改或替换旧结果，只是追加一张新图。 */
      function RegenMenu(props) {
        var st = useArkStore();
        var rootRef = useRef(null);
        var pickPair = useState('main');
        var pick = pickPair[0];
        var setPick = pickPair[1];
        var result = props.result || {};
        var catalog = (st.server && st.server.models) || [];
        var imageModels = imageCatalogOf(catalog);
        var geo = st.regenGeo || {};
        var hasRefs = resultHasReferences(result);
        var refCount = Array.isArray(result.references) ? result.references.length : 0;
        var need = hasRefs ? 'imageToImage' : 'textToImage';
        var modeLabel = result.mode === 'image' ? '图生图' : (result.mode === 'text-fallback' ? '兼容降级' : '文生图');
        var modelLabel = result.requestedModel || result.model || '自动选择';
        var selectedModel = result.requestedModel || '';
        var promptText = String(result.prompt || '');
        // 上次请求的结局：成功 / 失败 / 已取消 / 仍在生成。失败和取消的请求同样可“重新生成”。
        var outcome = result.outcome || '';
        var outcomeClass = outcome === 'failed' ? 'is-fail' : outcome === 'cancelled' ? 'is-cancel' : outcome === 'running' ? 'is-busy' : 'is-ok';
        var outcomeText = outcome === 'failed' ? '上次失败' : outcome === 'cancelled' ? '上次已取消' : outcome === 'running' ? '上次仍在生成' : outcome === 'done' ? '上次成功' : '';
        var errorText = '';
        if (outcome === 'failed' && result.error) {
          errorText = String(result.error.title || '') + (result.error.message ? (result.error.title ? '：' : '') + String(result.error.message) : '');
        }
        var timeText = '';
        if (result.createdAt) {
          var dt = new Date(result.createdAt);
          if (!isNaN(dt.getTime())) {
            timeText = (dt.getMonth() + 1) + '月' + dt.getDate() + '日 ' +
              String(dt.getHours()).padStart(2, '0') + ':' + String(dt.getMinutes()).padStart(2, '0');
          }
        }

        function optionsInMenu() {
          if (!rootRef.current) return [];
          return Array.prototype.slice.call(rootRef.current.querySelectorAll('[data-ark-regen-option]:not([disabled])'));
        }

        useEffect(function () {
          var root = rootRef.current;
          if (!root) return;
          var target = root.querySelector('[data-ark-regen-option]:not([disabled])');
          if (target) {
            try { target.focus({ preventScroll: true }); } catch (e) { target.focus(); }
          }
        }, [pick]);

        function onKeyDown(ev) {
          var k = ev.key;
          if (k === 'Escape') {
            ev.preventDefault();
            ev.stopPropagation();
            if (ev.stopImmediatePropagation) ev.stopImmediatePropagation();
            if (pick === 'model') setPick('main');
            else props.onClose(true);
            return;
          }
          if (k !== 'ArrowDown' && k !== 'ArrowUp' && k !== 'Home' && k !== 'End') return;
          var list = optionsInMenu();
          if (!list.length) return;
          ev.preventDefault();
          ev.stopPropagation();
          var active = rootRef.current && rootRef.current.getRootNode ? rootRef.current.getRootNode().activeElement : document.activeElement;
          var idx = list.indexOf(active);
          var next = 0;
          if (k === 'ArrowDown') next = (idx + 1) % list.length;
          else if (k === 'ArrowUp') next = idx <= 0 ? list.length - 1 : idx - 1;
          else if (k === 'End') next = list.length - 1;
          try { list[next].focus({ preventScroll: true }); } catch (e) { list[next].focus(); }
        }

        var mainBody = h(Fragment, null,
          h('div', { className: 'ark-regen-prev' },
            h('div', { className: 'ark-regen-prev-cap' },
              h('span', null, '上次请求 · ' + modeLabel + (timeText ? ' · ' + timeText : ''),
                outcomeText ? h('em', { className: 'ark-regen-badge ' + outcomeClass }, outcomeText) : null),
              h('span', null, '模型：' + shortText(modelLabel, 34))
            ),
            h('p', { className: 'ark-regen-prev-prompt', title: promptText }, promptText || '（没有提示词记录）'),
            outcome === 'failed' ? h('p', { className: 'ark-regen-why is-fail', title: errorText }, '失败原因：' + shortText(errorText || '生成失败', 90)) : null,
            outcome === 'cancelled' ? h('p', { className: 'ark-regen-why' }, '上次已取消，可按原样再试一次。') : null,
            outcome === 'running' ? h('p', { className: 'ark-regen-why' }, '上次请求仍在生成，请稍后。') : null
          ),
          h('button', {
            type: 'button', role: 'menuitem', 'data-ark-regen-option': 'same',
            className: 'ark-regen-option primary', onClick: props.onSame
          },
            h('span', { className: 'ark-regen-ic' }, svgIcon('refresh', 15)),
            h('span', { className: 'ark-regen-main' },
              h('span', { className: 'ark-regen-name' }, '原样重新生成'),
              h('span', { className: 'ark-regen-desc' }, hasRefs
                ? ('用上次提示词、' + refCount + ' 张参考图和模型再生成一张')
                : '用上次提示词和模型再生成一张')
            )
          ),
          h('button', {
            type: 'button', role: 'menuitem', 'data-ark-regen-option': 'choose-model',
            className: 'ark-regen-option', onClick: function () { setPick('model'); }
          },
            h('span', { className: 'ark-regen-ic' }, svgIcon('image', 15)),
            h('span', { className: 'ark-regen-main' },
              h('span', { className: 'ark-regen-name' }, '换个模型重新生成'),
              h('span', { className: 'ark-regen-desc' }, '保留提示词' + (hasRefs ? '和参考图' : '') + '，从 ' + imageModels.length + ' 个里选')
            ),
            h('span', { className: 'ark-regen-arrow', 'aria-hidden': 'true' }, svgIcon('chevron', 12))
          ),
          hasRefs ? h('button', {
            type: 'button', role: 'menuitem', 'data-ark-regen-option': 'no-refs',
            className: 'ark-regen-option', onClick: props.onNoRefs
          },
            h('span', { className: 'ark-regen-ic' }, svgIcon('close', 14)),
            h('span', { className: 'ark-regen-main' },
              h('span', { className: 'ark-regen-name' }, '去掉参考图，改用文生图'),
              h('span', { className: 'ark-regen-desc' }, refCount
                ? ('保留提示词，不带上次的 ' + refCount + ' 张参考图')
                : '保留提示词，不带参考图重画')
            )
          ) : null,
          h('button', {
            type: 'button', role: 'menuitem', 'data-ark-regen-option': 'prefill',
            className: 'ark-regen-option', onClick: props.onPrefill
          },
            h('span', { className: 'ark-regen-ic' }, svgIcon('upload', 14)),
            h('span', { className: 'ark-regen-main' },
              h('span', { className: 'ark-regen-name' }, '载入提示词和参考图修改'),
              h('span', { className: 'ark-regen-desc' }, hasRefs
                ? '放回输入框和参考图小窗，改完再发送（不自动生成）'
                : '把提示词放回输入框，改完再发送（不自动生成）')
            )
          )
        );

        var autoRow = h('button', {
          type: 'button', role: 'menuitemradio', 'aria-checked': selectedModel ? 'false' : 'true',
          'data-ark-regen-option': 'model:auto', 'data-model-id': 'auto',
          className: 'ark-mm-option auto ark-regen-model',
          title: '沿用当前设置的“自动选择”。',
          onClick: function () { props.onPickModel('auto'); }
        },
          h('span', { className: 'ark-mm-rank auto', 'aria-hidden': 'true' }, svgIcon('sparkle', 16)),
          h('span', { className: 'ark-mm-main' },
            h('span', { className: 'ark-mm-row1' },
              h('span', { className: 'ark-mm-name' }, '自动匹配（当前设置）',
                !selectedModel ? h('span', { className: 'ark-mm-checkmark' }, svgIcon('check', 12)) : null
              ),
              h('span', { className: 'ark-mm-tag' }, '推荐')
            ),
            h('span', { className: 'ark-mm-desc' }, hasRefs ? '按当前设置自动选图生图模型' : '按当前设置自动选文生图模型')
          )
        );

        var modelRows = imageModels.map(function (m) {
          var ins = imageInsightOfModel(m);
          if (!ins) return null;
          var id = m.id;
          var caps = m.capabilities || {};
          var unsupported = !m.local && caps[need] === false;
          var capLabel = caps.textToImage && caps.imageToImage ? '文 / 图' : (caps.imageToImage ? '仅图' : (caps.textToImage ? '仅文' : '生图'));
          var chosen = selectedModel === id;
          var titleLines = [
            id,
            '实力：' + (ins.rank ? '#' + ins.rank + ' · ' + ins.grade + ' 级 · ' + ins.strength : '未评级 · 自定义接入点'),
            '特点：' + ins.highlights,
            '价格：' + (ins.priceDetail || '以厂商账单为准')
          ];
          if (unsupported) titleLines.push('该模型未声明支持' + (hasRefs ? '图生图（参考图）' : '文生图'));
          return h('button', {
            key: id, type: 'button', role: 'menuitemradio',
            'aria-checked': chosen ? 'true' : 'false',
            'data-ark-regen-option': 'model:' + id, 'data-model-id': id,
            disabled: unsupported,
            className: 'ark-mm-option ark-regen-model',
            title: titleLines.join('\n'),
            onClick: function () { if (!unsupported) props.onPickModel(id); }
          },
            h('span', { className: 'ark-mm-rank tone-' + (ins.tone || 'slate'), 'aria-hidden': 'true' },
              h('b', null, ins.rank ? '#' + ins.rank : '新'),
              h('small', null, ins.grade || '新')
            ),
            h('span', { className: 'ark-mm-main' },
              h('span', { className: 'ark-mm-row1' },
                h('span', { className: 'ark-mm-name' }, ins.displayName,
                  chosen ? h('span', { className: 'ark-mm-checkmark' }, svgIcon('check', 12)) : null
                ),
                h('span', { className: 'ark-mm-tag' }, ins.strength),
                h('span', { className: 'ark-mm-cap' }, unsupported ? '不可用' : capLabel)
              ),
              h('span', { className: 'ark-mm-desc' }, ins.highlights),
              h('span', { className: 'ark-mm-id' }, id)
            ),
            h('span', { className: 'ark-mm-price' },
              h('strong', null, ins.priceLabel),
              h('small', null, ins.custom ? '未收录约价' : '2K 单图约价')
            )
          );
        });

        var header = pick === 'model'
          ? h('div', { className: 'ark-mm-head' },
              h('button', {
                type: 'button', className: 'ark-regen-back', 'data-ark-regen-back': '1',
                onClick: function () { setPick('main'); }
              }, h('span', { className: 'ark-ico' }, svgIcon('chevron', 11)), '返回'),
              h('span', { className: 'ark-mm-title' }, svgIcon('image', 14), '换个模型重新生成',
                h('span', { className: 'ark-mm-count' }, hasRefs ? '· 参考图保留' : '· 文生图')
              ),
              h('span', { className: 'ark-mm-basis' }, '2K 单图约价')
            )
          : h('div', { className: 'ark-mm-head' },
              h('span', { className: 'ark-mm-title' }, svgIcon('refresh', 14), '重新生成',
                h('span', { className: 'ark-mm-count' }, '· 本会话最近一次')
              ),
              h('span', { className: 'ark-mm-basis' }, timeText || '生成新图')
            );

        var body = pick === 'model'
          ? h('div', { className: 'ark-mm-body', role: 'presentation' },
              autoRow,
              imageModels.length ? h('div', { className: 'ark-mm-divider', 'aria-hidden': 'true' }) : null,
              modelRows,
              imageModels.length ? null : h('div', { className: 'ark-regen-empty' },
                '没有可选的生图模型。',
                h('br'),
                '可选“自动匹配”，或到设置刷新模型。'
              )
            )
          : h('div', { className: 'ark-mm-body', role: 'presentation' }, mainBody);

        var footer = pick === 'model'
          ? h('div', { className: 'ark-mm-foot' },
              h('span', null, '选中后重新生成，旧图保留'),
              h('span', null, 'Esc 返回选项')
            )
          : h('div', { className: 'ark-mm-foot' },
              h('span', null, '生成新图，旧图保留'),
              h('span', null, hasRefs ? '沿用历史参考图' : '不带参考图')
            );

        return h('div', {
          ref: rootRef, className: 'ark-model-menu ark-regen-menu', 'data-ark-regen-menu': '1',
          id: 'ark-regen-menu', role: 'menu', 'aria-label': '重新生成和选项', tabIndex: -1, onKeyDown: onKeyDown,
          style: {
            left: (geo.left || 0) + 'px', bottom: (geo.bottom || 0) + 'px',
            width: (geo.width || 420) + 'px', maxHeight: (geo.maxHeight || 520) + 'px'
          }
        }, header, body, footer);
      }

      // 耗时文字独立成小组件：1s tick 只重渲染它自己，不再每秒重渲染整个 DockWeb。
      function BusyElapsedText(props) {
        var info = props.info || {};
        var tickPair = useState(0);
        var setTick = tickPair[1];
        useEffect(function () {
          var t = setInterval(function () { setTick(function (n) { return n + 1; }); }, 1000);
          return function () { clearInterval(t); };
        }, [info.startedAt]);
        var sec = Math.max(0, Math.floor((Date.now() - (info.startedAt || Date.now())) / 1000));
        return h(Fragment, null, (info.background ? '后台生成中' : '生成中') + (sec > 0 ? ' · ' + sec + ' 秒' : '…'));
      }

      function DockWeb(props) {
        var sessionId = props.sessionId;
        var st = useArkStore();
        var enabled = isSessionEnabled(sessionId);
        var input = props.useInput ? props.useInput(function (s) { return s; }) : null;
        var actions = props.inputActions || null;
        var draft = input ? String(input.draft || '') : '';
        var phase = input ? input.phase : 'plain';
        var cfg = st.server && st.server.config;
        var catalog = (st.server && st.server.models) || [];
        var busyInfo = st.busyBySession[sessionId];
        var busy = !!busyInfo;
        var refs = st.refs;
        var refsOpen = st.modal === 'refs';
        var choicePair = useState('');
        var modelChoice = choicePair[0];
        var setModelChoice = choicePair[1];
        var refDragPair = useState(false);
        var refDragOver = refDragPair[0];
        var setRefDragOver = refDragPair[1];
        var prevRefsPair = useRef(0);
        var prevRefs = prevRefsPair.current;
        var modelBtnRef = useRef(null);
        var regenBtnRef = useRef(null);
        var recentResults = (sessionId && st.recentBySession && st.recentBySession[sessionId]) || [];
        var latestResult = recentResults[0] || null;
        var lastRequest = (sessionId && st.lastRequestBySession && st.lastRequestBySession[sessionId]) || null;
        // 「上次请求」优先（失败/取消也算）；没有请求记录时才退回最近一条成功结果。
        var currentRequest = lastRequest || latestResult;
        // 底部「重新生成」按钮：本会话还没生成过照片时不显示（先生成过照片才会在底栏出现）；
        // 生成过的照片底下的「重新生成」入口不受此限制（见 buildViewNode 里的链接）。
        var showRegen = recentResults.length > 0;
        var collapsed = !!st.dockCollapsed;

        useEffect(function () {
          ensureLoaded();
          ensureOverlayHost();
          ensureDockAnchor();
        }, []);

        useEffect(function () {
          if (getState().menuOpen || getState().regenMenuOpen) {
            setState({ menuOpen: false, menuGeo: null, regenMenuOpen: false, regenGeo: null });
          }
          if (sessionId) onDockSession(sessionId);
        }, [sessionId]);

        useEffect(function () {
          if (!cfg || !sessionId) return;
          refreshRecentResults(sessionId);
        }, [sessionId, st.configRev, st.server !== null]);

        useEffect(function () {
          if (!cfg) return;
          setModelChoice(refs && refs.length ? (cfg.imageModel || 'auto') : (cfg.textModel || 'auto'));
        }, [st.configRev, st.server !== null]);

        useEffect(function () {
          if (!cfg) { prevRefsPair.current = refs.length; return; }
          if (prevRefs === 0 && refs.length > 0) setModelChoice(cfg.imageModel || 'auto');
          else if (prevRefs > 0 && refs.length === 0) setModelChoice(cfg.textModel || 'auto');
          prevRefsPair.current = refs.length;
        }, [refs.length]);

        useEffect(function () {
          publishLiveDraft(draft, sessionId);
        }, [draft, sessionId]);

        // 页面刷新 / 重开后：本地若还记着一个进行中的任务，自动接管并恢复轮询，
        // 这样即使用户刷新了页面，也能看到“后台生成中”并拿回已付费的结果。
        useEffect(function () {
          if (!sessionId || !cfg) return;
          if (getState().busyBySession[sessionId]) return;
          var pend = readPendingTask(sessionId);
          if (!pend) return;
          stopTaskPoll(sessionId);
          setBusy(sessionId, {
            startedAt: pend.startedAt || Date.now(),
            prompt: pend.prompt || '',
            refCount: pend.refCount || 0,
            refs: [],
            note: pend.note || '',
            regen: pend.regen === true,
            background: true,
            clientRequestId: pend.clientRequestId
          });
          startTaskPoll(sessionId, pend.clientRequestId);
        }, [sessionId, st.server !== null]);

        useEffect(function () {
          return function () { publishLiveDraft('', null); };
        }, []);

        // 卸载 / 换会话时清掉指向本实例的全局桥接，避免闭包持有已卸载组件的 input/actions。
        useEffect(function () {
          return function () {
            if (activeBridge && activeBridge.sessionId === sessionId) activeBridge = null;
            if (latestDock && latestDock.sessionId === sessionId) latestDock = null;
          };
        }, [sessionId]);

        useEffect(function () {
          function onKeyDown(ev) {
            if (ev.key !== 'Enter' || ev.isComposing || ev.keyCode === 229 || ev.repeat) return;
            if (ev.shiftKey || ev.altKey || (ev.ctrlKey && ev.metaKey)) return;
            if (ev.getModifierState && (ev.getModifierState('AltGraph') || ev.getModifierState('Alt'))) return;
            var L = latestDock;
            if (!L || !L.enabled || !sessionId) return;
            if (L.phase && L.phase !== 'plain') return;
            var card = activeComposerOfTarget(ev.target);
            if (!card) return;
            if (hasVisiblePopup()) return;
            if (!findSendButtonIn(card)) return;
            var text = trimTrailing(L.draft);
            if (!text.trim() || /^\s*\//.test(text)) return;
            ev.preventDefault();
            ev.stopPropagation();
            if (ev.stopImmediatePropagation) ev.stopImmediatePropagation();
            requestGenerateFromDock(sessionId);
          }

          function onClickCapture(ev) {
            if (ev.button !== 0) return;
            var t = ev.target;
            if (!t || !t.closest) return;
            if (t.closest('[data-dsh-ark-ui]')) return;
            var L = latestDock;
            if (!L || !L.enabled || !sessionId) return;
            if (L.phase && L.phase !== 'plain') return;
            var card = t.closest('[data-composer-card]');
            if (!card) return;
            var btn = t.closest('button');
            if (!btn || !card.contains(btn) || !buttonHasSendIcon(btn)) return;
            if (!mounted.dockHost || !card.contains(mounted.dockHost)) return;
            var text = trimTrailing(L.draft);
            if (!text.trim() || /^\s*\//.test(text)) return;
            ev.preventDefault();
            ev.stopPropagation();
            if (ev.stopImmediatePropagation) ev.stopImmediatePropagation();
            requestGenerateFromDock(sessionId);
          }

          window.addEventListener('keydown', onKeyDown, true);
          window.addEventListener('click', onClickCapture, true);
          return function () {
            window.removeEventListener('keydown', onKeyDown, true);
            window.removeEventListener('click', onClickCapture, true);
          };
        }, [sessionId]);

        // 「生成过的照片」底下的三个入口：「↻ 重新生成」按那条历史结果原样重跑一次；
        // 「＋ 用作参考图」把这张生成图取回来当参考图，在输入框写修改要求即可继续图生图；
        // 「✎ 改提示词」把这条的提示词 / 参考图载回输入框，改几个字再发。
        // 与底栏按钮不同：不需要本会话先生成过一次（老照片也有这些入口），也不要求照片生成开关处于开启。
        useEffect(function () {
          if (!sessionId) return;
          function onClickRegenLink(ev) {
            if (ev.button !== 0 && ev.button !== undefined) return;
            var hit = resultActionOf(ev.target);
            if (!hit) return;
            ev.preventDefault();
            ev.stopPropagation();
            if (ev.stopImmediatePropagation) ev.stopImmediatePropagation();
            if (hit.action === 'use-as-ref') useResultAsReference(sessionId, hit.messageId);
            else if (hit.action === 'prefill') prefillByMessageId(sessionId, hit.messageId);
            else regenerateByMessageId(sessionId, hit.messageId);
          }
          window.addEventListener('click', onClickRegenLink, true);
          return function () { window.removeEventListener('click', onClickRegenLink, true); };
        }, [sessionId]);

        // 把「图片拖进输入框」直接当参考图：只在拖入的是图片、且指针落在输入框 / 本插件底栏区域时接管
        // （在 window 的 capture 阶段截住，DSH 的 document 级拖放监听就收不到，不会把它们当普通对话附件）；
        // 文字、非图片文件照旧走 DSH。拖到小窗里仍是小窗自己的 dropzone 接管（modal 打开时这里直接让路）。
        useEffect(function () {
          if (!sessionId) return;
          var over = false;
          function setOver(v) {
            if (over === v) return;
            over = v;
            setRefDragOver(v);
          }
          function resetDshDrag() {
            // DSH 用 document 冒泡事件自行计数 dragActive；被我们拦掉的拖拽它收不到 drop，
            // 补发一个 dragend 让它复位（只影响 DSH 的“拖放文件”全屏遮罩，不会打断真实拖拽）。
            try { window.dispatchEvent(new Event('dragend')); } catch (e) { /* ignore */ }
          }
          function kindOf(ev) {
            if (!ev || !ev.dataTransfer) return '';
            if (getState().modal) return '';
            return imageDragKindOf(ev.dataTransfer);
          }
          function claim(ev) {
            ev.preventDefault();
            ev.stopPropagation();
            if (ev.stopImmediatePropagation) ev.stopImmediatePropagation();
          }
          function inZone(ev) { return pointInComposerDropZone(ev.clientX, ev.clientY); }
          function onDragEnter(ev) {
            if (!kindOf(ev)) return;
            if (!inZone(ev)) { if (over) setOver(false); return; }
            claim(ev);
            try { ev.dataTransfer.dropEffect = 'copy'; } catch (e) { /* ignore */ }
            setOver(true);
          }
          function onDragOver(ev) {
            if (!kindOf(ev)) return;
            if (!inZone(ev)) { if (over) { setOver(false); resetDshDrag(); } return; }
            claim(ev);
            try { ev.dataTransfer.dropEffect = 'copy'; } catch (e) { /* ignore */ }
            setOver(true);
          }
          function onDragLeave(ev) {
            if (over && !inZone(ev)) { setOver(false); resetDshDrag(); }
          }
          function onDrop(ev) {
            var kind = kindOf(ev);
            if (!kind || !inZone(ev)) { if (over) setOver(false); return; }
            var files = [];
            if (kind === 'token') {
              var svc = getFileDragService();
              var f = null;
              try { if (svc && typeof svc.read === 'function') f = svc.read(ev.dataTransfer); } catch (e) { f = null; }
              if (!f || !fileLooksLikeImage(f)) { if (over) setOver(false); return; } // 非图片 → 交还 DSH
              files = [f];
            } else {
              try { files = Array.prototype.slice.call((ev.dataTransfer && ev.dataTransfer.files) || []); } catch (e) { files = []; }
              if (!files.length && ev.dataTransfer && ev.dataTransfer.items) {
                try {
                  for (var di = 0; di < ev.dataTransfer.items.length; di += 1) {
                    var dit = ev.dataTransfer.items[di];
                    if (dit && dit.kind === 'file' && typeof dit.getAsFile === 'function') {
                      var df = dit.getAsFile();
                      if (df) files.push(df);
                    }
                  }
                } catch (e2) { /* ignore */ }
              }
              if (!files.length || !files.every(fileLooksLikeImage)) { if (over) setOver(false); return; } // 兜底：不是图片就交还 DSH
            }
            claim(ev);
            setOver(false);
            resetDshDrag();
            addDroppedReferenceFiles(files, sessionId);
          }
          function onDragEnd() { setOver(false); }
          function onWindowBlur() { setOver(false); }
          // 粘贴图片（Ctrl+V）：只有「照片生成」开启且剪贴板带图片文件时才当参考图（不要求焦点一定在输入框）；
          // 关闭时、纯文本、设置等弹层打开时都不拦，交回 DSH 当普通附件/文本。
          function onPaste(ev) {
            try {
              if (!ev || !ev.clipboardData) return;
              if (getState().modal) return;
              if (!isSessionEnabled(sessionId)) return;
              var cd = ev.clipboardData;
              var files = [];
              if (cd.items && cd.items.length) {
                for (var i = 0; i < cd.items.length; i += 1) {
                  var it = cd.items[i];
                  if (it && it.kind === 'file' && it.type && String(it.type).indexOf('image/') === 0) {
                    var f = typeof it.getAsFile === 'function' ? it.getAsFile() : null;
                    if (f) files.push(f);
                  }
                }
              }
              if (!files.length && cd.files && cd.files.length) {
                files = Array.prototype.slice.call(cd.files).filter(function (f) { return f && fileLooksLikeImage(f); });
              }
              if (!files.length) return;
              ev.preventDefault();
              ev.stopPropagation();
              if (ev.stopImmediatePropagation) ev.stopImmediatePropagation();
              addDroppedReferenceFiles(files, sessionId);
            } catch (e) { /* ignore */ }
          }
          window.addEventListener('dragenter', onDragEnter, true);
          window.addEventListener('dragover', onDragOver, true);
          window.addEventListener('dragleave', onDragLeave, true);
          window.addEventListener('drop', onDrop, true);
          window.addEventListener('dragend', onDragEnd);
          window.addEventListener('blur', onWindowBlur);
          window.addEventListener('paste', onPaste, true);
          return function () {
            window.removeEventListener('dragenter', onDragEnter, true);
            window.removeEventListener('dragover', onDragOver, true);
            window.removeEventListener('dragleave', onDragLeave, true);
            window.removeEventListener('drop', onDrop, true);
            window.removeEventListener('dragend', onDragEnd);
            window.removeEventListener('blur', onWindowBlur);
            window.removeEventListener('paste', onPaste, true);
            setRefDragOver(false);
          };
        }, [sessionId]);

        useEffect(function () {
          if (!st.menuOpen && !st.regenMenuOpen) return;
          function onPointerDown(ev) {
            var path = typeof ev.composedPath === 'function' ? ev.composedPath() : [];
            for (var i = 0; i < path.length; i++) {
              var el = path[i];
              if (el && el.nodeType === 1) {
                if (el.getAttribute('data-ark-model-menu')) return;
                if (el.getAttribute('data-ark-regen-menu')) return;
                var act = el.getAttribute('data-ark-action');
                if (act === 'model' || act === 'regen') return;
              }
            }
            closeModelMenu(false);
            closeRegenMenu(false);
          }
          function onWindowResize() { closeModelMenu(false); closeRegenMenu(false); }
          window.addEventListener('pointerdown', onPointerDown, true);
          window.addEventListener('resize', onWindowResize);
          return function () {
            window.removeEventListener('pointerdown', onPointerDown, true);
            window.removeEventListener('resize', onWindowResize);
          };
        }, [st.menuOpen, st.regenMenuOpen]);

        activeBridge = {
          sessionId: sessionId,
          getDraft: function () { return input ? String(input.draft || '') : ''; },
          setDraft: function (text) { if (actions && typeof actions.setDraft === 'function') return actions.setDraft(text); return false; }
        };
        latestDock = {
          sessionId: sessionId,
          enabled: enabled,
          draft: draft,
          phase: phase,
          modelChoice: modelChoice || '',
          refs: refs,
          busy: busy
        };

        var selected = modelChoice || 'auto';
        var resolved = st.server && st.server.resolved ? (refs.length ? st.server.resolved.image : st.server.resolved.text) : null;
        var resolvedText = resolvedLabel(resolved);
        var currentInfo = resolved ? imageInsightOfModel(pickCatalogModel(catalog, resolved.model)) : null;
        var selectedInfo = selected !== 'auto' ? imageInsightOfModel(pickCatalogModel(catalog, selected)) : null;
        var btnInfo = selected === 'auto' ? currentInfo : selectedInfo;
        var btnRankText = btnInfo ? modelRankChip(btnInfo) : (selected !== 'auto' ? '?' : '');
        // 收起按钮让工具行更宽。模型名不再加「自动 ·」前缀（自动选择的状态仍写在 title、菜单与 aria-label 里）：
        // 否则 DSH 的 composer 量到这一排放不进一行，会把右侧的会话模型选择器挤成只剩一枚图标（看起来像奇怪的小符号）。
        var btnLabelText = selected === 'auto'
          ? (btnInfo ? btnInfo.shortName : '自动选择模型')
          : (btnInfo ? btnInfo.shortName : shortText(selected, 22));
        var modelModeLabel = refs.length ? '图生图模型' : '文生图模型';
        var chosenLabel = selected !== 'auto'
          ? (selectedInfo
              ? '已选 → ' + (selectedInfo.rank ? '#' + selectedInfo.rank + ' ' : '') + selectedInfo.displayName + ' · ' + selectedInfo.priceLabel
              : '已选 → ' + selected)
          : resolvedText;

        var statusKind = 'is-on';
        var statusText = '已开启';
        var statusTitle = '照片生成已开启：' + (refs.length ? '图生图' : '文生图') + ' → ' + chosenLabel;
        var busyText = busy ? h(BusyElapsedText, { info: busyInfo }) : '';
        if (busy) {
          statusKind = 'is-busy';
          statusText = busyText;
          statusTitle = (busyInfo && busyInfo.background ? '后台生成中（完成后自动出现在对话里）：' : '正在生成：') + shortText((busyInfo && busyInfo.prompt) || '', 60);
        } else if (!enabled) {
          statusKind = '';
          statusText = '已关闭';
          statusTitle = '照片生成已关闭：发送将走 DSH 普通对话';
        } else if (!st.server) {
          statusKind = st.loading ? 'is-on' : 'is-warn';
          statusText = st.loading ? '读取配置…' : '配置未加载';
          statusTitle = st.serverError ? ('无法读取插件配置：' + (st.serverError.message || '')) : '正在读取生图插件配置';
        } else if (!cfg.hasApiKey) {
          statusKind = 'is-warn';
          statusText = '待配置 Key';
          statusTitle = '未配置 API Key，点齿轮设置';
        }
        if (refDragOver) {
          statusKind = 'is-drop';
          statusText = '松手添加为参考图';
          statusTitle = '松手加为参考图（最多 ' + MAX_REFS + ' 张，支持 PNG / JPEG / WebP / GIF，单张 ≤ ' + fmtBytes(MAX_REF_BYTES) + '）';
        }

        function closeModelMenu(restoreFocus) {
          if (getState().menuOpen) setState({ menuOpen: false, menuGeo: null });
          if (restoreFocus) {
            setTimeout(function () {
              try { if (modelBtnRef.current) modelBtnRef.current.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
            }, 0);
          }
        }
        function openModelMenu() {
          if (!st.server || busy) return;
          closeRegenMenu(false);
          var btn = modelBtnRef.current;
          if (!btn) return;
          var rect = btn.getBoundingClientRect();
          var card = findActiveComposerCard();
          var floor = card ? card.getBoundingClientRect().top : Math.max(rect.top - 12, 24);
          var width = Math.max(320, Math.min(452, Math.max(rect.width, 392)));
          var left = Math.min(Math.max(10, rect.left), Math.max(10, window.innerWidth - width - 10));
          var bottom = Math.max(10, window.innerHeight - floor + 10);
          var maxHeight = Math.max(180, Math.min(528, floor - 24));
          setState({ menuOpen: true, menuGeo: { left: Math.round(left), bottom: Math.round(bottom), width: Math.round(width), maxHeight: Math.round(maxHeight) } });
        }
        function onModelBtnClick() {
          if (st.menuOpen) closeModelMenu(false);
          else openModelMenu();
        }
        function onToggle() {
          closeModelMenu(false);
          closeRegenMenu(false);
          if (!enabled && cfg && !cfg.hasApiKey) {
            pushNotice('info', '先配置 API Key', '先在设置里填好 API Key，点“测试连接”验证后再保存。');
            ensureOverlayHost();
            openModal('settings');
            return;
          }
          setSessionEnabled(sessionId, !enabled);
        }
        function onCancelBusy() {
          if (!busy) return;
          closeModelMenu(false);
          closeRegenMenu(false);
          cancelGeneration(sessionId);
        }
        function onChooseModel(id) {
          var next = id && id !== 'auto' ? id : 'auto';
          setModelChoice(next);
          closeModelMenu(true);
        }
        function onOpenRefs() {
          closeModelMenu(false);
          closeRegenMenu(false);
          ensureOverlayHost();
          if (st.modal === 'refs') closeModal();
          else { onDockSession(sessionId); openModal('refs'); }
        }
        function onOpenSettings() {
          closeModelMenu(false);
          closeRegenMenu(false);
          ensureOverlayHost();
          openModal('settings');
        }
        function onCollapseDock() {
          closeModelMenu(false);
          closeRegenMenu(false);
          setDockCollapsed(true);
        }
        function onExpandDock() {
          setDockCollapsed(false);
        }

        function closeRegenMenu(restoreFocus) {
          if (getState().regenMenuOpen) setState({ regenMenuOpen: false, regenGeo: null });
          if (restoreFocus) {
            setTimeout(function () {
              try { if (regenBtnRef.current) regenBtnRef.current.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
            }, 0);
          }
        }
        function openRegenMenu() {
          if (!st.server || busy) return;
          closeModelMenu(false);
          if (!currentRequestNow()) {
            refreshRecentResults(sessionId).then(function () {
              if (currentRequestNow()) openRegenMenu();
              else pushNotice('info', '还没有可重新生成的请求', '开启「照片生成」并发送提示词；成功、失败或取消都会记录在这里。');
            });
            return;
          }
          var btn = regenBtnRef.current;
          if (!btn) return;
          var rect = btn.getBoundingClientRect();
          var card = findActiveComposerCard();
          var floor = card ? card.getBoundingClientRect().top : Math.max(rect.top - 12, 24);
          var width = Math.max(340, Math.min(452, Math.max(rect.width, 408)));
          var left = Math.min(Math.max(10, rect.left), Math.max(10, window.innerWidth - width - 10));
          var bottom = Math.max(10, window.innerHeight - floor + 10);
          var maxHeight = Math.max(180, Math.min(540, floor - 24));
          setState({
            regenMenuOpen: true,
            regenGeo: { left: Math.round(left), bottom: Math.round(bottom), width: Math.round(width), maxHeight: Math.round(maxHeight) }
          });
        }
        function onRegenBtnClick() {
          if (st.regenMenuOpen) closeRegenMenu(false);
          else openRegenMenu();
        }
        function currentRequestNow() {
          return currentRequestOf(sessionId);
        }
        function onRegenSame() {
          var rec = currentRequestNow();
          closeRegenMenu(false);
          if (rec) regenerateFromResult(sessionId, rec, {});
        }
        function onRegenPickModel(model) {
          var rec = currentRequestNow();
          closeRegenMenu(false);
          if (rec) regenerateFromResult(sessionId, rec, { model: model });
        }
        function onRegenNoRefs() {
          var rec = currentRequestNow();
          closeRegenMenu(false);
          if (rec) regenerateFromResult(sessionId, rec, { useReferences: false });
        }
        function onRegenPrefill() {
          var rec = currentRequestNow();
          closeRegenMenu(false);
          if (rec) prefillFromResult(sessionId, rec);
        }

        var modelMenuPortal = null;
        if (st.menuOpen && !collapsed) {
          ensureOverlayHost();
          var modelMenuHost = ensureModelMenuMount();
          modelMenuPortal = ReactDOM.createPortal(h(ModelMenu, {
            refsCount: refs.length, selected: selected, onPick: onChooseModel, onClose: closeModelMenu
          }), modelMenuHost);
        }
        var regenMenuPortal = null;
        if (!collapsed && st.regenMenuOpen && showRegen && currentRequest) {
          ensureOverlayHost();
          var regenMenuHost = ensureModelMenuMount();
          regenMenuPortal = ReactDOM.createPortal(h(RegenMenu, {
            result: currentRequest,
            onClose: closeRegenMenu,
            onSame: onRegenSame,
            onPickModel: onRegenPickModel,
            onNoRefs: onRegenNoRefs,
            onPrefill: onRegenPrefill
          }), regenMenuHost);
        }

        // 收起态只露「照片生成」开关 + 一枚向内的展开箭头（不再有图标和文字）。
        // 开关照常切换；箭头（aria-label=展开照片生成选项）点击后展开整排控件。
        var dockCollapsedBtn = h('span', { className: classNames('ark-dock-collapsed', enabled && 'is-on', busy && 'is-busy'), 'data-ark-collapsed': '1' },
          h('button', {
            type: 'button', role: 'switch', 'aria-checked': enabled ? 'true' : 'false',
            'aria-label': '照片生成开关', title: enabled ? '照片生成：已开启（点击关闭）' : '照片生成：已关闭（点击开启）',
            className: 'ark-dock-toggle ark-dock-mini', onClick: onToggle, 'data-ark-action': 'toggle-mini'
          }, h('span', { className: 'ark-track', 'aria-hidden': 'true' })),
          h('button', {
            type: 'button', className: 'ark-dock-reopen', 'aria-label': '展开照片生成选项', 'aria-expanded': 'false',
            title: (busy ? '照片生成：生成中…' : (enabled ? '照片生成：已开启' : '照片生成：已关闭')) + ' · 点击展开',
            onClick: onExpandDock, 'data-ark-action': 'expand'
          }, svgIcon('chevron', 12))
        );

        return h(Fragment, null,
        h('div', { className: classNames('ark-dock-root', refDragOver && 'is-refdrag'), 'data-ark-dock-root': '1', 'data-ark-refdrag': refDragOver ? '1' : undefined },
          h('div', { className: classNames('ark-dock', !enabled && 'is-off', collapsed && 'is-collapsed', refDragOver && 'is-refdrag', busy && 'is-busy') },
            collapsed ? dockCollapsedBtn : h(Fragment, null,
            h('button', {
              type: 'button', role: 'switch', 'aria-checked': enabled ? 'true' : 'false',
              'aria-label': '照片生成开关', title: enabled ? '照片生成：已开启（点击关闭）' : '照片生成：已关闭（点击开启）',
              className: 'ark-dock-toggle', onClick: onToggle, 'data-ark-action': 'toggle'
            },
              h('span', { className: 'ark-track', 'aria-hidden': 'true' }),
              h('span', { className: 'ark-dock-label' },
                h('span', { className: 'ark-dock-label-off' }, '照片生成'),
                h('span', { className: 'ark-dock-label-on' }, '照片生成')
              )
            ),
            h('button', {
              type: 'button', className: classNames('ark-addbtn', refs.length && 'has-refs', refDragOver && 'is-drop'),
              'aria-label': '导入参考图（图生图）', 'aria-expanded': refsOpen ? 'true' : 'false',
              title: refs.length ? '参考图：已添加 ' + refs.length + ' 张（点击打开小窗）' : '添加参考图 / 图生图（点击打开小窗）',
              onClick: onOpenRefs, 'data-ark-action': 'refs'
            },
              svgIcon('plus', 15),
              refs.length ? h('span', { className: 'ark-addcount' }, String(refs.length)) : null
            ),
            h('span', { className: classNames('ark-model-wrap', st.menuOpen && 'is-open'), title: modelModeLabel + '：' + chosenLabel + '。点击选择生图模型（按实力排名，2K 单图约价）' },
              h('button', {
                ref: modelBtnRef, type: 'button', className: 'ark-model-btn',
                'aria-label': refs.length ? '选择图生图模型' : '选择文生图模型',
                'aria-haspopup': 'listbox', 'aria-expanded': st.menuOpen ? 'true' : 'false',
                'aria-controls': st.menuOpen ? 'ark-model-menu' : undefined,
                disabled: !st.server || busy, onClick: onModelBtnClick, 'data-ark-action': 'model'
              },
                btnRankText ? h('span', { className: 'ark-model-rank', 'aria-hidden': 'true' }, btnRankText) : null,
                h('span', { className: 'ark-model-name' }, btnLabelText),
                h('span', { className: 'ark-model-chev' }, svgIcon('chevron', 12))
              )
            ),
            showRegen ? h('button', {
              ref: regenBtnRef, type: 'button',
              className: classNames('ark-regen-btn', st.regenMenuOpen && 'is-open'),
              'aria-label': '重新生成和选项',
              'aria-haspopup': 'menu',
              'aria-expanded': st.regenMenuOpen ? 'true' : 'false',
              'aria-controls': st.regenMenuOpen ? 'ark-regen-menu' : undefined,
              title: currentRequest
                ? ('重新生成 / 选项 · 上次请求：' + shortText(currentRequest.prompt || '', 38))
                : '重新生成 / 选项（本会话还没有上次请求）',
              disabled: !st.server || busy,
              onClick: onRegenBtnClick, 'data-ark-action': 'regen'
            },
              svgIcon('refresh', 13),
              h('span', { className: 'ark-regen-label' }, '重新生成'),
              h('span', { className: 'ark-regen-chev', 'aria-hidden': 'true' }, svgIcon('chevron', 12))
            ) : null,
            h('span', { className: classNames('ark-statuschip', statusKind), title: statusTitle, 'aria-live': 'polite' },
              h('span', { className: 'ark-dot', 'aria-hidden': 'true' }),
              h('span', null, statusText)
            ),
            busy
              ? h('button', {
                  type: 'button', className: 'ark-cancel-btn',
                  'aria-label': '取消这次生成', title: '取消这次生成',
                  onClick: onCancelBusy, 'data-ark-action': 'cancel'
                }, svgIcon('close', 13), '取消')
              : null,
            h('button', {
              type: 'button', className: 'ark-gear', 'aria-label': '生图设置', title: '生图设置',
              onClick: onOpenSettings, 'data-ark-action': 'settings'
            }, svgIcon('gear', 15)),
              h('button', {
                type: 'button', className: 'ark-dock-collapse',
                'aria-label': '缩小照片生成选项', title: '缩小照片生成选项',
                onClick: onCollapseDock, 'data-ark-action': 'collapse'
              }, svgIcon('chevron', 12))
            )
          )
        ),
        modelMenuPortal,
        regenMenuPortal
        );
      }

      // 注册在 conversation.input.left（composer 工具行左侧、「自动审查」之后）。
      // 返回一个不可见锚点占位；真正的 dock 宿主（shadow root）由 ensureDockAnchor
      // 插到锚点后面，因此视觉上与 自动审查 以及工具行里其它按钮同一排。
      function ArkDockSlot(props) {
        if (!mounted.dockMount) ensureDockHost();
        var anchorRef = useRef(null);
        useEffect(function () {
          var a = anchorRef.current;
          if (a && a.parentNode && mounted.dockHost && a.nextSibling !== mounted.dockHost) {
            a.parentNode.insertBefore(mounted.dockHost, a.nextSibling);
            if (!mounted.dockHost.hasAttribute('data-ark-inline')) mounted.dockHost.setAttribute('data-ark-inline', '');
          }
          try { ensureDockAnchor(); } catch (e) { /* ignore */ }
        }, [props.sessionId]);
        return h(Fragment, null,
          h('span', { ref: anchorRef, 'data-ark-dock-anchor': '1', 'aria-hidden': 'true', style: { display: 'none' } }),
          ReactDOM.createPortal(h(DockWeb, { sessionId: props.sessionId, useInput: props.useInput, inputActions: props.inputActions }), mounted.dockMount)
        );
      }

      // 空白新会话（Hero）里没有会话级插槽（conversation.input.left 不渲染），
      // 所以在 conversation.hero.frame 包装层里叠一行小提示：发第一条消息后控件就出现。
      function ArkHeroHintLayer(props) {
        var kids = props && props.children;
        var hero = !!(props && props.hero);
        var pair = useState(''); 
        var tip = pair[0];
        var setTip = pair[1];
        useEffect(function () {
          if (!hero) return undefined;
          var timer = setTimeout(function () {
            var hasDock = !!(mounted.dockHost && mounted.dockHost.isConnected);
            setTip(hasDock ? 'has' : 'none');
          }, 400);
          return function () { clearTimeout(timer); };
        }, [hero]);
        if (!hero) return h(Fragment, null, kids);
        var text = tip === 'has'
          ? '照片生成：开关就在工具行里；把图片拖进或粘贴到输入框可加为参考图。'
          : (tip === 'none' ? '照片生成：发一条消息开始对话后，输入框工具行就会出现入口。' : '');
        if (!text) return h(Fragment, null, kids);
        return h(Fragment, null, kids,
          h('div', {
            'data-ark-hero-hint': '1',
            style: {
              position: 'fixed', left: '50%', bottom: '176px', transform: 'translateX(-50%)',
              zIndex: 30, pointerEvents: 'none', whiteSpace: 'nowrap',
              padding: '4px 12px', borderRadius: '999px', fontSize: '12px', lineHeight: 1.6,
              color: 'var(--dsw-alias-label-secondary, #9fb0c8)',
              background: 'color-mix(in srgb, var(--dsw-alias-bg-layer-1, #1c2434) 82%, transparent)',
              border: '1px solid var(--dsw-alias-border-l2, rgba(255,255,255,.2))',
              backdropFilter: 'blur(10px)'
            }
          }, text)
        );
      }

      /* ======================================================================
       * 参考图小窗（“+” 打开的独立浮层；与主输入框共享草稿状态）
       * ==================================================================== */

      function RefsWindow() {
        var st = useArkStore();
        var live = useLiveDraft();
        var draft = String(live.text || '');
        var sessionId = live.sessionId || st.refSession || null;
        var busy = !!(sessionId && st.busyBySession[sessionId]);
        var cfg = st.server && st.server.config;
        var catalog = (st.server && st.server.models) || [];
        var refs = st.refs;
        var free = Math.max(0, MAX_REFS - refs.length);
        var full = free <= 0;
        var resolved = st.server && st.server.resolved ? st.server.resolved.image : null;
        var resolvedModelInfo = resolved ? pickCatalogModel(catalog, resolved.model) : null;
        var caps = (resolvedModelInfo && resolvedModelInfo.capabilities) || null;
        var fallbackOff = cfg && cfg.fallbackMode === 'off';
        var vision = st.server && st.server.resolved ? st.server.resolved.vision : null;
        var canAutoCaption = !!(vision && vision.model);

        var pairLb = useState(null);
        var lightbox = pairLb[0];
        var setLightbox = pairLb[1];
        var pairDrag = useState(false);
        var dragOver = pairDrag[0];
        var setDragOver = pairDrag[1];
        var pairPos = useState({ right: 24, bottom: 156, maxHeight: 660 });
        var pos = pairPos[0];
        var setPos = pairPos[1];
        var fileRef = useRef(null);

        useEffect(function () {
          var raf = 0;
          var cardEl = null;
          function updatePos() {
            if (document.hidden) return;
            // 缓存 composer 元素：只有它被卸载才重新全量找，避免每次 tick 扫全部卡片。
            if (!cardEl || !cardEl.isConnected) cardEl = findActiveComposerCard();
            if (!cardEl) return;
            var r = cardEl.getBoundingClientRect();
            var next = {
              right: Math.max(12, Math.round(window.innerWidth - r.right)),
              bottom: Math.max(12, Math.round(window.innerHeight - r.top + 10)),
              maxHeight: Math.max(300, Math.min(660, Math.round(r.top - 24)))
            };
            setPos(function (prev) {
              if (prev && Math.abs(prev.right - next.right) < 2 && Math.abs(prev.bottom - next.bottom) < 2 && Math.abs(prev.maxHeight - next.maxHeight) < 2) return prev;
              return next;
            });
          }
          function schedule() {
            if (raf) cancelAnimationFrame(raf);
            raf = requestAnimationFrame(updatePos);
          }
          updatePos();
          window.addEventListener('resize', schedule);
          window.addEventListener('scroll', schedule, true);
          var timer = setInterval(updatePos, 900);
          return function () {
            if (raf) cancelAnimationFrame(raf);
            window.removeEventListener('resize', schedule);
            window.removeEventListener('scroll', schedule, true);
            clearInterval(timer);
          };
        }, []);

        useEffect(function () {
          function onKey(ev) {
            if (ev.key !== 'Escape' || ev.defaultPrevented) return;
            if (lightbox) {
              setLightbox(null);
              ev.preventDefault();
              ev.stopPropagation();
              return;
            }
            closeModal();
          }
          window.addEventListener('keydown', onKey, false);
          return function () { window.removeEventListener('keydown', onKey, false); };
        }, [lightbox]);

        useEffect(function () {
          function preventFileDrop(ev) {
            var dt = ev.dataTransfer;
            if (!dt) return;
            var types = Array.prototype.slice.call(dt.types || []);
            if (types.indexOf('Files') !== -1) ev.preventDefault();
          }
          window.addEventListener('dragover', preventFileDrop);
          window.addEventListener('drop', preventFileDrop);
          return function () {
            window.removeEventListener('dragover', preventFileDrop);
            window.removeEventListener('drop', preventFileDrop);
          };
        }, []);

        function openPicker() {
          if (st.addingRefs) return;
          if (full) {
            var fullMsg = '最多只能添加 ' + MAX_REFS + ' 张参考图，请先移除一张再添加。';
            setState({ refError: fullMsg });
            return;
          }
          if (fileRef.current) {
            try { fileRef.current.value = ''; } catch (e) { /* ignore */ }
            fileRef.current.click();
          }
        }

        function onFileChange(ev) {
          var files = ev.target.files;
          addReferenceFiles(files).catch(function () { /* 读取错误已写入 store */ });
          try { ev.target.value = ''; } catch (e) { /* ignore */ }
        }

        function onDragEnter(ev) {
          ev.preventDefault();
          if (full || st.addingRefs) return;
          setDragOver(true);
        }
        function onDragOver(ev) {
          ev.preventDefault();
          if (ev.dataTransfer) {
            try { ev.dataTransfer.dropEffect = full || st.addingRefs ? 'none' : 'copy'; } catch (e) { /* ignore */ }
          }
        }
        function onDragLeave(ev) {
          if (ev.currentTarget && ev.relatedTarget && ev.currentTarget.contains(ev.relatedTarget)) return;
          setDragOver(false);
        }
        function onDrop(ev) {
          ev.preventDefault();
          ev.stopPropagation();
          setDragOver(false);
          var files = ev.dataTransfer && ev.dataTransfer.files;
          if (!files || !files.length) return;
          addReferenceFiles(files).catch(function () { /* 读取错误已写入 store */ });
        }
        function onDropKey(ev) {
          if (ev.key === 'Enter' || ev.key === ' ') {
            ev.preventDefault();
            openPicker();
          }
        }
        // Keep file drags local to this floating window. The chat's document-level
        // drop listener counts dragenter/dragleave and only clears its full-screen
        // drop overlay when the drop event bubbles back to it. Our dropzone handles
        // the drop itself (and stops it), so without claiming dragenter/dragover at
        // the window boundary that overlay stayed stuck on screen and covered the
        // composer. Text drags are left alone so the note textarea keeps native
        // drag/drop editing.
        function isFileDrag(ev) {
          var dt = ev && ev.dataTransfer;
          if (!dt) return false;
          var types = Array.prototype.slice.call(dt.types || []);
          return types.indexOf('Files') !== -1;
        }
        function claimRefWindowFileDrag(ev) {
          if (!isFileDrag(ev)) return;
          ev.preventDefault();
          ev.stopPropagation();
        }

        function submitFromRefs() {
          var sid = liveDock.sessionId || sessionId;
          var text = trimTrailing(liveDock.text || '');
          if (!sid) return;
          if (busy) {
            pushNotice('info', '正在生成中', '上一张还在生成，请稍候。');
            return;
          }
          if (st.addingRefs) {
            pushNotice('info', '正在读取参考图', '等参考图读取完再生成。');
            return;
          }
          if (!text.trim()) {
            setState({ refError: '先在主输入框写下提示词。' });
            return;
          }
          if (/^\s*\//.test(text)) {
            setState({ refError: '“/” 开头的是命令，请改成普通提示词。' });
            return;
          }
          if (sid && !isSessionEnabled(sid)) setSessionEnabled(sid, true);
          startGeneration(sid, text);
        }

        var promptLabel = draft.trim() ? draft.trim().length + ' 字 · 自动同步' : '尚未输入';
        var resolvedTitle = resolved && resolved.model ? resolvedModelTitle(resolved) : '';
        var modelLine;
        if (!st.server) {
          modelLine = '读取模型配置…';
        } else if (!resolved || !resolved.model) {
          modelLine = '还没有图生图模型，请先到设置里绑定。';
        } else if (caps && caps.imageToImage === true) {
          modelLine = '本次图生图模型：' + resolvedTitle + '；支持参考图。';
        } else if (fallbackOff) {
          modelLine = '本次图生图模型：' + resolvedTitle + '；未确认支持参考图，自动降级已关闭，可能报错。';
        } else {
          modelLine = '本次图生图模型：' + resolvedTitle + '；自动降级时：' + (canAutoCaption ? '视觉转述（' + vision.model + '）→ 失败用描述' : '用你填写的参考图描述') + '，改用文生图。';
        }

        var dropChildren;
        if (st.addingRefs) {
          dropChildren = [
            h('span', { key: 'sp', className: 'ark-dz-ico' }, h('span', { className: 'ark-spin' }, svgIcon('refresh', 15))),
            h('span', { key: 't', className: 'ark-dz-title' }, '读取中…')
          ];
        } else if (refs.length) {
          dropChildren = [
            h('span', { key: 'i', className: 'ark-dz-ico' }, svgIcon('plus', 13)),
            h('span', { key: 't', className: 'ark-dz-title' }, '继续添加'),
            h('span', { key: 's', className: 'ark-dz-sub' }, '还可添加 ' + free + ' 张')
          ];
        } else {
          dropChildren = [
            h('span', { key: 'i', className: 'ark-dz-ico' }, svgIcon('image', 16)),
            h('span', { key: 't', className: 'ark-dz-title' }, '点击或拖入图片'),
            h('span', { key: 's', className: 'ark-dz-sub' }, 'PNG/JPEG/WebP/GIF · ≤' + fmtBytes(MAX_REF_BYTES) + ' · 最多 ' + MAX_REFS + ' 张')
          ];
        }

        var grid = refs.length
          ? h('div', { className: 'ark-ref-grid' }, refs.map(function (r) {
              return h('div', { key: r.id, className: 'ark-ref-card' },
                h('button', {
                  type: 'button', className: 'ark-ref-thumb', title: '点击放大预览',
                  'aria-label': '预览参考图 ' + r.name,
                  onClick: function () { setLightbox({ src: r.dataUrl, name: r.name }); }
                }, h('img', { src: r.thumb || r.dataUrl, alt: r.name, draggable: false })),
                h('button', {
                  type: 'button', className: 'ark-ref-remove', title: '移除这张参考图',
                  'aria-label': '移除参考图 ' + r.name,
                  onClick: function () { removeReference(r.id); }
                }, svgIcon('close', 11)),
                h('div', { className: 'ark-ref-meta' },
                  h('span', { className: 'ark-ref-name', title: r.name }, r.name),
                  h('span', { className: 'ark-ref-dim' }, (r.width || '?') + '×' + (r.height || '?') + ' · ' + fmtBytes(r.size))
                )
              );
            }))
          : null;

        return h(Fragment, null,
          h('div', {
            className: 'ark-refwin', role: 'dialog', 'aria-modal': 'false', 'aria-label': '参考图与图生图',
            style: { right: pos.right + 'px', bottom: pos.bottom + 'px', maxHeight: pos.maxHeight + 'px' },
            'data-ark-window': 'refs',
            onDragEnter: claimRefWindowFileDrag,
            onDragOver: claimRefWindowFileDrag,
            onDrop: claimRefWindowFileDrag
          },
            h('div', { className: 'ark-refwin-head' },
              h('div', null,
                h('h3', { className: 'ark-refwin-title' }, h('span', { className: 'ark-refwin-badge' }, svgIcon('image', 15)), '参考图', refs.length ? h('span', { className: 'ark-count-cyan' }, refs.length + ' / ' + MAX_REFS) : null),
                h('p', { className: 'ark-refwin-sub' }, '参考图只在你点“生成图片”或主界面发送时提交。')
              ),
              h('button', { type: 'button', className: 'ark-iconbtn sm', 'aria-label': '关闭参考图小窗', title: '关闭（Esc）', onClick: closeModal }, svgIcon('close', 14))
            ),
            h('div', { className: 'ark-refwin-body' },
              h('div', null,
                h('div', { className: 'ark-prompt-label' },
                  h('span', null, '当前提示词'),
                  h('span', null, promptLabel)
                ),
                h('div', { className: classNames('ark-prompt-box', !draft.trim() && 'empty') },
                  draft.trim() ? draft : '在主输入框写提示词，这里实时同步。')
              ),
              h('input', {
                ref: fileRef, type: 'file', accept: ACCEPT_ATTR, multiple: true,
                style: { display: 'none' }, tabIndex: -1, 'aria-hidden': 'true',
                onChange: onFileChange, 'data-ark-file-input': '1'
              }),
              h('div', {
                className: classNames('ark-dropzone', refs.length && 'is-compact', dragOver && 'is-drag', (st.addingRefs || full) && 'is-full', st.addingRefs && 'is-busy'),
                role: 'button', tabIndex: 0, 'aria-label': full ? '参考图已满，先移除一张' : '添加参考图文件',
                onClick: openPicker, onKeyDown: onDropKey,
                onDragEnter: onDragEnter, onDragOver: onDragOver, onDragLeave: onDragLeave, onDrop: onDrop,
                'data-ark-dropzone': '1'
              }, dropChildren),
              grid,
              h('label', { className: 'ark-field' },
                h('span', { className: 'ark-field-label' }, '参考图描述', h('span', { className: 'ark-muted', style: { fontWeight: 400 } }, '可选')),
                h('textarea', {
                  className: 'ark-textarea', rows: 2, maxLength: 2000, value: st.note,
                  placeholder: '例：保留人物和发型，背景换成傍晚海边。',
                  onChange: function (ev) { setState({ note: ev.target.value, refError: '' }); },
                  'aria-label': '参考图描述'
                }),
                h('span', { className: 'ark-ref-note' }, '仅在降级为文生图时用：优先视觉模型转述，失败才用这段描述。')
              ),
              h('div', { className: 'ark-vision-line' }, svgIcon('info', 13), h('span', null, modelLine)),
              st.refError ? h('div', { className: 'ark-inline-error', role: 'alert' }, svgIcon('warning', 13), h('span', null, st.refError)) : null
            ),
            h('div', { className: 'ark-refwin-foot' },
              h('span', { className: 'ark-foot-hint' },
                refs.length
                  ? (busy ? '正在生成，请稍候…' : '点“生成图片”或主输入框发送都会图生图。')
                  : (busy ? '正在生成，请稍候…' : '还没有参考图，点上面添加。')),
              h('span', { className: 'ark-foot-actions' },
                refs.length ? h('button', {
                  type: 'button', className: 'ark-btn ghost danger sm', disabled: busy || st.addingRefs,
                  onClick: clearReferences, title: '清空全部参考图'
                }, '清空') : null,
                h('button', {
                  type: 'button', className: 'ark-btn blue sm', disabled: busy || st.addingRefs || !st.server,
                  onClick: submitFromRefs, 'data-ark-action': 'generate-from-refs',
                  title: !draft.trim() ? '请先在主输入框输入提示词' : '用当前提示词和参考图生成图片'
                },
                  busy ? h('span', { className: 'ark-spin' }, svgIcon('refresh', 13)) : svgIcon('image', 13),
                  busy ? '生成中…' : '生成图片'
                )
              )
            )
          ),
          lightbox ? h('div', {
            className: 'ark-lightbox', role: 'dialog', 'aria-modal': 'true', 'aria-label': '参考图预览',
            onClick: function () { setLightbox(null); }
          },
            h('button', {
              type: 'button', className: 'ark-lightbox-close', 'aria-label': '关闭预览',
              onClick: function (ev) { ev.stopPropagation(); setLightbox(null); }
            }, svgIcon('close', 17)),
            h('img', {
              className: 'ark-lightbox-img', src: lightbox.src, alt: lightbox.name || '参考图预览',
              onClick: function (ev) { ev.stopPropagation(); }
            }),
            h('div', { className: 'ark-lightbox-cap' }, lightbox.name || '参考图预览')
          ) : null
        );
      }

      /* ======================================================================
       * 设置表单（同时用于「设置」页的 section 和独立弹窗）
       * ==================================================================== */

      function formFromServer(server) {
        var c = (server && server.config) || {};
        var timeoutMs = Number(c.timeoutMs) || DEFAULT_TIMEOUT_MS;
        return {
          provider: c.provider || 'ark',
          apiKey: '',
          baseUrl: c.baseUrl || '',
          textModel: c.textModel && c.textModel !== 'auto' ? c.textModel : '',
          imageModel: c.imageModel && c.imageModel !== 'auto' ? c.imageModel : '',
          visionModel: c.visionModel && c.visionModel !== 'auto' ? c.visionModel : '',
          myModels: Array.isArray(c.myModels) ? c.myModels.join('\n') : '',
          size: c.size || '2K',
          outputFormat: c.outputFormat || 'jpeg',
          watermark: !!c.watermark,
          timeoutSec: Math.max(10, Math.round(timeoutMs / 1000)),
          fallbackMode: c.fallbackMode === 'off' ? 'off' : 'auto',
          clearApiKey: false
        };
      }

      function parseModelLines(text) {
        var seen = {};
        var out = [];
        String(text || '').split(/[\n,，]+/).forEach(function (raw) {
          var id = raw.trim();
          if (!id || seen[id]) return;
          seen[id] = true;
          out.push(id);
        });
        return out;
      }

      // 保存与「测试连接」共用同一份 config patch 构造，改一处不会漏另一处。
      function buildConfigPatch(form) {
        var patch = {
          provider: String(form.provider || 'ark'),
          baseUrl: String(form.baseUrl || '').trim(),
          textModel: String(form.textModel || '').trim(),
          imageModel: String(form.imageModel || '').trim(),
          visionModel: String(form.visionModel || '').trim(),
          myModels: parseModelLines(form.myModels),
          size: String(form.size || '').trim(),
          outputFormat: form.outputFormat === 'png' ? 'png' : 'jpeg',
          watermark: !!form.watermark,
          timeoutMs: Math.round(Number(form.timeoutSec) * 1000),
          fallbackMode: form.fallbackMode === 'off' ? 'off' : 'auto'
        };
        var key = String(form.apiKey || '').trim();
        if (key) patch.apiKey = key;
        else if (form.clearApiKey) patch.clearApiKey = true;
        return patch;
      }

      function SettingsForm(props) {
        var st = useArkStore();
        var formPair = useState(null);
        var form = formPair[0];
        var setForm = formPair[1];
        var loadedRev = useRef(-1);
        var fbPair = useState(null);
        var feedback = fbPair[0];
        var setFeedback = fbPair[1];
        var busyPair = useState(false);
        var saving = busyPair[0];
        var setSaving = busyPair[1];
        var testPair = useState(false);
        var testing = testPair[0];
        var setTesting = testPair[1];
        var keyVisPair = useState(false);
        var keyVisible = keyVisPair[0];
        var setKeyVisible = keyVisPair[1];
        var listRef = useRef(null);
        if (!listRef.current) listRef.current = 'ark-models-' + Math.random().toString(36).slice(2, 9);
        var datalistId = listRef.current;
        var visionDatalistId = datalistId + '-vision';
        var mountedRef = useRef(true);
        var tabPair = useState('config');
        var settingsTab = tabPair[0];
        var setSettingsTab = tabPair[1];

        useEffect(function () {
          mountedRef.current = true;
          return function () { mountedRef.current = false; };
        }, []);

        useEffect(function () {
          ensureLoaded();
        }, []);

        useEffect(function () {
          if (st.server && st.server.config && loadedRev.current !== st.configRev) {
            loadedRev.current = st.configRev;
            setForm(formFromServer(st.server));
            setKeyVisible(false);
          }
        }, [st.server, st.configRev]);

        var cfg = st.server && st.server.config;
        var catalog = (st.server && st.server.models) || [];

        if (!form) {
          if (st.server && cfg) {
            // 理论上 effect 会在同一帧后填充；先渲染一个占位，避免访问 null。
            return h('div', { className: 'ark-loadstate' }, h('span', { className: 'ark-spin' }, svgIcon('refresh', 15)), '正在载入配置…');
          }
          if (st.loading) {
            return h('div', { className: 'ark-loadstate' }, h('span', { className: 'ark-spin' }, svgIcon('refresh', 15)), '正在读取插件配置…');
          }
          var err = st.serverError || { title: '无法读取插件配置', message: '插件后台暂时不可用。' };
          return h('div', { className: 'ark-settings-empty' },
            svgIcon('warning', 22),
            h('strong', null, err.title || '无法读取插件配置'),
            h('span', null, err.message || ''),
            h('button', {
              type: 'button', className: 'ark-btn sm', onClick: function () {
                loadConfig(true).then(function () { setFeedback(null); }, function () { /* serverError 已写入 */ });
              }
            }, svgIcon('refresh', 13), '重试')
          );
        }

        var providers = (st.server && Array.isArray(st.server.providers) && st.server.providers.length)
          ? st.server.providers
          : [{ id: 'ark', label: '火山方舟', protocol: 'ark', baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', hint: '默认方舟地址；可填代理网关，仅 http(s)，不带查询参数。', sampleModels: ['doubao-seedream-5-5-261028'] }];
        var providerId = form.provider || 'ark';
        var preset = providers[0];
        for (var pi = 0; pi < providers.length; pi += 1) { if (providers[pi].id === providerId) { preset = providers[pi]; break; } }

        function changeProvider(id) {
          var next = null;
          for (var i = 0; i < providers.length; i += 1) { if (providers[i].id === id) next = providers[i]; }
          if (!next || next.id === providerId) return;
          var samples = Array.isArray(next.sampleModels) ? next.sampleModels : [];
          update({
            provider: next.id,
            baseUrl: next.baseUrl || '',
            textModel: '', imageModel: '', visionModel: '',
            myModels: samples.join('\n')
          });
        }

        function update(patch) {
          setForm(function (f) { return Object.assign({}, f, patch); });
          if (feedback) setFeedback(null);
        }

        function fail(title, message, hint) {
          setFeedback({ kind: 'err', title: title, message: message || '', hint: hint || '' });
        }

        async function submit(ev) {
          if (ev && ev.preventDefault) ev.preventDefault();
          if (saving) return;
          var baseUrl = String(form.baseUrl || '').trim();
          if (!baseUrl) { fail('Base URL 不能为空', '填写所选厂商的 API 地址。'); return; }
          if (!/^https?:\/\//i.test(baseUrl)) { fail('Base URL 格式不正确', '需以 http:// 或 https:// 开头，如 https://api.openai.com/v1。'); return; }
          var timeoutSec = Number(form.timeoutSec);
          if (!isFinite(timeoutSec) || timeoutSec < 10 || timeoutSec > 600) { fail('超时时间无效', '超时时间需要在 10 到 600 秒之间。'); return; }
          var models = parseModelLines(form.myModels);
          if (models.length > 100) { fail('本地模型太多', '本地模型列表最多 100 个。'); return; }
          if (!/^(?:1K|1\.5K|2K|4K|[1-9]\d{2,3}x[1-9]\d{2,3})$/i.test(String(form.size || '').trim())) {
            fail('图片尺寸无效', '1K / 1.5K / 2K / 4K，或“宽x高”（如 2048x2048）');
            return;
          }
          var patch = buildConfigPatch(form);
          setSaving(true);
          setFeedback(null);
          try {
            var data = await saveConfig(patch);
            if (!mountedRef.current) return;
            setSaving(false);
            var msg = '已生效，无需刷新。';
            if (data && data.warning) msg += ' ' + (data.warning.message || '在线信息未刷新，本地配置仍可用。');
            setFeedback({ kind: 'ok', title: '配置已保存', message: msg });
            if (props && typeof props.onSaved === 'function') props.onSaved(data);
          } catch (e) {
            if (!mountedRef.current) return;
            setSaving(false);
            var info = errorInfo(e);
            setFeedback({ kind: 'err', title: info.title || '保存配置失败', message: info.message || '', hint: info.hint || '' });
          }
        }

        async function doRefresh() {
          if (st.modelsBusy) return;
          setFeedback({ kind: 'info', title: '正在刷新模型列表…', message: '访问所选厂商的在线模型接口；失败时保留本地模型。' });
          var res = await refreshModels();
          if (!mountedRef.current) return;
          if (res.ok) {
            var data = res.data || {};
            var list = data.models || [];
            setFeedback({ kind: 'ok', title: '模型列表已刷新', message: '在线模型共 ' + list.length + ' 个，其中 ' + imageCatalogOf(list).length + ' 个生图模型已同步到下拉框。' });
          } else {
            var e = res.error || {};
            setFeedback({ kind: 'err', title: e.title || '刷新在线模型列表失败', message: e.message || '连不上在线接口，已保留本地模型。', hint: e.hint || '本机模型仍可用，也可手动填模型 ID / 接入点 ID。' });
          }
        }

        // 用当前表单里的 Key / Base URL 请求方舟的模型列表接口做一次真实连通性测试。
        // 只读、不写盘、不扣费；比保存后再生成更容易定位 Key 与地址的问题。
        async function doTest() {
          if (testing || saving) return;
          var baseUrl = String(form.baseUrl || '').trim();
          if (!baseUrl) { fail('Base URL 不能为空', '先填 Base URL 再测试。'); return; }
          if (!/^https?:\/\//i.test(baseUrl)) { fail('Base URL 格式不正确', '需以 http:// 或 https:// 开头。'); return; }
          var timeoutSec = Number(form.timeoutSec);
          if (!isFinite(timeoutSec) || timeoutSec < 10 || timeoutSec > 600) { fail('超时时间无效', '超时时间需要在 10 到 600 秒之间。'); return; }
          var patch = buildConfigPatch(form);
          setTesting(true);
          setFeedback({ kind: 'info', title: '正在测试连接…', message: '用当前表单的 Key / Base URL 查模型列表（免费）。' });
          try {
            var data = await api('/config/test', { method: 'POST', body: patch });
            if (!mountedRef.current) return;
            setTesting(false);
            setFeedback({
              kind: 'ok', title: '连接成功',
              message: '已连上 ' + data.baseUrl + '，看到 ' + (data.modelsCount || 0) + ' 个模型，耗时 ' + (data.latencyMs || 0) + ' ms，可放心保存。'
            });
          } catch (e) {
            if (!mountedRef.current) return;
            setTesting(false);
            var info = errorInfo(e);
            setFeedback({ kind: 'err', title: info.title || '测试连接失败', message: info.message || '', hint: info.hint || '常见原因：Key 无效、Base URL 有误或网络不通。' });
          }
        }

        function doReset() {
          setForm(formFromServer(st.server));
          setFeedback(null);
        }

        var imageCatalogForList = imageCatalogOf(catalog);
        var visionCatalogForList = catalog.filter(function (m) { return m && m.id && m.capabilities && m.capabilities.vision; });
        var resolved = st.server.resolved || {};
        var fetchedText = '本机配置';
        if (st.server.fetchedAt) {
          try { fetchedText = '在线刷新于 ' + new Date(st.server.fetchedAt).toLocaleString(); } catch (e2) { /* ignore */ }
        }

        var feedbackNode = feedback ? h('div', {
          className: 'ark-settings-feedback ' + (feedback.kind === 'ok' ? 'ok' : feedback.kind === 'err' ? 'err' : 'info'),
          role: feedback.kind === 'err' ? 'alert' : 'status'
        },
          svgIcon(feedback.kind === 'ok' ? 'check' : feedback.kind === 'err' ? 'warning' : 'info', 14),
          h('div', { className: 'ark-settings-feedback-body' },
            h('div', null, h('strong', null, feedback.title || ''), feedback.message ? ' ' + feedback.message : ''),
            feedback.hint ? h('div', { className: 'ark-settings-feedback-hint' }, feedback.hint) : null
          )
        ) : null;

        function changeTab(next, ev) {
          if (next === settingsTab) return;
          setSettingsTab(next);
          try {
            var modalEl = ev && ev.currentTarget && ev.currentTarget.closest ? ev.currentTarget.closest('.ark-modal') : null;
            var scroller = modalEl ? modalEl.querySelector('.ark-modal-body') : null;
            if (scroller) scroller.scrollTop = 0;
          } catch (e3) { /* ignore */ }
        }

        var tabBar = h('div', { className: 'ark-tabs', role: 'tablist', 'aria-label': '设置分区' },
          h('button', {
            type: 'button', role: 'tab', className: 'ark-tab' + (settingsTab === 'config' ? ' is-active' : ''), 'aria-selected': settingsTab === 'config',
            onClick: function (ev) { changeTab('config', ev); }
          }, svgIcon('sliders', 14), '模型与连接'),
          h('button', {
            type: 'button', role: 'tab', className: 'ark-tab' + (settingsTab === 'results' ? ' is-active' : ''), 'aria-selected': settingsTab === 'results',
            onClick: function (ev) { changeTab('results', ev); }
          }, svgIcon('grid', 14), '结果与空间')
        );

        // 配置字段全部收进数组：标签页切换只换 pane，hooks 顺序不变。
        var configChildren = [
          h('datalist', { id: datalistId }, imageCatalogForList.map(function (m) { return h('option', { key: m.id, value: m.id }); })),
          h('datalist', { id: visionDatalistId }, visionCatalogForList.map(function (m) { return h('option', { key: m.id, value: m.id }); })),
          h('label', { className: 'ark-field span2' },
            h('span', { className: 'ark-field-label' }, '模型厂商',
              h('span', { className: 'ark-muted', style: { fontWeight: 400 } }, preset.protocol === 'ark' ? '方舟原生协议' : (preset.protocol === 'gemini' ? 'Gemini 协议' : 'OpenAI 兼容协议'))
            ),
            h('select', {
              className: 'ark-input', value: providerId, disabled: saving, 'aria-label': '模型厂商', 'data-ark-provider-select': '1',
              onChange: function (ev) { changeProvider(ev.target.value); }
            }, providers.map(function (p) {
              return h('option', { key: p.id, value: p.id }, p.label);
            })),
            h('span', { className: 'ark-field-hint' }, '换厂商会套用它的默认 Base URL 与示例模型；已保存的 Key 不随厂商切换，请为新厂商填对应的 Key。')
          ),
          !cfg.hasApiKey ? h('div', { className: 'ark-guide', 'data-ark-guide': '1' },
            h('div', { className: 'ark-guide-step' }, h('b', null, '1'), '粘贴 ' + preset.label + ' 的 API Key'),
            h('div', { className: 'ark-guide-step' }, h('b', null, '2'), '点“测试连接”验证（免费）'),
            h('div', { className: 'ark-guide-step' }, h('b', null, '3'), '保存后回对话开启“照片生成”')
          ) : null,
          h('div', { className: 'ark-form-grid' },
            h('label', { className: 'ark-field span2' },
              h('span', { className: 'ark-field-label' }, preset.label + ' API Key',
                cfg.hasApiKey
                  ? h('span', { style: { color: 'var(--ark-ok)', fontSize: '11px', fontWeight: 500, display: 'inline-flex', alignItems: 'center', gap: '3px' } }, svgIcon('check', 11), '已配置' + (cfg.apiKeyHint ? ' · ' + cfg.apiKeyHint : ''))
                  : h('span', { style: { color: 'var(--ark-warn)', fontSize: '11px', fontWeight: 500 } }, '尚未配置')
              ),
              h('div', { className: 'ark-password-wrap' },
                h('input', {
                  className: 'ark-input', type: keyVisible ? 'text' : 'password', value: form.apiKey,
                  placeholder: cfg.hasApiKey ? '已保存；留空不改，输入新 Key 可替换' : '粘贴你的 ' + preset.label + ' API Key',
                  autoComplete: 'new-password', spellCheck: false, disabled: saving,
                  onChange: function (ev) {
                    var v = ev.target.value;
                    update({ apiKey: v, clearApiKey: v ? false : form.clearApiKey });
                  },
                  'aria-label': preset.label + ' API Key'
                }),
                h('button', {
                  type: 'button', className: 'ark-password-toggle', tabIndex: -1,
                  onClick: function () { setKeyVisible(function (v) { return !v; }); }
                }, keyVisible ? '隐藏' : '显示')
              ),
              cfg.hasApiKey && !form.apiKey ? h('label', { className: 'ark-check', style: { marginTop: '2px' } },
                h('input', {
                  type: 'checkbox', checked: !!form.clearApiKey, disabled: saving,
                  onChange: function (ev) { update({ clearApiKey: ev.target.checked, apiKey: ev.target.checked ? '' : form.apiKey }); }
                }),
                '清除已保存的 API Key'
              ) : null,
              h('span', { className: 'ark-field-hint' }, '只存本机，不回显、不写进对话。')
            ),
            h('label', { className: 'ark-field span2' },
              h('span', { className: 'ark-field-label' }, 'Base URL'),
              h('input', {
                className: 'ark-input', type: 'url', value: form.baseUrl, disabled: saving, spellCheck: false,
                placeholder: preset.baseUrl || 'https://…/v1',
                onChange: function (ev) { update({ baseUrl: ev.target.value }); },
                'aria-label': 'Base URL'
              }),
              h('span', { className: 'ark-field-hint' }, preset.hint || '所选厂商的 API 地址；可填代理网关，仅 http(s)，不带查询参数。')
            )
          ),
          h('div', { className: 'ark-form-subhead' },
            h('span', { className: 'ark-form-subhead-title' }, '模型绑定'),
            h('span', { className: 'ark-form-note' }, '仅列生图模型 · 留空自动识别')
          ),
          h('div', { className: 'ark-form-grid cols-3' },
            h('label', { className: 'ark-field' },
              h('span', { className: 'ark-field-label' }, '文生图默认模型'),
              h('input', {
                className: 'ark-input', type: 'text', list: datalistId, value: form.textModel, disabled: saving,
                placeholder: '留空 = 自动识别', spellCheck: false,
                onChange: function (ev) { update({ textModel: ev.target.value }); }
              }),
              h('span', { className: 'ark-field-hint' }, '下拉选，或填模型 ID / ep-… 接入点。')
            ),
            h('label', { className: 'ark-field' },
              h('span', { className: 'ark-field-label' }, '图生图默认模型'),
              h('input', {
                className: 'ark-input', type: 'text', list: datalistId, value: form.imageModel, disabled: saving,
                placeholder: '留空 = 自动识别', spellCheck: false,
                onChange: function (ev) { update({ imageModel: ev.target.value }); }
              }),
              h('span', { className: 'ark-field-hint' }, '建议选支持参考图（图生图 / 图片编辑）的模型。')
            ),
            h('label', { className: 'ark-field' },
              h('span', { className: 'ark-field-label' }, '视觉转述模型'),
              h('input', {
                className: 'ark-input', type: 'text', list: visionDatalistId, value: form.visionModel, disabled: saving,
                placeholder: '留空 = 关闭自动转述', spellCheck: false,
                onChange: function (ev) { update({ visionModel: ev.target.value }); }
              }),
              h('span', { className: 'ark-field-hint' }, '降级时转述参考图；没有可留空，改用手写描述。')
            )
          ),
          h('label', { className: 'ark-field' },
            h('span', { className: 'ark-field-label' }, '本机模型列表',
              h('span', { className: 'ark-muted', style: { fontWeight: 400 } }, '每行一个，可逗号分隔')),
            h('textarea', {
              className: 'ark-textarea', rows: 2, value: form.myModels, disabled: saving, spellCheck: false,
              placeholder: '例如：\n' + ((preset.sampleModels && preset.sampleModels.length) ? preset.sampleModels.join('\n') : 'gpt-image-1\nmodel-id'),
              onChange: function (ev) { update({ myModels: ev.target.value }); }
            }),
            h('span', { className: 'ark-field-hint' }, '保存后与在线列表合并去重；生图模型会进入下拉菜单（未收录按“未评级”）。')
          ),
          h('div', { className: 'ark-form-inline', style: { justifyContent: 'space-between' } },
            h('span', { className: 'ark-form-note' }, '模型库：' + catalog.length + ' 个 · 生图模型 ' + imageCatalogForList.length + ' 个 · ' + fetchedText),
            h('button', {
              type: 'button', className: 'ark-btn sm', disabled: st.modelsBusy || saving,
              onClick: doRefresh, 'data-ark-action': 'refresh-models'
            },
              st.modelsBusy ? h('span', { className: 'ark-spin' }, svgIcon('refresh', 13)) : svgIcon('refresh', 13),
              st.modelsBusy ? '刷新中…' : '刷新模型列表'
            )
          ),
          h('div', { className: 'ark-form-subhead' },
            h('span', { className: 'ark-form-subhead-title' }, '生成参数'),
            h('span', { className: 'ark-form-note' }, '对新请求生效')
          ),
          h('div', { className: 'ark-form-grid' },
            h('label', { className: 'ark-field' },
              h('span', { className: 'ark-field-label' }, '图片尺寸'),
              h('input', {
                className: 'ark-input', type: 'text', value: form.size, disabled: saving, spellCheck: false,
                placeholder: '2K / 1.5K / 4K / 2048x2048',
                onChange: function (ev) { update({ size: ev.target.value }); }
              }),
              h('span', { className: 'ark-field-hint' }, '1K / 1.5K / 2K / 4K，或“宽x高”')
            ),
            h('label', { className: 'ark-field' },
              h('span', { className: 'ark-field-label' }, '输出格式'),
              h('select', {
                className: 'ark-input', value: form.outputFormat, disabled: saving,
                onChange: function (ev) { update({ outputFormat: ev.target.value }); }
              },
                h('option', { value: 'jpeg' }, 'JPEG（推荐）'),
                h('option', { value: 'png' }, 'PNG（无损）')
              )
            ),
            h('label', { className: 'ark-field' },
              h('span', { className: 'ark-field-label' }, '单次超时（秒）'),
              h('input', {
                className: 'ark-input', type: 'number', min: 10, max: 600, step: 1, value: form.timeoutSec, disabled: saving,
                onChange: function (ev) { update({ timeoutSec: ev.target.value }); }
              }),
              h('span', { className: 'ark-field-hint' }, '10–600 秒；图生图建议 ≥120。')
            ),
            h('label', { className: 'ark-field' },
              h('span', { className: 'ark-field-label' }, '图生图自动降级'),
              h('select', {
                className: 'ark-input', value: form.fallbackMode, disabled: saving,
                onChange: function (ev) { update({ fallbackMode: ev.target.value }); }
              },
                h('option', { value: 'auto' }, '自动降级（推荐）'),
                h('option', { value: 'off' }, '关闭（仅原生）')
              ),
              h('span', { className: 'ark-field-hint' }, '仅模型拒绝参考图时触发：先转述或手写描述，再文生图。')
            )
          ),
          h('label', { className: 'ark-check' },
            h('input', {
              type: 'checkbox', checked: !!form.watermark, disabled: saving,
              onChange: function (ev) { update({ watermark: ev.target.checked }); }
            }),
            '添加' + (preset.id === 'ark' ? '方舟' : '') + '水印'
          ),
          h('div', null,
            h('div', { className: 'ark-form-subhead', style: { marginTop: 0 } },
              h('span', { className: 'ark-form-subhead-title' }, '当前生效的模型')
            ),
            h('div', { className: 'ark-resolved-grid', style: { marginTop: '8px' } },
              h('div', { className: 'ark-resolved-card', title: (resolved.text && resolved.text.reason) || '' },
                h('div', { className: 'ark-resolved-label' }, '文生图'),
                h('div', { className: 'ark-resolved-value' }, resolvedLabel(resolved.text))
              ),
              h('div', { className: 'ark-resolved-card', title: (resolved.image && resolved.image.reason) || '' },
                h('div', { className: 'ark-resolved-label' }, '图生图'),
                h('div', { className: 'ark-resolved-value' }, resolvedLabel(resolved.image))
              ),
              h('div', { className: 'ark-resolved-card', title: (resolved.vision && resolved.vision.reason) || '' },
                h('div', { className: 'ark-resolved-label' }, '视觉转述'),
                h('div', { className: 'ark-resolved-value' }, resolvedLabel(resolved.vision))
              )
            )
          ),
          feedbackNode,
          h('div', { className: 'ark-settings-actions' },
            h('button', {
              type: 'button', className: 'ark-btn', disabled: testing || saving || st.modelsBusy,
              onClick: doTest, 'data-ark-action': 'test-config', title: '用当前表单的 Key / Base URL 查模型（免费）'
            },
              testing ? h('span', { className: 'ark-spin' }, svgIcon('refresh', 13)) : svgIcon('sparkle', 13),
              testing ? '测试中…' : '测试连接'
            ),
            h('button', { type: 'button', className: 'ark-btn ghost sm', onClick: doReset, disabled: saving || st.modelsBusy }, '撤销更改'),
            h('button', { type: 'submit', className: 'ark-btn blue', disabled: saving || st.modelsBusy, 'data-ark-action': 'save-config' },
              saving ? h('span', { className: 'ark-spin' }, svgIcon('refresh', 13)) : svgIcon('check', 13),
              saving ? '保存中…' : '保存配置'
            )
          ),
          h('p', { className: 'ark-wish', 'data-ark-wish': '1' }, '当你不会时请向你的Harness许愿')
        ];

        return h('form', {
          className: 'ark-settings-form', autoComplete: 'off', noValidate: true,
          onSubmit: submit, 'data-ark-settings-form': '1'
        },
          tabBar,
          settingsTab === 'config'
            ? h('div', { className: 'ark-tabpane', 'data-ark-pane': 'config', role: 'tabpanel', 'aria-label': '模型与连接' }, ...configChildren)
            : h('div', { className: 'ark-tabpane', 'data-ark-pane': 'results', role: 'tabpanel', 'aria-label': '结果与空间' },
                h(ResultsManager, null),
                h('p', { className: 'ark-wish', 'data-ark-wish': '1' }, '当你不会时请向你的Harness许愿')
              )
        );
      }

      // 删除/清理都不可恢复：按钮说明与确认框都要把「整组会一起删」讲清楚。
      function resultDeleteInfo(r) {
        var n = Number(r && r.count);
        if (!isFinite(n) || n < 1) n = 1;
        n = Math.floor(n);
        if (n > 1) {
          return {
            count: n, grouped: true,
            title: '删除这组结果（共 ' + n + ' 张，图片文件一并删除）',
            confirm: '这条结果属于一组 ' + n + ' 张，会整组一起删除，图片文件也会被删除，且不可恢复。\n\n确定删除这组结果吗？'
          };
        }
        return {
          count: 1, grouped: false,
          title: '删除这条结果（图片文件一并删除）',
          confirm: '删除后图片文件会被一并删除，且不可恢复。\n\n确定删除这条结果吗？'
        };
      }

      function cleanupConfirmText(kind, keep, stats) {
        if (kind === 'orphans') {
          var oc = Number((stats && stats.orphans && stats.orphans.count) || 0);
          var ob = Number((stats && stats.orphans && stats.orphans.bytes) || 0);
          return '将删除 ' + oc + ' 个未被任何结果或上次请求引用的图片文件（' + fmtBytes(ob) + '），且不可恢复。\n\n确定清理未引用文件吗？';
        }
        var k = Number(keep);
        var rc = Number((stats && stats.results && stats.results.count) || 0);
        return '当前共 ' + rc + ' 条结果。清理旧结果会只保留最近 ' + k + ' 条（同一组的多张会整组保留，所以可能略多于 ' + k + ' 条）；其余结果连同图片文件会被删除，且不可恢复。\n\n确定清理旧结果吗？';
      }

      function ResultsManager() {
        var s1 = useState(null); var stats = s1[0]; var setStats = s1[1];
        var s2 = useState([]); var list = s2[0]; var setList = s2[1];
        var s3 = useState(''); var busy = s3[0]; var setBusy = s3[1];
        var s4 = useState(null); var fb = s4[0]; var setFb = s4[1];
        var s5 = useState('20'); var keepText = s5[0]; var setKeepText = s5[1];
        var s6 = useState(false); var open = s6[0]; var setOpen = s6[1];
        var s7 = useState(24); var visible = s7[0]; var setVisible = s7[1];
        var s8 = useState(''); var query = s8[0]; var setQuery = s8[1];
        var s9 = useState(null); var confirmReq = s9[0]; var setConfirmReq = s9[1];
        var mounted = useRef(true);
        var confirmResolve = useRef(null);
        var confirmCancelRef = useRef(null);
        useEffect(function () {
          mounted.current = true;
          return function () {
            mounted.current = false;
            if (confirmResolve.current) { var pending = confirmResolve.current; confirmResolve.current = null; pending(false); }
          };
        }, []);

        // 0.6.0：确认框改在插件自己的浮层里渲染（不再调用 window.confirm 弹系统对话框），
        // 跟随浅/深主题、不阻塞页面；Esc 取消、默认焦点落在「取消」上，Tab 到「确定」回车才执行。
        function askConfirmLocal(text) {
          return new Promise(function (resolve) {
            var prev = confirmResolve.current;
            confirmResolve.current = resolve;
            setConfirmReq({ text: text });
            if (prev) prev(false);
          });
        }
        function settleConfirm(ok) {
          var resolve = confirmResolve.current;
          confirmResolve.current = null;
          setConfirmReq(null);
          if (resolve) resolve(!!ok);
        }
        useEffect(function () {
          if (!confirmReq) return undefined;
          var timer = null;
          try { timer = setTimeout(function () { if (confirmCancelRef.current && confirmCancelRef.current.focus) confirmCancelRef.current.focus(); }, 40); } catch (e) { /* ignore */ }
          function onKey(ev) {
            if (ev.key !== 'Escape') return;
            ev.preventDefault();
            if (ev.stopImmediatePropagation) ev.stopImmediatePropagation();
            ev.stopPropagation();
            settleConfirm(false);
          }
          window.addEventListener('keydown', onKey, true);
          return function () {
            try { clearTimeout(timer); } catch (e) { /* ignore */ }
            window.removeEventListener('keydown', onKey, true);
          };
        }, [confirmReq]);

        function refresh() {
          api('/storage').then(function (d) { if (d && d.ok) setStats(d.stats); }).catch(function () { /* ignore */ });
          // limit=200 与 MAX_RESULTS 对齐：第 101–200 条也要能看到、搜到、删掉。
          api('/results?limit=200').then(function (d) { if (d && d.ok) setList(d.results || []); }).catch(function () { /* ignore */ });
        }
        useEffect(function () { if (open) refresh(); }, [open]);
        useEffect(function () { setOpen(true); }, []);

        async function run(kind) {
          if (busy) return;
          var keep = parseInt(keepText, 10);
          if (kind === 'old' && (!isFinite(keep) || keep < 1 || keep > 200)) { setFb({ kind: 'err', text: '保留条数需在 1–200 之间。' }); return; }
          var ok = await askConfirmLocal(cleanupConfirmText(kind, keep, stats));
          if (!ok || !mounted.current) return;
          setBusy(kind); setFb(null);
          var p = kind === 'old'
            ? api('/results/cleanup', { method: 'POST', body: { mode: 'old', keep: keep } })
            : api('/results/cleanup', { method: 'POST', body: { mode: 'orphans' } });
          p.then(function (d) {
            if (!mounted.current) return;
            if (kind === 'orphans') setFb({ kind: 'ok', text: '已清理未引用文件 ' + d.removed + ' 个（' + fmtBytes(d.bytes || 0) + '）。' });
            else setFb({ kind: 'ok', text: '已清理旧结果 ' + d.removed + ' 条（保留最近 ' + d.keep + ' 条）。' });
            refresh();
          }).catch(function (e) { if (mounted.current) setFb({ kind: 'err', text: (e && e.message) || '操作失败' }); })
            .finally(function () { if (mounted.current) setBusy(''); });
        }

        async function remove(id) {
          if (busy) return;
          var target = null;
          for (var i = 0; i < list.length; i += 1) { if (list[i] && list[i].id === id) { target = list[i]; break; } }
          var ok = await askConfirmLocal(resultDeleteInfo(target).confirm);
          if (!ok || !mounted.current) return;
          setBusy('del:' + id); setFb(null);
          api('/results/delete', { method: 'POST', body: { id: id } }).then(function (d) {
            if (!mounted.current) return;
            setFb({ kind: 'ok', text: '已删除 ' + (d.deletedCount || 1) + ' 条结果。' });
            refresh();
          }).catch(function (e) { if (mounted.current) setFb({ kind: 'err', text: (e && e.message) || '删除失败' }); })
            .finally(function () { if (mounted.current) setBusy(''); });
        }

        var st0 = stats || { results: { count: 0, bytes: 0 }, orphans: { count: 0, bytes: 0 }, images: { count: 0, bytes: 0 } };
        var q = String(query || '').trim().toLowerCase();
        var filtered = q ? list.filter(function (r) {
          return ((r && r.prompt ? r.prompt : '') + '\n' + (r && r.referenceNote ? r.referenceNote : '')).toLowerCase().indexOf(q) !== -1;
        }) : list;
        var shown = filtered.slice(0, visible);
        var statResults = st0.results || { count: 0, bytes: 0 };
        var statOrphans = st0.orphans || { count: 0, bytes: 0 };
        var statImages = st0.images || { count: 0, bytes: 0 };
        function clearSearch() { setQuery(''); setVisible(24); }
        return h('div', { className: 'ark-mgr', 'data-ark-mgr': '1' },
          h('div', { className: 'ark-mgr-head' },
            h('span', { className: 'ark-form-subhead-title' }, '结果与空间'),
            h('button', { type: 'button', className: 'ark-btn ghost sm', onClick: refresh, title: '刷新统计' }, svgIcon('refresh', 12), '刷新')
          ),
          h('div', { className: 'ark-mgr-stats-grid', 'aria-label': '存储统计' },
            h('div', { className: 'ark-stat' },
              h('div', { className: 'ark-stat-label' }, '结果'),
              h('div', { className: 'ark-stat-num' }, String(statResults.count), h('small', null, '条')),
              h('div', { className: 'ark-stat-sub' }, fmtBytes(statResults.bytes))
            ),
            h('div', { className: 'ark-stat' },
              h('div', { className: 'ark-stat-label' }, '未引用文件'),
              h('div', { className: 'ark-stat-num' }, String(statOrphans.count), h('small', null, '个')),
              h('div', { className: 'ark-stat-sub' }, fmtBytes(statOrphans.bytes) + (statOrphans.count ? ' · 可清理' : ''))
            ),
            h('div', { className: 'ark-stat' },
              h('div', { className: 'ark-stat-label' }, '图片文件'),
              h('div', { className: 'ark-stat-num' }, String(statImages.count), h('small', null, '个')),
              h('div', { className: 'ark-stat-sub' }, fmtBytes(statImages.bytes))
            )
          ),
          h('div', { className: 'ark-mgr-searchrow' },
            h('div', { className: 'ark-mgr-searchwrap' },
              h('span', { className: 'ark-search-ico' }, svgIcon('search', 14)),
              h('input', {
                className: 'ark-input ark-mgr-search', type: 'search', value: query, 'aria-label': '搜索生成结果',
                placeholder: '搜索生成结果（提示词 / 参考图描述）…',
                onKeyDown: function (ev) { if (ev.key === 'Enter') ev.preventDefault(); }, // 别让搜索回车提交整个设置表单
                onChange: function (ev) { setQuery(ev.target.value); setVisible(24); }
              }),
              query ? h('button', { type: 'button', className: 'ark-mgr-clear', 'aria-label': '清除搜索', title: '清除搜索', onClick: clearSearch }, svgIcon('close', 12)) : null
            ),
            q ? h('span', { className: 'ark-mgr-match' }, '匹配 ' + filtered.length + ' / ' + list.length + ' 条') : null
          ),
          h('div', { className: 'ark-mgr-row' },
            h('span', { className: 'ark-form-note' }, '保留最近'),
            h('input', { className: 'ark-mgr-keep', type: 'number', min: 1, max: 200, value: keepText, onChange: function (ev) { setKeepText(ev.target.value); }, onKeyDown: function (ev) { if (ev.key === 'Enter') ev.preventDefault(); }, 'aria-label': '保留最近的结果条数' }),
            h('span', { className: 'ark-form-note' }, '条'),
            h('span', { className: 'ark-mgr-sep' }),
            h('button', { type: 'button', className: 'ark-btn sm', disabled: !!busy || !statResults.count, onClick: function () { run('old'); }, 'data-ark-action': 'cleanup-old' },
              busy === 'old' ? h('span', { className: 'ark-spin' }, svgIcon('refresh', 12)) : svgIcon('trash', 12),
              busy === 'old' ? '清理中…' : '清理旧结果'),
            h('button', { type: 'button', className: 'ark-btn sm ghost', disabled: !!busy || !statOrphans.count, onClick: function () { run('orphans'); }, 'data-ark-action': 'cleanup-orphans', title: '删除未被任何结果或上次请求引用的图片文件' },
              svgIcon('trash', 12),
              busy === 'orphans' ? '清理中…' : '清理未引用文件')
          ),
          fb ? h('p', { className: 'ark-mgr-fb ' + fb.kind }, fb.text) : null,
          filtered.length ? h('div', { className: 'ark-mgr-grid' },
            shown.map(function (r) {
              var delInfo = resultDeleteInfo(r);
              return h('div', { key: r.id, className: 'ark-mgr-item', title: r.prompt || '' },
                h('img', { className: 'ark-mgr-thumb', src: r.imageUrl, alt: r.prompt || '生成结果', loading: 'lazy' }),
                delInfo.grouped ? h('span', { className: 'ark-mgr-count', title: '同一组 ' + delInfo.count + ' 张，删除时整组一起删' }, delInfo.count + ' 张') : null,
                h('button', { type: 'button', className: 'ark-mgr-del', title: delInfo.title, 'aria-label': '删除结果 ' + r.id + (delInfo.grouped ? '（整组 ' + delInfo.count + ' 张）' : ''), onClick: function () { remove(r.id); } }, svgIcon('close', 12)),
                h('div', { className: 'ark-mgr-cap' }, (r.prompt || '（无提示词）').slice(0, 28))
              );
            })
          ) : (list.length
            ? h('div', { className: 'ark-mgr-empty', 'data-ark-mgr-empty': 'search' },
                h('span', { className: 'ark-ico' }, svgIcon('search', 20)),
                h('strong', null, '没有匹配的结果'),
                h('span', null, '换个关键词，或', h('button', { type: 'button', className: 'ark-linkbtn', onClick: clearSearch }, '清空搜索'), '。')
              )
            : h('div', { className: 'ark-mgr-empty', 'data-ark-mgr-empty': 'none' },
                h('span', { className: 'ark-ico' }, svgIcon('image', 20)),
                h('strong', null, '还没有生成结果'),
                h('span', null, '在对话里输入提示词并打开「照片生成」开关，生成的照片会出现在这里。')
              )),
          filtered.length > 24 ? h('div', { className: 'ark-mgr-foot' },
            h('span', { className: 'ark-mgr-more' }, '显示 ' + shown.length + ' / ' + filtered.length + ' 条' + (q ? '（已加载 ' + list.length + ' 条）' : '')),
            visible < filtered.length
              ? h('button', { type: 'button', className: 'ark-btn sm ghost', 'data-ark-action': 'mgr-more', onClick: function () { setVisible(Math.min(filtered.length, visible + 24)); } }, '显示更多')
              : h('button', { type: 'button', className: 'ark-btn sm ghost', 'data-ark-action': 'mgr-less', onClick: function () { setVisible(24); } }, '收起')
          ) : null,
          confirmReq ? h('div', { className: 'ark-confirm-backdrop', onMouseDown: function (ev) { if (ev.target === ev.currentTarget) settleConfirm(false); } },
            h('div', { className: 'ark-confirm', role: 'alertdialog', 'aria-modal': 'true', 'aria-label': '请确认', 'data-ark-confirm': '1' },
              h('div', { className: 'ark-confirm-head' },
                h('span', { className: 'ark-confirm-ico' }, svgIcon('warning', 16)),
                h('strong', { className: 'ark-confirm-title' }, '请确认')
              ),
              h('p', { className: 'ark-confirm-text' }, confirmReq.text),
              h('div', { className: 'ark-confirm-actions' },
                h('button', { type: 'button', className: 'ark-btn', ref: confirmCancelRef, 'data-ark-confirm-no': '1', onClick: function () { settleConfirm(false); } }, '取消'),
                h('button', { type: 'button', className: 'ark-btn danger', 'data-ark-confirm-yes': '1', onClick: function () { settleConfirm(true); } }, '确定')
              )
            )
          ) : null
        );
      }

      function SettingsModal() {
        var st = useArkStore();
        useEffect(function () {
          function onKey(ev) {
            if (ev.key === 'Escape' && !ev.defaultPrevented && st.modal === 'settings') closeModal();
          }
          window.addEventListener('keydown', onKey, false);
          return function () { window.removeEventListener('keydown', onKey, false); };
        }, [st.modal]);

        function onBackdrop(ev) {
          if (ev.target === ev.currentTarget) closeModal();
        }

        return h('div', { className: 'ark-backdrop', onMouseDown: onBackdrop, 'data-ark-backdrop': 'settings' },
          h('div', {
            className: 'ark-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': '生图设置',
            'data-ark-modal': 'settings'
          },
            h('div', { className: 'ark-modal-head' },
              h('div', null,
                h('h2', { className: 'ark-modal-title' }, h('span', { className: 'ark-settings-badge' }, svgIcon('image', 15)), '生图设置'),
                h('p', { className: 'ark-modal-sub' }, '填好 Key 和模型，保存即生效。')
              ),
              h('button', { type: 'button', className: 'ark-iconbtn', 'aria-label': '关闭设置', title: '关闭（Esc）', onClick: closeModal }, svgIcon('close', 15))
            ),
            h('div', { className: 'ark-modal-body', style: { paddingTop: '2px' } },
              h(SettingsForm, { onSaved: function () { /* 保存后仍停留，方便查看当前生效模型 */ } })
            ),
            h('div', { className: 'ark-modal-foot' },
              h('span', { className: 'ark-form-note', style: { flex: '1 1 auto' } }, '配置只存本机，不写入对话。'),
              h('button', { type: 'button', className: 'ark-btn', onClick: closeModal }, '关闭')
            )
          )
        );
      }

      function ArkSettingsSection() {
        var st = useArkStore();
        useEffect(function () { ensureLoaded(); }, []);
        return h('div', { className: 'ark-scope ark-settings-section', 'data-dsh-ark-ui': 'ark-settings', 'data-ark-settings-section': '1' },
          h('style', null, CSS),
          h('div', { className: 'ark-settings-card' },
            h('div', { className: 'ark-settings-card-head' },
              h('div', null,
                h('h2', { className: 'ark-settings-card-title' },
                  h('span', { className: 'ark-settings-badge' }, svgIcon('image', 14)),
                  '生图设置'
                ),
                h('p', { className: 'ark-settings-card-desc' }, '开启「照片生成」后，提示词会交给所选厂商的生图模型。这里配置厂商、Key、Base URL 与模型。')
              ),
              h('span', { className: 'ark-muted', style: { fontSize: '11px', whiteSpace: 'nowrap', paddingTop: '4px' } }, st.server ? '已连接' : (st.loading ? '读取中…' : '未连接'))
            ),
            h('div', { className: 'ark-settings-card-body' },
              h(SettingsForm, {})
            )
          )
        );
      }

      function NoticeToast() {
        var st = useArkStore();
        var n = st.notice;
        if (!n) return null;
        var accent = n.kind === 'error' ? 'error' : n.kind === 'success' ? 'success' : 'info';
        var iconName = accent === 'error' ? 'warning' : accent === 'success' ? 'check' : 'info';
        var actionButtons = [];
        if (n.retry) {
          actionButtons.push(h('button', {
            key: 'retry', type: 'button', className: 'ark-btn sm primary', 'data-ark-retry': '1',
            onClick: function () { dismissNotice(); try { n.retry(); } catch (e) { /* ignore */ } }
          }, svgIcon('refresh', 13), '原样重试'));
        }
        if (Array.isArray(n.actions)) {
          for (var ai = 0; ai < n.actions.length; ai++) {
            (function (act) {
              actionButtons.push(h('button', {
                key: 'a' + ai, type: 'button', className: 'ark-btn sm',
                'data-ark-action-btn': act.label || '操作',
                onClick: function () { dismissNotice(); try { act.run(); } catch (e) { /* ignore */ } }
              }, act.icon ? svgIcon(act.icon, 13) : null, act.label || '操作'));
            })(n.actions[ai]);
          }
        }
        return h('div', {
          className: 'ark-toast accent-' + accent,
          role: accent === 'error' ? 'alert' : 'status',
          'aria-live': accent === 'error' ? 'assertive' : 'polite',
          'data-ark-toast': accent
        },
          h('span', { className: 'ark-toast-icon' }, svgIcon(iconName, 15)),
          h('div', { className: 'ark-toast-body' },
            h('div', { className: 'ark-toast-title' }, n.title || ''),
            n.message ? h('div', { className: 'ark-toast-msg' }, String(n.message)) : null,
            n.hint ? h('div', { className: 'ark-toast-hint' }, String(n.hint)) : null,
            n.requestId ? h('div', { className: 'ark-toast-requestid', 'data-ark-request-id': String(n.requestId) }, 'Request id：' + String(n.requestId)) : null,
            actionButtons.length ? h('div', { className: 'ark-toast-actions' }, actionButtons) : null,
            n.imageUrl ? h('a', { href: n.imageUrl, target: '_blank', rel: 'noopener noreferrer', title: '在新标签页打开原图' },
              h('img', { className: 'ark-toast-thumb', src: n.imageUrl, alt: '生成的图片预览' })
            ) : null,
            n.detail ? h('details', { className: 'ark-toast-details' },
              h('summary', null, '查看上游错误详情'),
              h('pre', null, String(n.detail))
            ) : null,
            n.downloadUrl ? h('div', { style: { marginTop: '7px' } },
              h('a', { className: 'ark-btn sm', href: n.downloadUrl, download: 'ark-image.png' }, svgIcon('download', 13), '下载图片')
            ) : null
          ),
          h('button', { type: 'button', className: 'ark-iconbtn sm ark-toast-close', 'aria-label': '关闭提示', onClick: dismissNotice }, svgIcon('close', 13))
        );
      }

      function OverlayApp() {
        var st = useArkStore();
        useEffect(function () { ensureLoaded(); }, []);
        return h(Fragment, null,
          st.modal === 'refs' ? h(RefsWindow) : null,
          st.modal === 'settings' ? h(SettingsModal) : null,
          st.notice ? h(NoticeToast, { key: st.notice.id }) : null
        );
      }

      /* ======================================================================
       * 生命周期
       * ==================================================================== */

      function ensureDockHostPatched() {
        if (mounted.dockHost) return mounted;
        var made = createShadowHost('dock');
        mounted.dockHost = made.host;
        mounted.dockMount = made.mount;
        return mounted;
      }

      // 生成结果卡片在 DSH 自己的对话 DOM 里（不在本插件的 shadow root 内），
      // 所以照片底部的「重新生成」入口样式要单独挂一个全局 <style>。
      function ensureGlobalStyle() {
        try {
          if (document.getElementById('dsh-ark-regen-link-style')) return;
          var styleEl = document.createElement('style');
          styleEl.id = 'dsh-ark-regen-link-style';
          styleEl.textContent = '[data-chat-node-key*="ark-image-result"] code{display:inline-flex;align-items:center;gap:4px;margin:2px 0 6px;padding:2px 11px;border:1px solid color-mix(in srgb,var(--dsw-alias-brand-primary-new-colorprimary-new-color,#3d6df2) 46%,transparent);border-radius:999px;color:var(--dsw-alias-brand-primary-new-colorprimary-new-color,#3d6df2);font-family:inherit;font-size:12px;line-height:1.7;cursor:pointer;background:color-mix(in srgb,var(--dsw-alias-brand-primary-new-colorprimary-new-color,#3d6df2) 10%,transparent);}[data-chat-node-key*="ark-image-result"] code:hover{background:color-mix(in srgb,var(--dsw-alias-brand-primary-new-colorprimary-new-color,#3d6df2) 18%,transparent);border-color:color-mix(in srgb,var(--dsw-alias-brand-primary-new-colorprimary-new-color,#3d6df2) 75%,transparent);}';
          (document.head || document.documentElement).appendChild(styleEl);
        } catch (e) { /* ignore */ }
      }

      // ---- 颜色自适应：跟着 DSH 深/浅主题 + 壁纸/背景明暗走 ----
      function isDshDarkTheme() {
        try { return !!(document.body && document.body.hasAttribute('data-ds-dark-theme')); } catch (e) { return false; }
      }

      // 取壁纸（video / img）在工具行背后的可见区域，采样平均亮度：'light' | 'dark' | null
      var themeSampleCanvas = null;
      function sampleWallpaperLuminance() {
        try {
          var layer = document.getElementById('dsh-wallpaper-engine-layer');
          if (!layer) return null;
          var media = layer.querySelector('video, img');
          if (!media) return null;
          var isVideo = media.tagName === 'VIDEO';
          var vw = isVideo ? media.videoWidth : media.naturalWidth;
          var vh = isVideo ? media.videoHeight : media.naturalHeight;
          if (!vw || !vh) return null;
          var r = (mounted.dockHost && mounted.dockHost.isConnected) ? mounted.dockHost.getBoundingClientRect() : null;
          if (!r || r.width < 2) return null;
          var winW = window.innerWidth || 1, winH = window.innerHeight || 1;
          // 壁纸一般铺满并 object-fit: cover：把视口坐标映射回素材坐标
          var scale = Math.max(winW / vw, winH / vh);
          var offX = (winW - vw * scale) / 2, offY = (winH - vh * scale) / 2;
          var sx = Math.max(0, Math.min(vw - 8, (r.left - offX) / scale));
          var sy = Math.max(0, Math.min(vh - 8, (r.top - offY) / scale));
          var sw = Math.max(8, Math.min(vw - sx, r.width / scale));
          var sh = Math.max(8, Math.min(vh - sy, r.height / scale));
          // canvas 复用：每次采样新建 canvas + getContext 是不必要的分配。
          if (!themeSampleCanvas) {
            themeSampleCanvas = document.createElement('canvas');
            themeSampleCanvas.width = 24; themeSampleCanvas.height = 8;
          }
          var c = themeSampleCanvas;
          var ctx = c.getContext('2d', { willReadFrequently: true });
          if (!ctx) return null;
          ctx.drawImage(media, sx, sy, sw, sh, 0, 0, 24, 8);
          var d = ctx.getImageData(0, 0, 24, 8).data;
          var sum = 0, n = 0;
          for (var i = 0; i < d.length; i += 4) { sum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]; n += 1; }
          if (!n) return null;
          var lum = sum / n;
          if (lum >= 150) return 'light';
          if (lum <= 105) return 'dark';
          return null;
        } catch (e) { return null; }
      }

      function syncArkTheme() {
        try {
          if (document.hidden) return; // 后台标签页不采样，回到前台由下一次 tick 补
          var themeDark = isDshDarkTheme();
          var lum = sampleWallpaperLuminance();
          var dark = themeDark;
          // 壁纸采样没有算上 DSH 的暗色蒙层 / 毛玻璃：在深色主题 + 亮壁纸的页面（如新会话 Hero）
          // 曾把亮壁纸判成 'light' 并强制浅色面板 → 工具行文字变黑落在深色玻璃上。
          // 现在只保留「深色壁纸 → 深色面板」这一方向的覆盖；'light' 不再覆盖主题（深色主题一律白字）。
          if (lum === 'dark') dark = true;
          var hosts = [mounted.dockHost, mounted.overlayHost];
          for (var i = 0; i < hosts.length; i += 1) {
            var host = hosts[i];
            if (!host) continue;
            try {
              host.toggleAttribute('data-ark-dark', !!dark);
              host.toggleAttribute('data-ark-light', !dark && themeDark);
            } catch (e2) { /* ignore */ }
          }
        } catch (e) { /* ignore */ }
      }

      function stopThemeSync() {
        if (themeSync.timer) { clearInterval(themeSync.timer); themeSync.timer = null; }
        if (themeSync.raf) { cancelAnimationFrame(themeSync.raf); themeSync.raf = 0; }
        if (themeSync.observer) { try { themeSync.observer.disconnect(); } catch (e) { /* ignore */ } themeSync.observer = null; }
      }

      function startThemeSync() {
        stopThemeSync();
        syncArkTheme();
        themeSync.timer = setInterval(syncArkTheme, 1200);
        try {
          // 属性连续变化时按帧合并，避免一次壁纸切换触发几十次同步采样。
          themeSync.observer = new MutationObserver(function () {
            if (themeSync.raf) return;
            themeSync.raf = requestAnimationFrame(function () {
              themeSync.raf = 0;
              syncArkTheme();
            });
          });
          themeSync.observer.observe(document.body, { attributes: true, attributeFilter: ['data-ds-dark-theme', 'data-we-theme-mode', 'data-we-wallpaper', 'data-we-ui-color'] });
        } catch (e) { /* ignore */ }
      }

      function startApp() {
        if (mounted.started) return;
        mounted.started = true;
        try { ensureGlobalStyle(); } catch (e) { /* ignore */ }
        ensureLoaded();
        try { ensureOverlayHost(); } catch (e) { /* overlay 失败不阻塞 dock */ }
        try { ensureDockHostPatched(); } catch (e) { /* ignore */ }
        try { ensureDockAnchor(); } catch (e) { /* ignore */ }
        try { startThemeSync(); } catch (e) { /* ignore */ }
        if (mounted.reanchorTimer) clearInterval(mounted.reanchorTimer);
        mounted.reanchorTimer = setInterval(function () {
          if (!mounted.started || document.hidden) return;
          try { ensureDockAnchor(); } catch (e) { /* ignore */ }
        }, 700);
      }

      function disposeApp() {
        mounted.started = false;
        try { stopThemeSync(); } catch (e) { /* ignore */ }
        // 在飞的 /tasks 轮询立即停掉，别等下一 tick 靠空 busy 自停（会多发一次请求并写已销毁的 store）。
        Object.keys(pollTimers).forEach(function (k) { stopTaskPoll(k); });
        try {
          var gs = document.getElementById('dsh-ark-regen-link-style');
          if (gs && gs.parentNode) gs.parentNode.removeChild(gs);
        } catch (e) { /* ignore */ }
        if (mounted.reanchorTimer) { clearInterval(mounted.reanchorTimer); mounted.reanchorTimer = null; }
        if (noticeTimer) { clearTimeout(noticeTimer); noticeTimer = null; }
        if (mounted.dockHost && mounted.dockHost.parentNode) {
          try { mounted.dockHost.parentNode.removeChild(mounted.dockHost); } catch (e) { /* ignore */ }
        }
        if (mounted.overlayRoot) {
          try { mounted.overlayRoot.unmount(); } catch (e) { /* ignore */ }
        }
        if (mounted.overlayHost && mounted.overlayHost.parentNode) {
          try { mounted.overlayHost.parentNode.removeChild(mounted.overlayHost); } catch (e) { /* ignore */ }
        }
        mounted.dockHost = null;
        mounted.dockMount = null;
        mounted.overlayHost = null;
        mounted.overlayMount = null;
        mounted.overlayRoot = null;
        mounted.overlayShadowRoot = null;
        mounted.modelMenuMount = null;
        latestDock = null;
        activeBridge = null;
        liveDraft = { text: '', sessionId: null };
        setState({ modal: null, notice: null, busyBySession: {}, addingRefs: false, refError: '', loading: false, modelsBusy: false, menuOpen: false, menuGeo: null, regenMenuOpen: false, regenGeo: null, recentBySession: {}, lastRequestBySession: {} });
      }

      /* ----------------------------------------------------------------------
       * 生图结果：以 DeepSeek 输出（assistant-step）显示
       *
       * 生图结果仍存为普通 `user/message`（source.kind 仍是 'user'，并带
       * producer='dsh-ark-image' 标记）。本插件注册一个独占的 ConversationNode
       * Definition，把这类消息渲染成标准的 assistant-step 节点，直接复用 DSH
       * 的 AssistantNodeView / AssistantMarkdown / 图片 slot（点图预览、右键保存）。
       * 插件禁用或卸载时该 definition 随之注销，核心 messageDefinition 会接管，
       * 图片与对话记录保持可见（退回普通用户气泡）。
       * -------------------------------------------------------------------- */
      function arkResultDefinition() {
        return {
          kind: 'ark-image-result',
          target: 'chat',
          match: function (event) {
            if (!event || event.type !== 'user/message' || event.surfaceOp !== 'append') return null;
            var data = event.data;
            var source = data && data.source;
            if (!data || data.role !== 'user' || !source || source.kind !== 'user' || source.producer !== OUTPUT_PRODUCER) return null;
            var content = Array.isArray(data.content) ? data.content : [];
            var hasImage = false;
            var hasText = false;
            for (var i = 0; i < content.length; i += 1) {
              var block = content[i];
              if (block && block.type === 'image' && block.attachment) hasImage = true;
              else if (block && block.type === 'text' && typeof block.text === 'string' && block.text) hasText = true;
            }
            if (!hasImage) return null;
            return { id: String(data.id), role: 'start', exclusive: true };
          },
          start: function (_context, match) {
            var event = match.event;
            return { seq: event.seq, time: event.time, data: event.data };
          },
          update: function (context) { return context.state; },
          buildViewNode: function (context) {
            var state = context.state;
            if (!state || !state.data) return null;
            var content = Array.isArray(state.data.content) ? state.data.content : [];
            var blocks = [];
            var hasImage = false;
            for (var i = 0; i < content.length; i += 1) {
              var block = content[i];
              if (!block) continue;
              if (block.type === 'text') {
                if (typeof block.text === 'string' && block.text) blocks.push({ kind: 'text', text: block.text });
              } else if (block.type === 'image') {
                if (block.attachment) { blocks.push({ kind: 'image', attachment: block.attachment }); hasImage = true; }
              } else {
                blocks.push({ kind: 'other', block: block });
              }
            }
            if (!hasImage) return null;
            // 生成过的照片底部带三个入口：「↻ 重新生成」「＋ 用作参考图」「✎ 改提示词」（markdown 行内代码，
            // 渲染成 <code>，方便用 CSS 把它做成胶囊按钮）。点击由全局 capture 监听接住：先认文字，
            // 再从所在消息节点的 data-chat-node-key 里取 messageId（ark-image-result<messageId>）
            // 映射回结果记录。这段内容是客户端渲染时追加的，所以以前生成的老照片同样有这个入口。
            var resultSource = (state.data && state.data.source) || {};
            var sourceResultId = typeof resultSource.resultId === 'string' ? resultSource.resultId : '';
            if (sourceResultId) {
              blocks.push({ kind: 'text', text: '`↻ 重新生成` `＋ 用作参考图` `✎ 改提示词`' });
            }
            var time = Number.isFinite(state.time) ? state.time : Date.now();
            var messageId = state.data.id;
            var finalNode = { kind: 'assistant', seq: state.seq, messageId: messageId, time: time, turn: 0, step: 0, blocks: blocks };
            return {
              key: context.key,
              kind: 'assistant-step',
              id: context.id,
              target: 'chat',
              anchorSeq: state.seq,
              location: { kind: 'session' },
              visibility: 'visible',
              data: {
                status: 'settled',
                turn: 0,
                step: 0,
                blocks: blocks,
                time: time,
                finalNode: finalNode,
              },
            };
          },
        };
      }

      function apply(ctx) {
        pluginCtx = ctx;
        ctx.effect(function () {
          startApp();
          var offDock = null;
          var offSettings = null;
          var offResultNode = null;
          var offHeroHint = null;
          try {
            offDock = ctx.slots.inject('conversation.input.left', function () {
              return ctx.slots.register({
                name: 'conversation.input.left',
                id: 'dsh-ark-image-dock',
                order: 30
              }, ArkDockSlot);
            });
          } catch (e) { /* 插槽注册失败不影响其余能力 */ }
          try {
            offSettings = ctx.slots.inject('settings.section', function () {
              return ctx.slots.register({
                name: 'settings.section',
                id: 'dsh-ark-image-settings',
                order: 55,
                label: '生图设置'
              }, ArkSettingsSection);
            });
          } catch (e) { /* ignore */ }
          try {
            if (ctx.uiConversation && ctx.uiConversation.events && typeof ctx.uiConversation.events.register === 'function') {
              offResultNode = ctx.uiConversation.events.register(arkResultDefinition());
            }
          } catch (e) { /* 注册失败时仍保留标准 user 气泡回退 */ }
          try {
            offHeroHint = ctx.slots.inject('conversation.hero.frame', function () {
              return ctx.slots.register({
                name: 'conversation.hero.frame',
                id: 'dsh-ark-image-hero-hint',
                order: 900
              }, ArkHeroHintLayer);
            });
          } catch (e) { /* Hero 提示可选，失败不影响其它功能 */ }
          var cleanup = function () {
            try { if (typeof offDock === 'function') offDock(); else if (offDock && typeof offDock.dispose === 'function') offDock.dispose(); } catch (e) { /* ignore */ }
            try { if (typeof offSettings === 'function') offSettings(); else if (offSettings && typeof offSettings.dispose === 'function') offSettings.dispose(); } catch (e) { /* ignore */ }
            try { if (typeof offResultNode === 'function') offResultNode(); else if (offResultNode && typeof offResultNode.dispose === 'function') offResultNode.dispose(); } catch (e) { /* ignore */ }
            try { if (typeof offHeroHint === 'function') offHeroHint(); else if (offHeroHint && typeof offHeroHint.dispose === 'function') offHeroHint.dispose(); } catch (e) { /* ignore */ }
            disposeApp();
          };
          return cleanup;
        }, 'dsh-ark-image: UI lifecycle');
      }

      var inject = ['slots', 'uiConversation'];

      exports.apply = apply;
      exports.inject = inject;
      // 供 tests/client.test.mjs 在 Node 里直接验证的纯函数（不参与 DSH 的 apply/inject 调用）。
      exports.__test = {
        resultActionOf: resultActionOf,
        findResultByMessageId: findResultByMessageId,
        arkResultDefinition: arkResultDefinition,
        resultDeleteInfo: resultDeleteInfo,
        cleanupConfirmText: cleanupConfirmText,
        RESULT_ACTION_REGEN: RESULT_ACTION_REGEN,
        RESULT_ACTION_USE_AS_REF: RESULT_ACTION_USE_AS_REF,
        RESULT_ACTION_PREFILL: RESULT_ACTION_PREFILL
      };
      return module.exports;
    }
  });
})();
