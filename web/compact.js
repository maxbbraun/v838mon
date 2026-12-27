// Halve the resolution in x and y while retaining every depth plane.
// The last slab may fill only part of the upload buffer.
function reduceSlab(raw,nx,ny,planes,kind){
  if(kind!=='data' && kind!=='sampling' && kind!=='bandRatios')throw new TypeError('Unknown slab encoding.');
  if(Object.prototype.toString.call(raw)!=='[object Uint8Array]')throw new TypeError('Expected byte data.');
  const stride=nx*(kind==='bandRatios'?2:1),bytes=stride*ny*planes;
  if(!Number.isSafeInteger(nx)||!Number.isSafeInteger(ny)||!Number.isSafeInteger(planes)||
     nx<=0||ny<=0||(nx&1)||(ny&1)||planes<0||!Number.isSafeInteger(bytes)||bytes>raw.length)
    throw new RangeError('Invalid slab dimensions or truncated data.');
  const out=new Uint8Array(bytes/4);
  let k=0;
  // Each plane has an even row count, so row pairs never cross a z boundary.
  for(let row=0;row<bytes;row+=2*stride){
    const end=row+stride;
    if(kind==='data'){
      // Average linear emissivity, then encode the cube root of the mean.
      for(let i=row;i<end;i+=2){
        const a=raw[i],b=raw[i+1],c=raw[i+stride],d=raw[i+stride+1];
        out[k++]=Math.round(Math.cbrt((a*a*a+b*b*b+c*c*c+d*d*d)/4));
      }
    }else if(kind==='sampling'){
      for(let i=row;i<end;i+=2)
        out[k++]=(raw[i]+raw[i+1]+raw[i+stride]+raw[i+stride+1]+2)>>2;
    }else{
      // Averaging the log-ratio codes preserves their common offset of 128.
      for(let i=row;i<end;i+=4){
        const j=i+stride;
        out[k++]=(raw[i]+raw[i+2]+raw[j]+raw[j+2]+2)>>2;
        out[k++]=(raw[i+1]+raw[i+3]+raw[j+1]+raw[j+3]+2)>>2;
      }
    }
  }
  return out;
}
