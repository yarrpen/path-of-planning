// Round-trips official-format tree codes through the link reader.
// Usage: node test/treelink.test.js
const assert = require('assert');
const { decodeTreeLink } = require('../src/games/poe1/treelink.js');
const toCode = bytes => Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_');
const be = id => [id >> 8, id & 255];

// atlas, version 6, as the official site and poe.ninja write it
const atlasIds = [63753, 57123, 23827];
const atlasCode = toCode([0, 0, 0, 6, 0, 0, atlasIds.length, ...atlasIds.flatMap(be), 0, 0]);
for (const url of [
  `https://poe.ninja/poe1/atlas-trees/covens/tree/${atlasCode}/full`,
  `https://poe.ninja/poe1/atlas-trees/covens/tree/${atlasCode}?type=x`,
  `https://www.pathofexile.com/fullscreen-atlas-skill-tree/${atlasCode}`,
  atlasCode,
]) {
  const r = decodeTreeLink(url);
  if (!r) console.log("failed:", url);
  assert.deepStrictEqual(r.ids, atlasIds, url);
}
assert.strictEqual(decodeTreeLink(`https://poe.ninja/poe1/atlas-trees/covens/tree/${atlasCode}/full`).kindHint, 'atlas');

// passive, version 6, Witch (3), with a mastery choice
const pIds = [44298, 13164];
const pCode = toCode([0, 0, 0, 6, 3, 0, pIds.length, ...pIds.flatMap(be), 0, 1, ...be(48385), ...be(44298)]);
const p = decodeTreeLink(`https://www.pathofexile.com/passive-skill-tree/${pCode}`);
assert.deepStrictEqual(p.ids, pIds);
assert.strictEqual(p.classIndex, 3);
assert.strictEqual(p.kindHint, 'passive');
assert.deepStrictEqual(p.choices, { 44298: 48385 });

// poeplanner layout: 5 byte header, LE16 count, LE16 ids
const pp = toCode([0, 0, 0, 7, 0, 3, 0, ...atlasIds.flatMap(id => [id & 255, id >> 8])]);
assert.deepStrictEqual(decodeTreeLink(`https://poeplanner.com/atlas-tree/${pp}`).ids, atlasIds);

assert.strictEqual(decodeTreeLink('hello'), null);

// Path of Building: base64url(zlib(XML)), active spec, mastery choices, share links
const { pobRawUrl, pobBytes, decodePob } = require('../src/games/poe1/treelink.js');
const pobXml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding><Build level="90" className="Witch" ascendClassName="Necromancer">
</Build><Tree activeSpec="2"><TreeView searchStr=""/>
<Spec title="Early" classId="3" ascendClassId="1" treeVersion="3_25" nodes="1,2" masteryEffects=""><URL>x</URL></Spec>
<Spec title="Final" classId="3" ascendClassId="1" treeVersion="3_25" nodes="100,200,300" masteryEffects="{44298,48385}">
<URL>https://www.pathofexile.com/passive-skill-tree/AAAABgMBAAA=</URL><Sockets/></Spec></Tree></PathOfBuilding>`;
const pobCode = require('zlib').deflateSync(pobXml, { level: 9 }).toString('base64').replace(/\+/g, '-').replace(/\//g, '_');
assert.ok(pobBytes(pobCode));
assert.ok(!pobBytes('AAAABgMBAAA'));
const syncCheck = decodePob(pobCode).then(async l => {
  assert.strictEqual(l.title, 'Final');
  assert.strictEqual(l.classIndex, 3);
  assert.deepStrictEqual(l.ids, [100, 200, 300]);
  assert.deepStrictEqual(l.choices, { 44298: 48385 });
  assert.strictEqual(l.specCount, 2);
  assert.strictEqual(pobRawUrl('https://pobb.in/AbC_12-x'), 'https://pobb.in/pob/AbC_12-x');
  assert.strictEqual(pobRawUrl('https://pastebin.com/Xyz12AB'), 'https://pastebin.com/raw/Xyz12AB');
  assert.strictEqual(pobRawUrl('https://poe.ninja/pob/1a2b'), 'https://poe.ninja/poe1/pob/raw/1a2b');
  assert.strictEqual(pobRawUrl('https://www.pathofexile.com/passive-skill-tree/AAAABg'), null);
  // writing PoB codes: read back by the same parser
  const T = require('../src/games/poe1/treelink.js');
  const out = await T.encodePob({ className: 'Witch', classId: 3, nodes: [100, 200, 2491], clusterIds: [65760, 65762],
    choices: { 200: 1234 }, jewels: { 2491: { kind: 'large', passives: 8, notables: 3, sockets: 2, label: "Kitava's Gift" } } });
  const back = await T.decodePob(out);
  assert.strictEqual(back.classIndex, 3);
  assert.deepStrictEqual(back.ids.slice().sort((a, b) => a - b), [100, 200, 2491]);
  assert.deepStrictEqual(back.clusterIds.slice().sort((a, b) => a - b), [65760, 65762]);
  assert.strictEqual(back.choices[200], 1234);
  const jw = back.clusterJewels[0];
  assert.deepStrictEqual([jw.size, jw.passives, jw.notables.length, jw.sockets, jw.name], [2, 8, 3, 2, "Kitava's Gift"]);
  assert.strictEqual(T.decodeTreeLink(T.encodeTreeLink({ kind: 'passive', classIndex: 4, nodes: [5, 6], clusterIds: [65536 + 21] })).clusterIds[0], 65557);
  console.log('treelink OK (incl. Path of Building)');
});
syncCheck.catch(e => { console.error(e); process.exit(1); });
