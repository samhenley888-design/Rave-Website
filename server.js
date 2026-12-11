import http from 'node:http';
import { readFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import Stripe from 'stripe';

const dir = resolve(process.env.DATA_DIR || './data');
mkdirSync(dir, { recursive: true });
const db = new DatabaseSync(resolve(dir, 'rave.db'));
db.exec(`PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, email TEXT, quantity INTEGER, total INTEGER, code TEXT UNIQUE, used INTEGER DEFAULT 0, created TEXT DEFAULT CURRENT_TIMESTAMP);`);
db.prepare('INSERT OR IGNORE INTO settings VALUES (1, ?)').run(JSON.stringify({name:'AFTERGLOW',date:'Date to be announced',venue:'Location to be announced',age:'Age policy to be announced',price:2500,sales:false}));
const settings = () => JSON.parse(db.prepare('SELECT value FROM settings WHERE id=1').get().value);
const stripe = process.env.STRIPE_SECRET_KEY ? new Stripe(process.env.STRIPE_SECRET_KEY) : null;
const origin = new URL(process.env.APP_URL || (process.env.NODE_ENV === 'production' ? 'https://nashvilleraves.com' : 'http://localhost:3000')).origin;
// Explicit trusted domains: never trust a caller's Host or forwarded headers.
const allowedOrigins = new Set([origin, 'https://nashvilleraves.com', 'https://www.nashvilleraves.com']);
const password = process.env.ADMIN_PASSWORD || '';
const hash = v => createHash('sha256').update(v).digest();
const ready = () => Boolean(stripe && process.env.STRIPE_WEBHOOK_SECRET);
const limits = new Map();
function limit(key, max) {
 const now=Date.now(); let entry=limits.get(key);
 if (!entry || entry.until<now) { entry={count:0,until:now+600000}; limits.set(key,entry); }
 if (++entry.count>max) throw Object.assign(new Error('Too many attempts. Please try again in 10 minutes.'),{status:429});
}
setInterval(()=>{for(const [k,v] of limits) if(v.until<Date.now()) limits.delete(k); db.prepare('DELETE FROM sessions WHERE expires < ?').run(Date.now());},60000).unref();
function fail(message,status=400){throw Object.assign(new Error(message),{status});}
async function body(req){let chunks=[],size=0;for await(const chunk of req){size+=chunk.length;if(size>262144) fail('Request too large',413); chunks.push(chunk);}return Buffer.concat(chunks);}
function authenticated(req){const token=(req.headers.cookie||'').match(/(?:^|; )session=([a-f0-9]{64})(?:;|$)/)?.[1];return token && db.prepare('SELECT token FROM sessions WHERE token=? AND expires>?').get(hash(token).toString('hex'),Date.now());}
export function fulfill(session){
 if(session.payment_status!=='paid' || session.metadata?.app!=='afterglow') return null;
 const quantity=Number(session.metadata.quantity);
 if(!Number.isInteger(quantity)||quantity<1||quantity>8) fail('Invalid payment quantity');
 db.prepare('INSERT OR IGNORE INTO orders (id,email,quantity,total,code) VALUES (?,?,?,?,?)').run(session.id,session.customer_details?.email||'',quantity,session.amount_total,randomBytes(10).toString('hex').toUpperCase());
 return db.prepare('SELECT code,quantity,total FROM orders WHERE id=?').get(session.id);
}
const files={'/':'index.html','/admin':'admin.html','/success':'success.html','/style.css':'style.css','/app.js':'app.js','/admin.js':'admin.js','/success.js':'success.js'};
export const server=http.createServer(async(req,res)=>{
 res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('Cache-Control','no-store');
 res.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
 const send=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(data));};
 try{
 const url=new URL(req.url,origin), path=url.pathname;
 if(req.method==='GET'&&path==='/api/health')return send(200,{ok:true});
 if(req.method==='POST'&&path==='/api/webhook'){
  if(!ready())fail('Payments not configured',503);
  const raw=await body(req);let event;try{event=stripe.webhooks.constructEvent(raw,req.headers['stripe-signature'],process.env.STRIPE_WEBHOOK_SECRET);}catch{fail('Invalid signature');}
  if(['checkout.session.completed','checkout.session.async_payment_succeeded'].includes(event.type))fulfill(event.data.object);
  return send(200,{received:true});
 }
 if(req.method==='POST' && !allowedOrigins.has(req.headers.origin))fail('Invalid request origin. Open the admin page on nashvilleraves.com or the configured APP_URL.',403);
 if(req.method==='GET'&&path==='/api/event')return send(200,{...settings(),ready:ready()});
 if(req.method==='POST'&&path==='/api/login'){
  limit('login',30);
  if(password.length<16)fail('Set an ADMIN_PASSWORD of at least 16 characters on the server.',503);
  const data=JSON.parse((await body(req)).toString());
  if(typeof data.password!=='string'||!timingSafeEqual(hash(data.password),hash(password)))fail('Incorrect password',401);
  const token=randomBytes(32).toString('hex');db.prepare('INSERT INTO sessions VALUES (?,?)').run(hash(token).toString('hex'),Date.now()+28800000);
  res.setHeader('Set-Cookie',`session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800${req.headers.origin.startsWith('https:')?'; Secure':''}`);return send(200,{ok:true});
 }
 if(path.startsWith('/api/admin')){
  if(!authenticated(req))fail('Please sign in',401);
  if(req.method==='GET'&&path==='/api/admin')return send(200,{event:settings(),ready:ready(),orders:db.prepare('SELECT * FROM orders ORDER BY created DESC LIMIT 500').all()});
  if(req.method==='POST'&&path==='/api/admin/logout'){db.prepare('DELETE FROM sessions WHERE token=?').run(authenticated(req).token);res.setHeader('Set-Cookie','session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');return send(200,{ok:true});}
  const data=req.method==='POST'?JSON.parse((await body(req)).toString()):{};
  if(req.method==='POST'&&path==='/api/admin/settings'){
   for(const key of ['name','date','venue','age'])if(typeof data[key]!=='string'||!data[key].trim()||data[key].length>180)fail(`Please enter a valid ${key}.`);
   if(!Number.isInteger(data.price)||data.price<100||data.price>100000)fail('Price must be $1–$1,000.');
   if(typeof data.sales!=='boolean')fail('Invalid sales setting');
   if(data.sales&&(!ready()||[data.date,data.venue,data.age].some(v=>/to be announced/i.test(v))))fail('Configure payments and replace event placeholders before opening sales.');
   const clean=Object.fromEntries(['name','date','venue','age','price','sales'].map(k=>[k,typeof data[k]==='string'?data[k].trim():data[k]]));
   db.prepare('UPDATE settings SET value=? WHERE id=1').run(JSON.stringify(clean));return send(200,{ok:true});
  }
  if(req.method==='POST'&&path==='/api/admin/checkin'){
   const order=db.prepare('SELECT * FROM orders WHERE code=?').get(String(data.code).trim().toUpperCase());
   if(!order)fail('Ticket code not found',404);if(order.used)fail('This order has already checked in.',409);
   db.prepare('UPDATE orders SET used=1 WHERE id=?').run(order.id);return send(200,{message:`Checked in ${order.quantity} guest(s).`});
  }
 }
 if(req.method==='POST'&&path==='/api/checkout'){
  limit('checkout',100);const event=settings();if(!ready()||!event.sales)fail('Ticket sales are not open yet.',503);
  const data=JSON.parse((await body(req)).toString());if(!Number.isInteger(data.quantity)||data.quantity<1||data.quantity>8||data.rules!==true)fail('Choose 1–8 tickets and accept the venue rules.');
  if(data.price!==event.price)fail('The ticket price changed. Refresh the page before checkout.',409);
  const checkoutOrigin=req.headers.origin;
  const session=await stripe.checkout.sessions.create({mode:'payment',payment_method_types:['card'],line_items:[{price_data:{currency:'usd',unit_amount:event.price,product_data:{name:`${event.name} — General admission`,description:`${event.date} | ${event.venue}. No alcohol allowed. Clear bags only.`}},quantity:data.quantity}],metadata:{app:'afterglow',quantity:String(data.quantity)},success_url:`${checkoutOrigin}/success?session_id={CHECKOUT_SESSION_ID}`,cancel_url:`${checkoutOrigin}/?cancelled=1#tickets`,expires_at:Math.floor(Date.now()/1000)+1800});
  return send(200,{url:session.url});
 }
 if(req.method==='GET'&&path==='/api/ticket'){
  if(!stripe)fail('Payments not configured',503);limit('ticket',200);
  const id=url.searchParams.get('session_id');if(!/^cs_(test_|live_)?[a-zA-Z0-9]+$/.test(id||''))fail('Invalid checkout reference');
  const order=fulfill(await stripe.checkout.sessions.retrieve(id));if(!order)fail('Payment is not confirmed yet. Please refresh shortly.',409);
  return send(200,order);
 }
 if(req.method==='GET'&&files[path]){const file=files[path];res.writeHead(200,{'Content-Type':file.endsWith('.css')?'text/css':file.endsWith('.js')?'text/javascript':'text/html; charset=utf-8'});return res.end(readFileSync(new URL(`./public/${file}`,import.meta.url)));}
 send(404,{error:'Not found'});
 }catch(error){const status=error.status|| (error instanceof SyntaxError?400:500);if(status===500)console.error('Request failed:',error.type||error.name);send(status,{error:status===500?'Something went wrong. Please try again.':error.message});}
});
if(process.env.NODE_ENV!=='test')server.listen(Number(process.env.PORT||3000),'0.0.0.0',()=>console.log(`Rave website running on ${origin}`));
