// Keep the Electron and Node measurements on the same Markdown bytes.
const prose='Common article 中文😀 **bold *both* tail** [link](../guide.md "keep") and `code`. '.repeat(6);
const mixed='# Stable candidate\n\nOpening paragraph.\n\n'+Array.from({length:300},(_,i)=>
  '## Part '+i+'\n\n'+prose+'\n\n'+(i%20===0?
    '- [X] List **word'+i+'**\n  continued text [link](target "keep")\n- [ ] Next\n\n'+
    '> Quote **quote'+i+'**  \n> continued text\n\n':'')
).join('')+'| 名称 | 值 |\n| --- | --- |\n| 中文内容 | 保留 |\n';
module.exports = {mixed};
