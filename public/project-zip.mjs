// Versioned, bounded, single-entry STORE ZIP. No filesystem extraction or remote assets.
export const MAX_PROJECT_BYTES = 36_000_000;
const encoder = new TextEncoder(), decoder = new TextDecoder('utf-8', { fatal: true });
const name = encoder.encode('project.json');
const fail = () => { throw new Error('作品ZIPの形式・サイズ・整合性を確認できません。'); };
export function crc32(bytes) { let c = 0xffffffff; for (const b of bytes) { c ^= b; for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return (c ^ 0xffffffff) >>> 0; }
function validate(value) {
  let count = 0;
  function walk(v, depth) {
    if (++count > 200000 || depth > 30) fail();
    if (v && typeof v === 'object') {
      for (const [k, x] of Object.entries(v)) {
        if (/^(?:__proto__|prototype|constructor|api[_-]?key|access[_-]?token|refresh[_-]?token|password|authorization|cookie|credential|credentials)$/i.test(k)) fail();
        walk(x, depth + 1);
      }
    }
  }
  if (!value || value.app !== 'E.D.E.N.' || value.version !== 1 || !['novel', 'manga'].includes(value.kind)) fail();
  walk(value, 0); return value;
}
export function encodeProjectZip(value) {
  validate(value);
  const data = encoder.encode(JSON.stringify(value)); if (data.length > MAX_PROJECT_BYTES) fail();
  const crc = crc32(data), off = 30 + name.length + data.length, central = 46 + name.length;
  const out = new Uint8Array(off + central + 22), v = new DataView(out.buffer);
  const w16 = (o,n) => v.setUint16(o,n,true), w32 = (o,n) => v.setUint32(o,n,true);
  w32(0,0x04034b50); w16(4,20); w32(14,crc); w32(18,data.length); w32(22,data.length); w16(26,name.length); out.set(name,30); out.set(data,30+name.length);
  w32(off,0x02014b50); w16(off+4,20); w16(off+6,20); w32(off+16,crc); w32(off+20,data.length); w32(off+24,data.length); w16(off+28,name.length); out.set(name,off+46);
  const end=off+central; w32(end,0x06054b50); w16(end+8,1); w16(end+10,1); w32(end+12,central); w32(end+16,off); return out;
}
export function decodeProjectZip(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 122 || bytes.length > MAX_PROJECT_BYTES + 122) fail();
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), r16=o=>v.getUint16(o,true), r32=o=>v.getUint32(o,true);
  const end=bytes.length-22;
  if(r32(end)!==0x06054b50 || r16(end+4)||r16(end+6)||r16(end+8)!==1||r16(end+10)!==1||r16(end+20)) fail();
  const off=r32(end+16); if(off<42||off+58!==end||r32(end+12)!==58) fail();
  if(r32(0)!==0x04034b50||r16(6)||r16(8)||r16(26)!==12||r16(28)||r32(18)!==r32(22)||r32(18)+42!==off) fail();
  if(r32(off)!==0x02014b50||r16(off+8)||r16(off+10)||r16(off+28)!==12||r16(off+30)||r16(off+32)||r16(off+34)||r32(off+42)) fail();
  if(decoder.decode(bytes.subarray(30,42))!=='project.json'||decoder.decode(bytes.subarray(off+46,off+58))!=='project.json') fail();
  const data=bytes.subarray(42,off); if(r32(off+20)!==data.length||r32(off+24)!==data.length||r32(off+16)!==r32(14)||crc32(data)!==r32(14)) fail();
  return validate(JSON.parse(decoder.decode(data)));
}
