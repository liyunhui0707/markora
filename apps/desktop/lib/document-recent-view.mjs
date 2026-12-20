// Navigation only. IDs come from main; existing open/recovery paths own sessions.
export function createRecentView({ api, byId, context, open }) {
  let openForWriting=false;let enabled = false, busy = false, refreshing = false, sequence = 0;
  const dialog = byId('recent-dialog');
  const blocked = () => {
    const c = context(), s = c.state;
    return busy || refreshing || c.loading || c.invalid || s?.pending || s?.historyPending
      || s?.composing || s?.compositionInvalid || s?.locked || s?.recoveryRecords?.length;
  };
  function sync() {
    for (const id of ['show-recents', 'refresh-recents', 'clear-recents']) byId(id).disabled = !enabled || !!blocked();
    byId('welcome-recents').disabled = byId('show-recents').disabled;
    for (const button of byId('recent-list').querySelectorAll('button')) button.disabled = !!blocked() || button.dataset.unavailable === 'true';
  }
  function close() { dialog.close(); byId('show-recents').setAttribute('aria-expanded', 'false'); }
  async function act(fn) {
    if (blocked()) return;
    busy = true; sync(); close();
    try { await fn(); } finally { busy = false; sync(); await refresh(); }
  }
  function row(parent, label, detail, action, unavailable = false) {
    const button = document.createElement('button'), title = document.createElement('strong'), subtitle = document.createElement('small');
    button.type = 'button'; button.className = 'resume-row'; button.title = detail;
    title.textContent = label; subtitle.textContent = detail; button.append(title, subtitle);
    button.dataset.unavailable = String(unavailable); button.onclick = () => act(action);
    button.onpointerdown = e => { if (blocked()) e.preventDefault(); };
    parent.append(button); return button;
  }
  async function refresh() {
    if (!enabled || busy || (!dialog.open && context().state)) return;
    const serial = ++sequence; refreshing = true; sync();
    try {
      const recent = await api.listRecents();
      if (serial !== sequence) return;
      byId('welcome-recents').hidden = !recent.ok || !recent.entries.length;
      if (!dialog.open) return;
      const panel = byId('recent-list');
      panel.replaceChildren();
      const entries = recent.ok ? recent.entries : [];
      for (const e of entries.slice(0, 12)) {
        const button = row(panel, e.label, e.location, () => open(e.id));
        button.dataset.recentId = e.id;
      }
      const status = recent.ok ? (entries.length ? (openForWriting?'点击后重新验证文件并开始写作；当前文档保留。':'点击后以只读方式重新验证并打开。') : '尚无最近文档。通过「打开…」选择一份 Markdown 开始。')
        : '最近列表暂不可用，已有记录保留。仍可通过「打开…」选择文件。';
      byId('recent-status').textContent = status;
    } catch {
      if (serial !== sequence) return;
      byId('recent-list').replaceChildren();
      byId('recent-status').textContent = '列表读取失败，请稍后刷新。';
    } finally { if (serial === sequence) { refreshing = false; sync(); } }
  }
  byId('show-recents').onclick = () => {
    if (!enabled || blocked()) return;
    byId('file-actions').open = false;
    dialog.showModal(); byId('show-recents').setAttribute('aria-expanded', 'true'); void refresh();
  };
  byId('show-recents').onpointerdown = e => { if (blocked()) e.preventDefault(); };
  byId('close-recent-dialog').onclick = close;
  dialog.addEventListener('cancel', e => { e.preventDefault(); close(); });
  byId('refresh-recents').onclick = refresh;
  byId('clear-recents').onclick = async () => {
    if (blocked()) return;
    busy = true; sync();
    let ok = false;
    try { ok = (await api.clearRecents()).ok === true; }
    catch { /* No retry for an unconfirmed catalog operation. */ }
    finally { busy = false; sync(); await refresh(); }
    if (!ok) byId('recent-status').textContent = '清空结果未确认，记录保留，不自动重试。Markdown 文件未改变。';
  };
  return { sync, refresh, configure(data) { openForWriting=data.openForWriting===true;enabled = true; sync(); void refresh(); } };
}
