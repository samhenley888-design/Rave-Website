import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync} from 'node:fs';
import {resolve} from 'node:path';
import {JSDOM} from 'jsdom';

process.env.NODE_ENV='test';
process.env.DATA_DIR=mkdtempSync(resolve('./data-test-admin-'));
process.env.ADMIN_PASSWORD='admin-form-test-password';
process.env.APP_URL='http://localhost:3000';
process.env.STRIPE_SECRET_KEY='sk_test_placeholder';
process.env.STRIPE_WEBHOOK_SECRET='whsec_test';
const {server}=await import('../server.js');
await new Promise(done=>server.listen(0,'127.0.0.1',done));
const base=`http://127.0.0.1:${server.address().port}`;
const realFetch=globalThis.fetch;
const login=await realFetch(base+'/api/login',{method:'POST',headers:{origin:process.env.APP_URL,'Content-Type':'application/json'},body:JSON.stringify({password:process.env.ADMIN_PASSWORD})});
const cookie=login.headers.get('set-cookie').split(';')[0];
const dom=new JSDOM(readFileSync(new URL('../public/admin.html',import.meta.url),'utf8'),{url:process.env.APP_URL+'/admin'});
const originalFormData=globalThis.FormData,originalChannel=globalThis.BroadcastChannel;
globalThis.document=dom.window.document;
globalThis.FormData=dom.window.FormData;
globalThis.localStorage=dom.window.localStorage;
globalThis.BroadcastChannel=undefined;
dom.window.HTMLElement.prototype.scrollIntoView=function(){};
let saves=0;
globalThis.fetch=(path,options={})=>{
 if(path==='/api/admin/settings')saves++;
 return realFetch(base+path,{...options,headers:{...options.headers,origin:process.env.APP_URL,cookie}});
};
async function until(condition){
 for(let i=0;i<100;i++){if(condition())return;await new Promise(done=>setTimeout(done,10));}
 assert.fail('Admin UI did not finish the expected action');
}
after(()=>{globalThis.fetch=realFetch;globalThis.FormData=originalFormData;globalThis.BroadcastChannel=originalChannel;delete globalThis.document;delete globalThis.localStorage;dom.window.close();server.close();});

test('actual admin form saves settings to server and displays validation failures',async()=>{
 const document=dom.window.document;
 assert.ok(document.querySelector('#save-status'),'Save feedback element must exist in deployed HTML');
 await import('../public/admin.js');
 await until(()=>!document.querySelector('#dashboard').hidden);
 const form=document.querySelector('#settings');
 const values={name:'Valentines Night',eventDate:'2027-02-14',eventTime:'20:00',venue:'Nashville venue',age:'18+',price:'35.00',capacity:'150'};
 for(const [key,value] of Object.entries(values))form.elements.namedItem(key).value=value;
 form.elements.namedItem('sales').checked=true;
 form.requestSubmit();
 await until(()=>document.querySelector('#save-status').textContent.includes('Saved and verified'));
 assert.equal(saves,1);
 const published=await (await realFetch(base+'/api/event')).json();
 assert.equal(published.eventDate,'2027-02-14');assert.equal(published.eventTime,'20:00');assert.equal(published.date,'Sunday, February 14, 2027 at 8:00 PM Central Time');
 assert.equal(published.sales,true);assert.equal(published.price,3500);assert.equal(published.capacity,150);assert.equal(published.name,'Valentines Night');
 assert.match(document.querySelector('#save-status').textContent,/Tickets are available to buy/);
 await until(()=>!form.querySelector('button').disabled);
 assert.equal(form.elements.namedItem('eventDate').value,'2027-02-14');assert.equal(form.elements.namedItem('eventTime').value,'20:00');
 form.elements.namedItem('capacity').value='0';
 form.requestSubmit();
 await until(()=>document.querySelector('#save-status').textContent.includes('Set a ticket limit'));
 assert.equal(saves,2);
 assert.equal((await (await realFetch(base+'/api/event')).json()).capacity,150);
});

test('admin can mark event details TBD and enable free test mode without filling date, time, venue or age',async()=>{
 const document=dom.window.document,form=document.querySelector('#settings');
 const tbd=form.elements.namedItem('allTbd'),testMode=form.elements.namedItem('testMode');
 assert.equal(tbd.checked,false);assert.equal(testMode.checked,false);assert.equal(document.querySelector('#test-mode-banner').hidden,true);
 tbd.checked=true;tbd.dispatchEvent(new dom.window.Event('change',{bubbles:true}));
 for(const key of ['eventDate','eventTime','venue','age'])assert.equal(form.elements.namedItem(key).disabled,true,key+' is optional while TBD');
 form.elements.namedItem('capacity').value='150';
 testMode.checked=true;
 const before=saves;
 form.requestSubmit();
 await until(()=>saves===before+1&&document.querySelector('#save-status').textContent.includes('Saved and verified'));
 const published=await (await realFetch(base+'/api/event')).json();
 assert.equal(published.detailsTbd,true);assert.equal(published.date,'TBD');assert.equal(published.venue,'TBD');assert.equal(published.age,'TBD');assert.equal(published.testMode,true);
 assert.equal(published.capacity,150);
 await until(()=>!form.querySelector('button').disabled);
 assert.equal(document.querySelector('#test-mode-banner').hidden,false);
 // Turning TBD off restores the previously saved details.
 tbd.checked=false;tbd.dispatchEvent(new dom.window.Event('change',{bubbles:true}));
 testMode.checked=false;
 assert.equal(form.elements.namedItem('venue').disabled,false);
 assert.equal(form.elements.namedItem('eventDate').value,'2027-02-14');
 form.requestSubmit();
 await until(()=>saves===before+2&&document.querySelector('#save-status').textContent.includes('Saved and verified'));
 const restored=await (await realFetch(base+'/api/event')).json();
 assert.equal(restored.detailsTbd,false);assert.equal(restored.testMode,false);assert.equal(restored.venue,'Nashville venue');assert.equal(restored.date,'Sunday, February 14, 2027 at 8:00 PM Central Time');
});

test('admin greys out the price while Event details TBD is on and saves with the price ignored',async()=>{
 const document=dom.window.document,form=document.querySelector('#settings');
 await until(()=>!form.querySelector('button').disabled);
 const tbd=form.elements.namedItem('allTbd'),price=form.elements.namedItem('price');
 const savedPrice=price.value;
 tbd.checked=true;tbd.dispatchEvent(new dom.window.Event('change',{bubbles:true}));
 assert.equal(price.disabled,true);assert.equal(document.querySelector('#price-tbd-note').hidden,false);assert.equal(price.value,savedPrice);
 price.value='';
 const before=saves;form.requestSubmit();
 await until(()=>saves===before+1&&document.querySelector('#save-status').textContent.includes('Saved and verified'));
 await until(()=>!form.querySelector('button').disabled);
 const published=await (await realFetch(base+'/api/event')).json();
 assert.equal(published.price,null);assert.equal(published.priceTbd,true);
 assert.equal(form.elements.namedItem('price').value,savedPrice);
 tbd.checked=false;tbd.dispatchEvent(new dom.window.Event('change',{bubbles:true}));
 assert.equal(price.disabled,false);assert.equal(document.querySelector('#price-tbd-note').hidden,true);
 form.requestSubmit();
 await until(()=>saves===before+2&&document.querySelector('#save-status').textContent.includes('Saved and verified'));
 const restored=await (await realFetch(base+'/api/event')).json();
 assert.equal((restored.price/100).toFixed(2),savedPrice);assert.equal(restored.priceTbd,false);
});

test('admin can announce the date while time, venue, age and price stay TBD',async()=>{
 const document=dom.window.document,form=document.querySelector('#settings');
 await until(()=>!form.querySelector('button').disabled);
 const all=form.elements.namedItem('allTbd'),box=field=>form.elements.namedItem(field+'Tbd');
 all.checked=true;all.dispatchEvent(new dom.window.Event('change',{bubbles:true}));
 for(const field of ['date','time','venue','age','price'])assert.equal(box(field).checked,true,field);
 for(const key of ['eventDate','eventTime','eventEnd','venue','age','price'])assert.equal(form.elements.namedItem(key).disabled,true,key);
 // Uncheck only Date TBD: the date becomes editable, everything else stays greyed out.
 box('date').checked=false;box('date').dispatchEvent(new dom.window.Event('change',{bubbles:true}));
 assert.equal(all.checked,false);
 assert.equal(form.elements.namedItem('eventDate').disabled,false);
 for(const key of ['eventTime','eventEnd','venue','price'])assert.equal(form.elements.namedItem(key).disabled,true,key);
 form.elements.namedItem('eventDate').value='2027-02-14';
 const before=saves;form.requestSubmit();
 await until(()=>saves===before+1&&document.querySelector('#save-status').textContent.includes('Saved and verified'));
 await until(()=>!form.querySelector('button').disabled);
 const published=await (await realFetch(base+'/api/event')).json();
 assert.equal(published.dateTbd,false);assert.equal(published.timeTbd,true);assert.equal(published.venueTbd,true);assert.equal(published.priceTbd,true);
 assert.equal(published.date,'Sunday, February 14, 2027 at TBD');assert.equal(published.venue,'TBD');assert.equal(published.price,null);
 assert.equal(box('date').checked,false);assert.equal(box('time').checked,true);
 // Announce the time with an end time too.
 box('time').checked=false;box('time').dispatchEvent(new dom.window.Event('change',{bubbles:true}));
 form.elements.namedItem('eventTime').value='20:00';form.elements.namedItem('eventEnd').value='02:00';
 form.requestSubmit();
 await until(()=>saves===before+2&&document.querySelector('#save-status').textContent.includes('Saved and verified'));
 await until(()=>!form.querySelector('button').disabled);
 assert.equal((await (await realFetch(base+'/api/event')).json()).date,'Sunday, February 14, 2027 at Doors 8:00 PM – End 2:00 AM Central Time');
});
