// UI for the existing main-owned isolated-copy capability, not a save service.
export function copyRefusal(s, { loading = false, invalid = false } = {}) {
  if (!s || !s.confirmed.temporary || s.confirmed.readOnly || !s.confirmed.copyEnabled) return 'test-copy-unavailable';
  if (invalid || s.locked || s.confirmed.blocked) return 'document-locked';
  if (s.composing || s.compositionInvalid) return 'composition-active';
  if (loading || s.pending || s.historyPending) return 'document-busy';
  if (s.source !== s.confirmed.source || s.recoveryRecords.length) return 'unconfirmed-input';
  if (!/^[a-f0-9]{64}$/.test(s.confirmed.copySha256 || '')) return 'unverified-source';
  const receipt = s.confirmed.copyState;
  if (receipt && !receipt.ok && receipt.created !== false) return 'unresolved-copy-state';
  return null;
}

function operationMessage(receipt) {
  if (!receipt || (!receipt.code && receipt.state === 'not-created')) return '';
  if (!receipt.ok && receipt.attachmentPaths?.length && receipt.created !== false) return `正文和图片附件尚未全部确认，可能已有文件创建。请保留草稿，不要重复导出；不会自动清理。\n原因：${receipt.code || receipt.state}\n${[receipt.filePath,...receipt.attachmentPaths].filter(Boolean).join('\n')}`;
  if (receipt.ok && receipt.state === 'created-confirmed') return `${receipt.purpose==='save-as'?'已保存为新文件，后续保存将更新此文件。':'已导出副本，当前文档的保存位置保持不变。'}（修订 ${receipt.revision}）。${receipt.localProvider==='onedrive'?' 已确认 OneDrive 本机文件写入，云端上传状态请在 OneDrive 中查看。':''}${receipt.attachments?.length ? ` 已确认 ${receipt.attachments.length} 个图片附件，请与 Markdown 一起移动。` : ''}`;
  let text;
  if (receipt.created === false) {
    const reason = receipt.code === 'unsupported-acl' ? '此目录带有当前不支持的额外权限（ACL），请改选其他归你所有的普通本地 APFS 文件夹或子文件夹，仍需通过权限检查。'
      : receipt.code === 'unsupported-copy-directory' ? '该位置不受支持。请选择归你所有的普通本地 APFS 文件夹或其子文件夹（支持主目录之外与外接 APFS 卷）；仅额外支持经校验的 OneDrive 本机目录；其他同步服务、隐藏、任意资源库及应用程序目录暂不支持。'
      : receipt.code === 'cloud-directory' ? '此文件夹由 iCloud 管理。请选择未同步的普通本地文件夹；应用不会关闭同步或搬动已有内容。'
      : receipt.code === 'directory-location-unavailable' ? '暂时无法确认此文件夹是否为普通本地位置。请选择其他本地文件夹；没有创建文件。'
      : receipt.code === 'copy-directory-changed' ? '文件夹或其上级目录发生变化，请重新选择位置。'
      : receipt.code === 'target-exists' ? '同名目标已存在，没有覆盖它；请使用新文件名。'
      : receipt.code === 'create-cancelled' ? '操作已取消。'
      : '目标位置或创建操作未通过检查，请查看原因并选择受支持的位置。';
    text = `未创建文件：${reason}文字仍保留在当前窗口。`;
  } else {
    text = ({ 'created-partial': '文件已创建，但内容可能不完整',
      'created-unverified': '文件已创建，但完整性尚未确认',
      'durability-uncertain': '文件已写入，但持久性尚未确认' })[receipt.state]
      || '创建结果未知，文件可能已经存在';
    text += '。不要覆盖或重复创建；请保留当前窗口和下方路径，检查结果。当前文字仍保留。';
  }
  return `${text}\n原因：${receipt.code || receipt.state}；状态：${receipt.state || 'create-outcome-unknown'}${receipt.filePath ? `\n${receipt.filePath}` : ''}`;
}

export function createTestCopyView({ api, byId, context, busy, rerender, focus }) {
  const receipts = new Map(), confirmedReceipts = new Map(), unknown = new Set();
  let confirmation = null;
  let persistent = false;
  const refusal = c => unknown.has(c.selected) ? 'copy-outcome-unknown' : copyRefusal(c.controller?.state(), c);
  function render(s) {
    const c = context(), enabled = s.confirmed.copyEnabled && s.confirmed.temporary && !s.confirmed.readOnly;
    persistent = enabled && s.confirmed.persistentCopyEnabled === true;
    byId('create-test-copy').textContent = persistent ? '另存为…' : '创建测试副本';
    byId('confirm-test-copy').textContent = persistent ? '选择位置…' : '创建测试副本';
    byId('test-copy-description').textContent = persistent
      ? '选择归你所有的普通本地 APFS 文件夹及其子文件夹（包括主目录之外及外接 APFS 卷），例如下载或你自行准备的 Markdown Writing（仍需通过权限检查）。本地且未同步的桌面、文稿及其子目录也可在通过检查后使用。另支持受检查的 OneDrive 本机文件夹；其保存确认不代表云端上传完成。其他同步服务、主文件夹本身、任意资源库、应用程序与隐藏目录不受支持；不符合该位置策略的额外权限仍会被拒绝。文件夹须归你所有且不能由其他用户写入。只用新文件名，已有文件绝不覆盖；应用不会修改文件夹权限。'
      : 'Disposable test copy only. Files may be cleaned by the system; do not use for important or long-term documents.';
    byId('create-test-copy').hidden = !enabled;
    byId('test-copy-panel').hidden = !enabled;
    for (const id of ['copy-summary-compact', 'copy-operation-alert']) byId(id).hidden = true;
    if (!enabled) return;
    const reason = refusal(c);
    const transient=c.coordinate&&!s.compositionInvalid&&['document-busy','composition-active'].includes(reason)&&!c.loading&&!s.historyPending;
    byId('create-test-copy').disabled = !!reason&&!transient;
    byId('export-copy').hidden=!persistent;byId('export-copy').disabled=!!reason&&!transient;
    byId('test-copy-reason').textContent = confirmation ? '请确认内容后选择位置，或取消返回编辑。' : reason ? `暂不能另存文件（${reason}），当前内容仍保留。` : '';
    byId('test-copy-confirmation').hidden = !confirmation || confirmation.persistent || confirmation.sessionId !== c.selected;
    const latest = receipts.get(c.selected) || s.confirmed.copyState;
    const receipt = latest?.code === 'create-cancelled' && latest.created === false ? null : latest;
    const confirmed = receipt?.ok === true && receipt.state === 'created-confirmed';
    // Display history only: never use an earlier success to clear the latest refusal/unknown state.
    if (confirmed) confirmedReceipts.set(c.selected, { ...receipt });
    const last = confirmedReceipts.get(c.selected);
    byId('test-copy-result').textContent = last
      ? `最后确认的${persistent ? 'Markdown 文件' : '测试副本'} · 修订 ${last.revision}。后续编辑不会自动写回。\n${last.filePath}\nSHA-256: ${last.sha256}${last.attachments?.length ? '\n图片附件：\n'+last.attachments.map(a=>`${a.filePath} · SHA-256: ${a.sha256}`).join('\n') : ''}` : '';
    byId('test-copy-summary').textContent = last
      ? `已创建新文件：${last.filePath}\n已确认修订 ${last.revision}。${s.source !== s.confirmed.source || s.confirmed.revision !== last.revision ? '后续修改尚未导出。' : '仅代表该修订的新文件副本。'}${last.purpose==='save-as'?'后续可用保存更新该文件。':'导出副本不改变当前保存位置。'}`
      : '';
    byId('test-copy-receipt').hidden = !last;
    byId('confirmed-copy-card').hidden = !last;
    byId('copy-empty').hidden = !!last;
    const compact = byId('copy-summary-compact'), alert = byId('copy-operation-alert');
    compact.textContent = last ? `${last.purpose==='save-as'?'已另存为':'已导出副本'}：${last.filePath.split('/').pop()}${last.purpose==='save-as'?'': ` · ${s.source!==s.confirmed.source||s.confirmed.revision!==last.revision?'后续修改尚未导出':'当前内容已导出'} · 当前保存位置不变`}。` : '';
    compact.hidden = !last || last.purpose==='save-as';
    // Essential failures stay on the writing surface, even with an earlier success.
    alert.textContent = receipt?.ok === false ? operationMessage(receipt).split('\n原因：')[0] + (receipt.filePath ? `\n${receipt.filePath}` : '')
      : reason && !confirmation ? ({ 'composition-active': s.compositionInvalid ? '当前输入未能确认，请查看保留的输入内容。' : '',
        'unconfirmed-input': '还有未确认的输入，暂不能另存文件；请先检查保留的输入内容。',
        'document-locked': c.closing ? '' : '当前文档暂不能导出。内容仍保留，请查看输入或会话错误提示。',
        'unresolved-copy-state': '上次创建结果尚未确认，暂停再次创建；请查看详情，保留当前内容。',
        'copy-outcome-unknown': '上次创建结果未知，暂停再次创建；请查看详情，保留当前内容。' }[reason] || '') : '';
    alert.hidden = !alert.textContent;
    alert.dataset.tone = receipt?.code === 'create-cancelled' || !receipt?.code ? 'neutral' : 'error';
    byId('test-copy-operation').textContent = operationMessage(receipt);
    byId('latest-copy-card').hidden = !byId('test-copy-operation').textContent;
    byId('test-copy-operation').dataset.tone = confirmed ? 'success'
      : receipt?.code === 'create-cancelled' ? 'neutral' : receipt?.ok === false ? 'error' : 'neutral';
    byId('latest-copy-card').dataset.tone = byId('test-copy-operation').dataset.tone;
  }
  function finish() {
    confirmation = null; busy(false); rerender();
    const c = context(); if (!c.invalid && !c.controller?.state().locked) focus();
  }
  byId('create-test-copy').onpointerdown = event => {
    if (refusal(context())) event.preventDefault(); // Never blur an active composition into apparent readiness.
  };
  function begin(mode='save-as') {
    const c=context();if(refusal(c))return Promise.resolve(false);
    const s=c.controller.state().confirmed;
    confirmation={persistent,mode,controller:c.controller,sessionId:c.selected,revision:s.revision,source:s.source,hash:s.copySha256};
    busy(true);
    if(persistent){rerender();return submit();} // Native destination panel is the only ordinary save step.
    byId('test-copy-confirm-revision').textContent=`将修订 ${s.revision} 创建为测试副本。`;
    byId('confirm-test-copy').disabled=false;byId('cancel-test-copy').disabled=false;rerender();
  }
  byId('create-test-copy').onclick=()=>begin();
  byId('export-copy').onpointerdown=byId('create-test-copy').onpointerdown;
  byId('export-copy').onclick=()=>begin('export');
  byId('cancel-test-copy').onclick=()=>{if(confirmation)finish();};
  async function submit() {
    const q = confirmation, c = context(); if (!q || q.started) return false;
    q.started=true;
    const s = c.controller?.state();
    if (c.controller !== q.controller || c.selected !== q.sessionId || copyRefusal(s, { invalid: c.invalid })
      || s.confirmed.revision !== q.revision || s.confirmed.source !== q.source || s.confirmed.copySha256 !== q.hash) { finish(); return; }
    byId('confirm-test-copy').disabled = true; byId('cancel-test-copy').disabled = true;
    try {
      const r = await (q.persistent ? api.createPersistentCopy : api.createTestCopy)({ sessionId: q.sessionId, expectedRevision: q.revision, expectedSha256: q.hash, ...(q.persistent?{mode:q.mode}:{}) });
      const now = context();
      const valid = now.controller === q.controller && now.selected === q.sessionId && !now.invalid
        && r?.snapshot?.sessionId === q.sessionId && r.snapshot.revision === q.revision && r.snapshot.source === q.source;
      if (!valid || (r.ok && r.copy?.purpose==='save-as' && (r.snapshot.originalSave?.filePath!==r.copy.filePath || r.snapshot.dirty!==false)) || (r.ok && (r.copy?.state !== 'created-confirmed' || r.copy.revision !== q.revision || r.copy.sha256 !== q.hash))) {
        unknown.add(q.sessionId);
        receipts.set(q.sessionId, { ...r?.copy, ok: false, code: r?.code || 'copy-outcome-unknown', state: 'create-outcome-unknown', created: null });
      } else {
        if (r.code !== 'create-cancelled' || r.copy?.created !== false) receipts.set(q.sessionId, r.ok ? r.copy : { ...r.copy, ok: false, code: r.code || r.copy?.code });
        q.controller.refresh(r); // Same source/revision; main alone owns save binding and baseline.
        return r.ok===true;
      }
    } catch {
      unknown.add(q.sessionId); receipts.set(q.sessionId, { ok: false, state: 'create-outcome-unknown', created: null, code: 'copy-outcome-unknown' });
    } finally { finish(); }
  }
  byId('confirm-test-copy').onclick=submit;
  return { render, create:begin, release(sessionId) { receipts.delete(sessionId); confirmedReceipts.delete(sessionId); unknown.delete(sessionId); } };
}
