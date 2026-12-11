import { qrSvg } from './qr.js';
import { Resvg } from '@resvg/resvg-js';
import { eventText, moneyText } from './public/event-date.js';

const escape=value=>String(value??'').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function lines(value,width){
 const result=[];let line='';
 for(const word of String(value??'').split(/\s+/)){
  for(let i=0;i<word.length;i+=width){const part=word.slice(i,i+width);if((line+' '+part).trim().length>width){result.push(line);line=part;}else line=(line+' '+part).trim();}
 }
 if(line)result.push(line);return result;
}
export function renderTicketImage(order,event,admission){
 event={...event,date:eventText(event.date),venue:eventText(event.venue),age:eventText(event.age)};
 const test=Boolean(order.test_free);
 let y=130;
 const blocks=[];
 function text(value,size=28,color='#341121',bold=false,width=48){
  for(const line of lines(value,width)){blocks.push(`<text x="58" y="${y}" font-size="${size}" font-weight="${bold?700:400}" fill="${color}">${escape(line)}</text>`);y+=size+12;}
 }
 text(event.name,44,'#341121',true,30);y+=20;
 text('GUEST LIST NAME',17,'#7d3651',true);
 text(order.buyer_name||'Name missing — contact the organizer',38,'#341121',true,34);y+=14;
 text(`ADMIT ${admission?1:order.quantity}  /  ${test?'TEST TICKET':'PAYMENT CONFIRMED'}`,22,'#9f1949',true);y+=12;
 text(test?'TEST ORDER - FREE (test), NO PAYMENT TAKEN':`Paid: ${moneyText(order.total)}`,24);
 text(`Email: ${order.email}`,20,'#653247',false,55);y+=12;
 text(`When: ${event.date}`,24);text(`Where: ${event.venue}`,24);text(`Age policy: ${event.age}`,22);y+=22;
 const perforation=y;y+=45;
 text('BE READY TO SHOW YOUR QR CODE AT THE DOOR',22,'#9f1949',true);
 text(admission?`Ticket ${admission.ordinal} of ${order.quantity}`:'Each guest has a separate single-use QR code.',20,'#341121',false,54);
 text('Keep codes private. Only the first scan admits entry.',20,'#341121',false,54);y+=15;
 if(admission){blocks.push(qrSvg(admission.token).replace('<svg ',`<svg x="240" y="${y}" `));y+=350;}
 text('NO ALCOHOL INSIDE / CLEAR BAGS ONLY',20,'#341121',true);
 const height=y+35;
 const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="${height}" viewBox="0 0 800 ${height}"><rect width="800" height="${height}" rx="24" fill="#1e0b14"/><rect x="18" y="18" width="764" height="${height-36}" rx="17" fill="#ffe0ec"/><path d="M35 18 H765 Q782 18 782 35 V80 H18 V35 Q18 18 35 18" fill="#ff79a6"/><g font-family="DejaVu Sans,Arial,sans-serif"><text x="58" y="57" font-size="18" font-weight="700" fill="#341121">NASHVILLE RAVES / VALENTINE'S EDITION</text><path d="M712 43 C699 25 680 39 692 53 L712 69 732 53 C744 39 725 25 712 43" fill="#ad174b"/>${blocks.join('')}<path d="M42 ${perforation} H758" stroke="#bc6385" stroke-width="2" stroke-dasharray="9 8"/><circle cx="18" cy="${perforation}" r="18" fill="#1e0b14"/><circle cx="782" cy="${perforation}" r="18" fill="#1e0b14"/></g></svg>`;
 return new Resvg(svg,{font:{loadSystemFonts:true,defaultFontFamily:'DejaVu Sans'}}).render().asPng();
}
