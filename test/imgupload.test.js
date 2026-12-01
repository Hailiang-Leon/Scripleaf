// 上传命令输出解析
const ImgMan = require('../app/js/imgman.js');
let pass = 0, fail = 0;
function eq(a, b, name) { const ok = JSON.stringify(a) === JSON.stringify(b); ok ? pass++ : (fail++, console.log('FAIL', name, JSON.stringify(a), JSON.stringify(b))); }
const P = ImgMan.parseUploadOutput;
eq(P('Upload Success:\nhttps://x.com/a.png\n', 1), ['https://x.com/a.png'], 'picgo 单张');
eq(P('Upload Success:\nhttps://x.com/a.png\nhttps://x.com/b.png\n', 2), ['https://x.com/a.png', 'https://x.com/b.png'], 'picgo 两张');
eq(P('log https://noise\nhttps://x.com/a.png\nhttps://x.com/b.png', 1), ['https://x.com/b.png'], '多于 n 取最后 n 行');
eq(P('https://x.com/a.png', 2), null, '少于 n 失败');
eq(P('Error: no config', 1), null, '没有地址');
eq(P('', 1), null, '空输出');
eq(P(null, 1), null, 'null');
eq(P('  https://x.com/a%20b.png  \r\n', 1), ['https://x.com/a%20b.png'], 'CRLF 与空白');
eq(P('https://x.com/a.png', 0), null, 'n=0');
eq(P('![](https://x.com/a.png)', 1), null, '带 Markdown 包装的不算');
console.log('\n' + (fail ? '❌' : '✅') + ' ' + pass + ' passed, ' + fail + ' failed');
if (fail) process.exit(1);
