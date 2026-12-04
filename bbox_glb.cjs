const fs = require('fs');
const path = require('path');

function readGlb(file) {
  const buf = fs.readFileSync(file);
  let offset = 12, json = null;
  while (offset < buf.length) {
    const len = buf.readUInt32LE(offset);
    const type = buf.readUInt32LE(offset + 4);
    if (type === 0x4E4F534A) json = JSON.parse(buf.subarray(offset + 8, offset + 8 + len).toString('utf8'));
    offset += 8 + len + ((4 - (len % 4)) % 4);
  }
  return json;
}
const dir = 'C:/Users/HP/AppData/Local/Temp/opencode/slowroads_extract/build/_app/immutable/assets';
for (const f of process.argv.slice(2)) {
  const g = readGlb(path.join(dir, f));
  console.log('==== ' + f + ' ====');
  (g.nodes || []).forEach((n, i) => {
    if (n.mesh === undefined) return;
    const prim = g.meshes[n.mesh].primitives[0];
    const acc = g.accessors[prim.attributes.POSITION];
    console.log(`  node[${i}] "${n.name}" mesh "${g.meshes[n.mesh].name}" verts=${acc.count}`,
      'min=', acc.min && acc.min.map(v => +v.toFixed(2)),
      'max=', acc.max && acc.max.map(v => +v.toFixed(2)),
      'attrs=', Object.keys(prim.attributes).join(','));
  });
}
