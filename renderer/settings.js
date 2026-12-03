'use strict';

const $ = (selector) => document.querySelector(selector);

/** 控件 id → 设置键，用于主进程广播时只刷新真正变化的控件 */
const CONTROL_KEYS = {
  formatSelect: 'format',
  qualityRange: 'quality',
  prefixInput: 'prefix',
  templateInput: 'filenameTemplate',
  autoSaveCheck: 'autoSaveAfterCapture',
  whiteboardCheck: 'whiteboard',
  whiteboardRange: 'whiteboardContrast',
  binarizeCheck: 'binarize',
  whiteboardSoftCheck: 'whiteboardSoft',
  exportScaleSelect: 'exportScale',
  outputDir: 'outputDir'
};

let settings = {};
let statusTimer = null;
let qualityTimer = null;
let contrastTimer = null;

function setStatus(text, kind) {
  const el = $('#saveStatus');
  el.textContent = text;
  el.classList.remove('live', 'err');
  if (kind) el.classList.add(kind);
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => {
    el.textContent = '修改后自动保存';
    el.classList.remove('live', 'err');
  }, 2200);
}

/**
 * 用权威值回填控件。
 * @param {string[]} [only] 只回填这些设置键
 * @param {boolean} [skipFocused] 跳过用户正在编辑的控件，避免打字被打断
 */
function fillControls(only, skipFocused = false) {
  const want = (key, id) => {
    if (only && only.indexOf(key) < 0) return false;
    if (skipFocused && document.activeElement && document.activeElement.id === id) return false;
    return true;
  };

  if (want('format', 'formatSelect')) {
    $('#formatSelect').value = settings.format === 'png' ? 'png' : 'jpeg';
  }
  if (want('quality', 'qualityRange')) {
    $('#qualityRange').value = Math.round((settings.quality ?? 0.92) * 100);
    $('#qualityValue').textContent = $('#qualityRange').value;
  }
  if (want('prefix', 'prefixInput')) $('#prefixInput').value = settings.prefix || 'shot';
  if (want('filenameTemplate', 'templateInput')) {
    $('#templateInput').value = settings.filenameTemplate || '{prefix}_{timestamp}';
  }
  if (want('autoSaveAfterCapture', 'autoSaveCheck')) {
    $('#autoSaveCheck').checked = !!settings.autoSaveAfterCapture;
  }
  if (want('whiteboard', 'whiteboardCheck')) {
    $('#whiteboardCheck').checked = !!settings.whiteboard;
  }
  if (want('whiteboardContrast', 'whiteboardRange')) {
    $('#whiteboardRange').value = Math.round((settings.whiteboardContrast ?? 1.8) * 100);
    $('#whiteboardValue').textContent = (Number($('#whiteboardRange').value) / 100).toFixed(2);
  }
  if (want('binarize', 'binarizeCheck')) $('#binarizeCheck').checked = !!settings.binarize;
  if (want('whiteboardSoft', 'whiteboardSoftCheck')) {
    $('#whiteboardSoftCheck').checked = settings.whiteboardSoft !== false;
  }
  if (want('exportScale', 'exportScaleSelect')) {
    $('#exportScaleSelect').value = String(settings.exportScale ?? 'auto');
  }
  if (want('outputDir', 'outputDir')) renderOutputDir();
}

function renderOutputDir() {
  const el = $('#outputDir');
  if (!el) return;
  el.textContent = settings.outputDir || '（未设置）';
  el.title = settings.outputDir || '';
}

/** 写回设置；以主进程返回的权威值为准，被拒绝的键立刻把控件拉回原值 */
function patch(patchObj) {
  return api.patchSettings(patchObj)
    .then((res) => {
      const next = res && res.settings ? res.settings : res;
      const rejected = res && Array.isArray(res.rejected) ? res.rejected : [];
      if (next) settings = Object.assign({}, next);
      if (rejected.length) {
        fillControls(rejected);
        setStatus('部分设置被拒绝，已恢复原值', 'err');
        console.warn('[settings] 被拒绝:', rejected.join(', '));
      } else {
        setStatus('已保存', 'live');
      }
      return next;
    })
    .catch((err) => {
      setStatus(`保存失败：${err.message || err}`, 'err');
      console.error('[settings] 写回失败:', err);
      return null;
    });
}

function bindEvents() {
  $('#formatSelect').addEventListener('change', (e) => {
    patch({ format: e.target.value === 'png' ? 'png' : 'jpeg' });
  });

  // 拖动时防抖落盘，松手时立即写一次，避免一次拖动写十几次磁盘
  $('#qualityRange').addEventListener('input', (e) => {
    const v = Number(e.target.value) / 100;
    $('#qualityValue').textContent = e.target.value;
    clearTimeout(qualityTimer);
    qualityTimer = setTimeout(() => patch({ quality: v }), 400);
  });
  $('#qualityRange').addEventListener('change', (e) => {
    clearTimeout(qualityTimer);
    patch({ quality: Number(e.target.value) / 100 });
  });

  $('#prefixInput').addEventListener('change', (e) => patch({ prefix: e.target.value }));
  $('#templateInput').addEventListener('change', (e) => patch({ filenameTemplate: e.target.value }));
  $('#autoSaveCheck').addEventListener('change', (e) => patch({ autoSaveAfterCapture: e.target.checked }));
  $('#whiteboardCheck').addEventListener('change', (e) => patch({ whiteboard: e.target.checked }));

  $('#whiteboardRange').addEventListener('input', (e) => {
    const contrast = Number(e.target.value) / 100;
    $('#whiteboardValue').textContent = contrast.toFixed(2);
    clearTimeout(contrastTimer);
    contrastTimer = setTimeout(() => patch({ whiteboardContrast: contrast }), 400);
  });
  $('#whiteboardRange').addEventListener('change', (e) => {
    clearTimeout(contrastTimer);
    patch({ whiteboardContrast: Number(e.target.value) / 100 });
  });

  $('#binarizeCheck').addEventListener('change', (e) => patch({ binarize: e.target.checked }));
  $('#whiteboardSoftCheck').addEventListener('change', (e) => patch({ whiteboardSoft: e.target.checked }));
  $('#exportScaleSelect').addEventListener('change', (e) => patch({ exportScale: e.target.value }));

  // 选择输出目录：主进程 dialog:selectFolder 校验并持久化后广播，两个窗口同步刷新
  $('#btnPickFolder').addEventListener('click', async () => {
    try {
      const dir = await api.selectFolder();
      if (!dir) return;
      settings = Object.assign({}, settings, { outputDir: dir });
      renderOutputDir();
      setStatus('输出目录已更新', 'live');
    } catch (err) {
      setStatus(`选择失败：${err.message || err}`, 'err');
    }
  });

  // 无边框窗口的窗口控制：主进程按"发起 IPC 的窗口"路由，这里操作的是设置窗口自己
  $('#btnCloseSettings').addEventListener('click', () => api.closeWindow());
  $('#btnSettingsMinimize').addEventListener('click', () => api.minimizeWindow());
  $('#btnSettingsMaximize').addEventListener('click', () => {
    api.toggleMaximize().then((res) => {
      if (res && res.ok !== false && typeof res.maximized === 'boolean') {
        updateSettingsMaximizeButton(res.maximized);
      }
    });
  });
  // 双击标题栏空白处切换最大化
  document.querySelector('.settings-topbar').addEventListener('dblclick', (e) => {
    if (e.target.closest('button, select, label, input')) return;
    api.toggleMaximize().then((res) => {
      if (res && res.ok !== false && typeof res.maximized === 'boolean') {
        updateSettingsMaximizeButton(res.maximized);
      }
    });
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') window.close();
  });

  // 与主界面一致：所有按钮点击计入本地使用统计
  document.addEventListener('click', (e) => {
    const el = e.target.closest('button, [data-stat]');
    if (!el) return;
    const id = el.dataset.stat || el.id;
    if (id) api.trackButton(id);
  });
}

/**
 * 自定义标题栏的最大化按钮：在最大化/还原之间切换图标与提示。
 * 点击、双击标题栏、主进程广播的窗口状态三处共用同一个入口，避免图标与真实状态不一致。
 */
function updateSettingsMaximizeButton(maximized) {
  const btn = $('#btnSettingsMaximize');
  if (!btn) return;
  btn.textContent = maximized ? '❐' : '□';
  btn.title = maximized ? '还原' : '最大化';
}

/** 平台代号 → 人类可读名称 */
const PLATFORM_LABELS = {
  win32: 'Windows',
  darwin: 'macOS',
  linux: 'Linux'
};

/** 把应用版本、平台、运行时信息填进「关于」卡片（原本在主界面顶栏） */
function fillAboutInfo(info) {
  const versionEl = $('#appVersion');
  const platformEl = $('#appPlatform');
  const runtimeEl = $('#appRuntime');
  if (!info) {
    // 拿不到信息时也要显式写失败态，不能留空让用户以为这里没有内容
    if (versionEl) versionEl.textContent = '（读取失败）';
    if (platformEl) platformEl.textContent = '（读取失败）';
    if (runtimeEl) runtimeEl.textContent = '（读取失败）';
    return;
  }
  const versionText = info.version ? `v${info.version}` : '（未知）';
  if (versionEl) {
    versionEl.textContent = versionText;
    // title 用与正文一致的版本串，避免出现 "vundefined"
    versionEl.title = info.name ? `${info.name} ${versionText}` : versionText;
  }
  if (platformEl) {
    const label = PLATFORM_LABELS[info.platform] || info.platform || '（未知）';
    const arch = info.arch ? ` · ${info.arch}` : '';
    platformEl.textContent = `${label}${arch}`;
    platformEl.title = info.platform || '';
  }
  if (runtimeEl) {
    const parts = [];
    if (info.electron) parts.push(`Electron ${info.electron}`);
    if (info.chrome) parts.push(`Chromium ${info.chrome}`);
    if (info.node) parts.push(`Node ${info.node}`);
    runtimeEl.textContent = parts.length ? parts.join(' · ') : '（未知）';
  }
}

async function init() {
  try {
    const info = await api.appInfo();
    // userData 缺失时也写失败态，避免配置目录一栏留空
    const dirEl = $('#configDir');
    if (dirEl) dirEl.textContent = info && info.userData ? info.userData : '（读取失败）';
    fillAboutInfo(info);
  } catch (err) {
    $('#configDir').textContent = '（读取失败）';
    $('#appVersion').textContent = '（读取失败）';
    $('#appPlatform').textContent = '（读取失败）';
    $('#appRuntime').textContent = '（读取失败）';
    console.warn('[settings] 读取配置目录失败:', err);
  }

  try {
    const saved = await api.getSettings();
    settings = Object.assign({}, saved || {});
    fillControls();
  } catch (err) {
    setStatus(`读取设置失败：${err.message || err}`, 'err');
  }

  // 主界面（或其它设置窗口）改动设置后同步过来；跳过正在编辑的控件
  api.onSettingsChanged((next) => {
    if (!next) return;
    const changed = [];
    for (const key of new Set(Object.values(CONTROL_KEYS))) {
      if (String(settings[key]) !== String(next[key])) changed.push(key);
    }
    settings = Object.assign({}, next);
    if (changed.length) fillControls(changed, true);
  });

  // 启动时先反映设置窗口的真实最大化状态（上次最大化退出等）
  api.getWindowState()
    .then((state) => {
      if (state && state.ok !== false && typeof state.maximized === 'boolean') {
        updateSettingsMaximizeButton(state.maximized);
      }
    })
    .catch(() => {});

  // 主进程按窗口分别广播状态：这里只关心设置窗口自己的最大化状态
  api.onWindowStateChanged((state) => {
    if (state && typeof state.maximized === 'boolean') {
      updateSettingsMaximizeButton(state.maximized);
    }
  });

  bindEvents();
}

document.addEventListener('DOMContentLoaded', init);
