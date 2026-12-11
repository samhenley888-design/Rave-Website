import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

test('staff screen distinguishes admission, duplicate, sandbox and network failure',async()=>{
 const dom=new JSDOM(readFileSync(new URL('../public/scan.html',import.meta.url),'utf8'),{url:'https://nashvilleraves.com/scan',runScripts:'outside-only'});
 const {window}=dom,$=id=>window.document.getElementById(id);
 window.HTMLCanvasElement.prototype.getContext=()=>({});
 window.AbortSignal.timeout=()=>undefined;
 let reply={status:'admitted',name:'Guest',ordinal:1},networkError=false;
 window.fetch=async()=>{if(networkError)throw Error('Connection lost');return {ok:true,json:async()=>reply};};
 window.eval(readFileSync(new URL('../public/scan.js',import.meta.url),'utf8'));
 const wait=async predicate=>{for(let i=0;i<50;i++){if(predicate())return;await new Promise(resolve=>setTimeout(resolve,5));}assert.fail('Scanner did not update');};
 await wait(()=>!$('door').hidden);
 $('token').value='NR1:'+'a'.repeat(48);
 const submit=()=> $('manual').dispatchEvent(new window.Event('submit',{cancelable:true}));
 submit();await wait(()=>$('result').className==='good');assert.match($('result').textContent,/VALID — ADMIT ONE/);
 reply={status:'used',checkedAt:new Date().toISOString()};submit();await wait(()=>$('result').className==='bad');assert.match($('result').textContent,/DO NOT ADMIT/);
 $('test-mode').checked=true;$('test-mode').onchange();reply={status:'admitted'};submit();await wait(()=>$('result').className==='practice');assert.match($('result').textContent,/NO ADMISSION/);
 networkError=true;submit();await wait(()=>$('result').className==='bad');assert.match($('result').textContent,/NOT CONFIRMED/);
 dom.window.close();
});
