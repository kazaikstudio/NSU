import fs from 'fs';

const path = 'components/NollPlayer.tsx';
const content = fs.readFileSync(path, 'utf8');
const eol = content.includes('\r\n') ? '\r\n' : '\n';
const lines = content.split(eol);

let containerIdx = -1;
for (let i = 0; i < lines.length; i++) {
  if (lines[i] === '            <div className="mx-auto flex w-full max-w-md flex-col gap-4 lg:hidden">') {
    containerIdx = i;
    break;
  }
}
if (containerIdx < 0) throw new Error('container open not found');

let aOpenIdx = -1;
for (let i = 0; i < lines.length; i++) {
  if (lines[i] === '              <div className="flex items-center justify-between px-2">') {
    aOpenIdx = i;
    break;
  }
}
if (aOpenIdx < 0) throw new Error('block A open not found');

let bOpenIdx = -1;
for (let i = 0; i < lines.length; i++) {
  if (lines[i] === '              <div>' && (i + 1) < lines.length && lines[i + 1].startsWith('                <input')) {
    bOpenIdx = i;
    break;
  }
}
if (bOpenIdx < 0) throw new Error('block B open not found');
if (!(bOpenIdx > aOpenIdx)) throw new Error('unexpected block order');

let aCloseIdx = -1;
for (let i = aOpenIdx + 1; i < lines.length; i++) {
  if (lines[i] === '              </div>') {
    aCloseIdx = i;
    break;
  }
}
if (aCloseIdx < 0) throw new Error('block A close not found');

let bCloseIdx = -1;
for (let i = bOpenIdx + 1; i < lines.length; i++) {
  if (lines[i] === '              </div>') {
    bCloseIdx = i;
    break;
  }
}
if (bCloseIdx < 0) throw new Error('block B close not found');

if (lines[aCloseIdx + 1].trim() !== '') {
  throw new Error('expected blank line after block A, got: ' + JSON.stringify(lines[aCloseIdx + 1]));
}

const head = lines.slice(0, aOpenIdx);
const blockB = lines.slice(bOpenIdx, bCloseIdx + 1);
const blockA = lines.slice(aOpenIdx, aCloseIdx + 1);
const tail = lines.slice(bCloseIdx + 1);

const next = head.concat(blockB, [''], blockA, tail);
fs.writeFileSync(path, next.join(eol));
console.log('reordered');
