// Check the JPEG container independently of the browser's HDR support.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const src=fs.readFileSync(__dirname+'/../web/hdr.js','utf8');
const pack=vm.runInNewContext(src+'\ngainMapJPEG',{Blob,TextEncoder});
// Synthetic 1x1 gray JPEG with and without its 18-byte JFIF segment.
const jpg=Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAICAgICAQICAgIDAgIDAwYEAwMDAwcFBQQGCAcJCAgHCAgJCg0LCQoMCggICw8LDA0ODg8OCQsQERAOEQ0ODg7/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAABP/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AO//Z','base64');
const scan=jpg.subarray(20),bare=Buffer.concat([jpg.subarray(0,2),scan]);
function packet(image,signature,marker){
  const i=image.indexOf(signature);
  assert(i>=4);
  assert.equal(image.readUInt16BE(i-4),marker);
  return image.subarray(i+signature.length,i+image.readUInt16BE(i-2)-2);
}
async function check(base,map){
  const blob=pack(base,map);
  assert.equal(blob.type,'image/jpeg');
  const bytes=Buffer.from(await blob.arrayBuffer());
  const tiff=packet(bytes,'MPF\0',0xffe2),start=tiff.byteOffset-bytes.byteOffset;
  assert.equal(tiff.readUInt32BE(0),0x4d4d002a);
  const ifd=tiff.readUInt32BE(4);
  assert.equal(tiff.readUInt16BE(ifd),3);
  const entry=tiff.readUInt32BE(ifd+2+24+8);
  assert.equal(tiff.readUInt32BE(entry+8),0);
  const end=tiff.readUInt32BE(entry+4);
  assert.equal(start+tiff.readUInt32BE(entry+24),end);
  const primary=bytes.subarray(0,end),secondary=bytes.subarray(end);
  assert.equal(tiff.readUInt32BE(entry+20),secondary.length);
  for(const [image,input] of [[primary,base],[secondary,map]]){
    assert.deepEqual(image.subarray(0,input.length-scan.length),input.subarray(0,-scan.length));
    assert.deepEqual(image.subarray(-scan.length),scan);
  }
  const xml=image=>packet(image,'http://ns.adobe.com/xap/1.0/\0',0xffe1).toString();
  assert.equal(Number(xml(primary).match(/Item:Length="(\d+)"/)[1]),secondary.length);
  assert.match(xml(secondary),/hdrgm:HDRCapacityMax="4"/);
  const iso=image=>packet(image,'urn:iso:std:iso:ts:21496:-1\0',0xffe2);
  assert.deepEqual(iso(primary),Buffer.alloc(4));
  const info=iso(secondary);
  assert.equal(info.length,61);
  assert.deepEqual([...info.subarray(0,5)],[0,0,0,0,64]);
  assert.deepEqual(Array.from({length:14},(_,i)=>info.readUInt32BE(5+4*i)),[0,1,4,1,0,1,4,1,1,1,0,1,0,1]);
}
for(const bad of [jpg.subarray(1),jpg.subarray(0,-1),Buffer.from('ffd8ffe00001ffd9','hex'),Buffer.from('ffd8ffe0ffffffd9','hex')]){
  assert.throws(()=>pack(bad,jpg),/JPEG/);
  assert.throws(()=>pack(jpg,bad),/JPEG/);
}
Promise.all([check(jpg,bare),check(bare,jpg),check(jpg,jpg),check(bare,bare)])
  .then(()=>console.log('JPEG gain map headers, offsets and input validation passed.'));
