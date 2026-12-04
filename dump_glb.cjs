const fs = require('fs');
const path = require('path');

function readGlb(file) {
  const buf = fs.readFileSync(file);
  const magic = buf.readUInt32LE(0);
  if (magic !== 0x46546C67) throw new Error('not glb');
  let offset = 12;
  let json = null;
  while (offset < buf.length) {
    const len = buf.readUInt32LE(offset);
    const type = buf.readUInt32LE(offset + 4);
    const data = buf.subarray(offset + 8, offset + 8 + len);
    if (type === 0x4E4F534A) json = JSON.parse(data.toString('utf8'));
    offset += 8 + len + ((4 - (len % 4)) % 4);
  }
  return json;
}

const dir = 'C:/Users/HP/AppData/Local/Temp/opencode/slowroads_extract/build/_app/immutable/assets';
const files = process.argv.slice(2);
for (const f of files) {
  const full = path.join(dir, f);
  const g = readGlb(full);
  console.log('==== ' + f + ' ====');
  console.log('nodes:', (g.nodes || []).map(n => ({ name: n.name, mesh: n.mesh, children: n.children, t: n.translation, s: n.scale, r: n.rotation })));
  console.log('meshes:', (g.meshes || []).map(m => ({ name: m.name, prims: m.primitives.length, mats: m.primitives.map(p => p.material), attrs: m.primitives.map(p => Object.keys(p.attributes)) })));
  console.log('materials:', JSON.stringify(g.materials || [], null, 1));
  console.log('images:', (g.images || []).map(i => i.uri || ('bufferView ' + i.bufferView)));
  console.log('textures:', g.textures);
  console.log('scenes:', g.scenes);
}
