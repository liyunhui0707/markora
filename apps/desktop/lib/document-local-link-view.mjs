const messages = {
  'link-missing':'链接目标已移动或删除。',
  'link-document-unbound':'请先将文档保存到本地，再查看链接。',
  'link-unsupported':'这个链接目标不支持本地查看。',
  'document-busy':'文档正在处理操作，请稍后再试。',
};

// Only the most recent gesture can change this footer slot. A successful
// preview must never clear an independent save or editing warning.
export function createLocalLinkFeedback(output, visit) {
  let current = null;
  function clear() {
    current = null;
    if (output.textContent) output.textContent = '';
  }
  function sync(snapshot) {
    if (current && (current.sessionId !== snapshot?.sessionId || current.expectedRevision !== snapshot?.revision)) clear();
  }
  async function request(payload) {
    const ticket = {sessionId:payload.sessionId, expectedRevision:payload.expectedRevision};
    current = ticket;
    let result;
    try { result = await visit(payload); } catch { result = null; }
    if (current !== ticket) return;
    if (result?.ok) clear();
    else output.textContent = messages[result?.code] || '暂时无法查看这个本地链接。';
  }
  return {clear, sync, request};
}
