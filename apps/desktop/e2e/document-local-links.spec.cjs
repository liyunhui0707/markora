const { test, expect, _electron } = require('@playwright/test');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

for (const editing of [false, true]) {
  test('local delivery links and path blocks in ' + (editing ? 'writing' : 'reading') + ' mode', async ({}, info) => {
    if (!process.env.E2E_ELECTRON_EXECUTABLE) throw Error('isolated Electron required');
    const cwd = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'document-safe-create-links-')));
    const folder = path.join(info.outputDir, 'document');
    const media = path.join(info.outputDir, '音频 素材');
    await fs.mkdir(folder, {recursive:true});
    await fs.mkdir(media, {recursive:true});
    for (const name of ['样稿.pdf','样音.mp3','打包.zip']) await fs.writeFile(path.join(media,name), '');
    const destination = '../' + encodeURIComponent(path.basename(media));
    const paths = ['样稿.pdf','样音.mp3','打包.zip'].map(name => '/项目/' + '非常长的中文目录/'.repeat(16) + name).join('\n');
    const source = ['| 样稿 | 整本 | 附件 |','|---|---|---|',
      '| [PDF]('+destination+'/样稿.pdf) | [09:36]('+destination+'/样音.mp3) | [ZIP]('+destination+'/打包.zip) |',
      '', '[目录]('+destination+')　[缺失](./missing.pdf)', '', '```text', paths, '```', '', '```text', '普通说明', '```'].join('\n');
    const original = path.join(folder,'交付.md');
    await fs.writeFile(original, source);
    const app = await _electron.launch({executablePath:process.env.E2E_ELECTRON_EXECUTABLE,
      args:[path.resolve(__dirname,'../main.js'),'--document-readonly', ...(editing ? ['--document-writing-open','--document-persistent-copy'] : [])],
      cwd, env:{PATH:'/usr/bin:/bin:/usr/sbin:/sbin',LANG:'en_US.UTF-8',TMPDIR:os.tmpdir()}, chromiumSandbox:true});
    try {
      const page = await app.firstWindow();
      await app.evaluate(({BrowserWindow,dialog,shell},file) => {
        const win = BrowserWindow.getAllWindows()[0];
        win.linkActions = [];
        win.previewFile = file => win.linkActions.push(['preview',file]);
        shell.showItemInFolder = file => win.linkActions.push(['reveal',file]);
        dialog.showOpenDialog = async () => ({canceled:false,filePaths:[file]});
        win.setSize(850,700);
      },original);
      await page.locator('#empty-open').click();
      const root = page.locator('#editor .tiptap');
      await expect(root.locator('table td')).toHaveCount(3);
      const snap=()=>page.evaluate(async()=>(await window.documentDemo.snapshot({sessionId:document.querySelector('#documents').value})).snapshot);
      expect((await snap()).readOnly).toBe(!editing);
      const actions=()=>app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].linkActions);
      const pdf=root.getByRole('link',{name:'PDF',exact:true});
      const gesture = editing ? {modifiers:['Meta']} : {};
      await pdf.evaluate(el => el.click());
      if (editing) await pdf.click();
      expect(await actions()).toEqual([]);
      for (const [i,label] of ['PDF','09:36','ZIP','目录'].entries()) {
        await root.getByRole('link',{name:label,exact:true}).click(gesture);
        await expect.poll(async()=>(await actions()).length).toBe(i+1);
      }
      expect(await actions()).toEqual([['preview',path.join(media,'样稿.pdf')],['preview',path.join(media,'样音.mp3')],
        ['reveal',path.join(media,'打包.zip')],['reveal',media]]);
      const audio = root.getByRole('link',{name:'09:36'});
      await audio.focus();
      await audio.press('Enter');
      await expect.poll(async()=>(await actions()).length).toBe(5);
      expect((await actions())[4]).toEqual(['preview',path.join(media,'样音.mp3')]);
      await root.getByRole('link',{name:'缺失'}).click(gesture);
      await expect(page.locator('#viewer-status-message')).toHaveText('链接目标已移动或删除。');
      const block=root.locator('pre.document-path-list');
      await expect(block).toHaveCount(1);
      expect(await block.evaluate(el=>el.scrollWidth>el.clientWidth)).toBe(true);
      expect(await block.locator('code').evaluate(el=>{
        const range = document.createRange(); range.selectNodeContents(el);
        const sel = getSelection(); sel.removeAllRanges(); sel.addRange(range); return sel.toString();
      })).toBe(paths);
      expect((await snap()).source).toBe(source);
      expect(await fs.readFile(original,'utf8')).toBe(source);
    } finally { await app.close(); }
  });
}
