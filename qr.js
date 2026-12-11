import QRCode from 'qrcode';
export function qrSvg(token){
 const {modules}=QRCode.create('NR1:'+token,{errorCorrectionLevel:'M'});
 const size=modules.size,paths=[];
 for(let y=0;y<size;y++)for(let x=0;x<size;x++)if(modules.data[y*size+x])paths.push(`M${x+4} ${y+4}h1v1h-1z`);
 return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size+8} ${size+8}" width="320" height="320" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="white"/><path d="${paths.join('')}" fill="black"/></svg>`;
}
