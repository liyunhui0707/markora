// Display only. Exact main-owned baseline hashes distinguish file saving from backup.
export function fileWindowTitle(current){
 if(!current)return 'Markora';
 return current.label+(current.temporary?(current.linkedFile?'':' — 草稿'):' — 只读');
}
export function filePresentation(current,state){
 if(!current)return {label:'未打开文档',kind:'未打开文档',location:''};
 const file=current.linkedFile,o=current.originalSave;
 if(!current.temporary)return {label:'原文只读',kind:'原文件 · 只读',location:file?.filePath||current.location||''};
 if(!file)return {label:'本地草稿',kind:'独立草稿',location:'独立草稿，尚未关联文件。'};
 const blocked=o?.stopped,known=file.checked?.state;
 const pending=state&&(state.pending||state.historyPending||state.composing||state.compositionInvalid||state.source!==current.source);
 const label=blocked?'保存已暂停':pending?'输入待确认':known==='changed'?'磁盘文件已变化':known==='missing'?'磁盘文件已移动或删除':known==='unavailable'?'磁盘文件暂不可核对'
  :typeof current.copySha256==='string'&&current.copySha256===file.baselineSha256?'正文已保存':'修改未保存';
 return {label,kind:(o?.localProvider==='onedrive'?'OneDrive 本机文件 · ':'文件 · ')+label,location:file.filePath};
}
export function linkedFileMessage(file,stopped=false){
 if(!file)return '此草稿尚未关联磁盘文件。另存新文件后可在这里核对。';
 const checked=file.checked;
 if(!checked)return '尚未检查磁盘变化。检查不会替换正文；打开磁盘版会保留当前文档。';
 const messages={unchanged:'检查时磁盘文件与已打开或上次保存的版本一致。',changed:'磁盘文件已变化。当前正文与撤销历史保留；请打开磁盘版核对，或将当前内容另存新文件。',missing:'原路径的文件已移动或删除。当前正文保留，可另存新文件；文件移回后可重新检查。',unavailable:'无法核对该文件，请检查权限与文件类型。当前正文保留。'};
 return (messages[checked.state]||'未能确认磁盘状态。')+(stopped?' 当前会话不会恢复写回；请从核对后的磁盘版创建新编辑副本，或另存新文件。':'');
}

export function originalSaveNotice(current){
 const o=current.originalSave,r=o?.receipt;
 if(current.automaticSave && o?.localProvider && !o.lastConfirmed && !r && current.dirty)return '首次保存到 OneDrive 前，请按 ⌘S 确认本机恢复材料，随后自动保存。';
 if(current.autoSaveError && !r?.code && !o?.stopped)return '自动保存已暂停（'+current.autoSaveError+'）。请按 ⌘S 重试或另存新文件。';
 if(r?.committed===false&&r.code==='metadata-copy-failed')return '未保存：无法完整保留文件属性，原文件未改写。当前草稿保留，可另存新文件。';
 if(r?.committed===false&&r.code==='unsupported-xattrs')return '未保存：文件带有当前不支持的扩展属性，原文件未改写。当前草稿保留，可另存新文件；请勿为保存而移除未知属性。';
 if(r?.committed===false&&r.code==='save-recovery-capacity')return '保存版本工作区已满。请打开“草稿”，将已确认的旧保存版本移入恢复归档，再保存；当前正文保留。';
 if(r?.ok===false&&r.committed!==false)return '本次保存未确认，原路径可能已经更新。各版本已保留，请检查恢复材料；不会自动重试或回退。';
 if(o?.stopped && current.linkedFile?.checked?.state==='missing')return '原位置已找不到此文件，已暂停自动保存。';
 if(o?.stopped)return current.linkedFile?.checked?.state==='changed'
  ?'保存已暂停：磁盘文件已变化或移走，当前草稿保留。请打开磁盘版核对，或另存新文件。'
  :'保存仍暂停：再次检查不会恢复写回。当前草稿保留，请打开磁盘版核对或另存新文件。';
 return r?.ok===false?'未保存回原文件。请保留草稿，重新打开原文件核对，或另存新文件。':'';
}
