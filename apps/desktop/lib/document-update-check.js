'use strict';

const RELEASES = 'https://github.com/liyunhui0707/markora/releases/latest';
const API = 'https://api.github.com/repos/liyunhui0707/markora/releases/latest';

function versionParts(value) {
  if (typeof value !== 'string' || !/^\d{1,8}\.\d{1,8}\.\d{1,8}$/.test(value)) throw Error('Unexpected release version');
  return value.split('.').map(Number);
}

// Called only from the native Help menu. No file contents or renderer inputs.
function createUpdateCheck({current, show, open, request = fetch}) {
  let busy = false;
  return async function check() {
    if (busy) return;
    busy = true;
    try {
      let message, detail;
      try {
        const response = await request(API, {signal:AbortSignal.timeout(8000), redirect:'error', credentials:'omit'});
        if (!response.ok) throw Error('Release unavailable');
        const release = await response.json();
        if (release.draft !== false || release.prerelease !== false || !release.tag_name?.startsWith('v')) throw Error('Unexpected release');
        const latest = release.tag_name.slice(1);
        const here = versionParts(current), there = versionParts(latest);
        const difference = there.findIndex((part, i) => part !== here[i]);
        const newer = difference !== -1 && there[difference] > here[difference];
        message = newer ? '有新版本 Markora ' + latest : '当前无需更新';
        detail = '当前版本 ' + current + '，最新正式版 ' + latest + '。';
      } catch {
        message = '暂时无法检查更新';
        detail = '当前版本 ' + current + '。请检查网络，或打开 GitHub 发布页查看。';
      }
      const choice = await show({type:'info', message, detail, buttons:['完成','打开发布页'], defaultId:0, cancelId:0, noLink:true});
      if (choice.response === 1) {
        try { await open(RELEASES); }
        catch { await show({type:'warning',message:'无法打开浏览器',detail:RELEASES,buttons:['完成']}); }
      }
    } finally { busy = false; }
  };
}

module.exports = {createUpdateCheck};
