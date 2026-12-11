import { randomBytes } from 'node:crypto';

export function createAdmissions(db){
 db.exec(`CREATE TABLE IF NOT EXISTS admissions (token TEXT PRIMARY KEY, order_id TEXT NOT NULL, ordinal INTEGER NOT NULL, checked_at TEXT, UNIQUE(order_id,ordinal));
 CREATE TABLE IF NOT EXISTS door_sessions (token TEXT PRIMARY KEY, expires INTEGER NOT NULL);`);
 function issue(order){
  for(let ordinal=1;ordinal<=order.quantity;ordinal++)db.prepare('INSERT OR IGNORE INTO admissions (token,order_id,ordinal) VALUES (?,?,?)').run(randomBytes(24).toString('hex'),order.id,ordinal);
  return db.prepare('SELECT token,ordinal,checked_at FROM admissions WHERE order_id=? ORDER BY ordinal').all(order.id);
 }
 function check(token,mode){
  if(!/^[a-f0-9]{48}$/.test(token||''))return {status:'invalid'};
  db.exec('BEGIN IMMEDIATE');
  try{
   const row=db.prepare('SELECT admissions.*,orders.buyer_name,orders.livemode FROM admissions JOIN orders ON orders.id=admissions.order_id WHERE token=?').get(token);
   let result;
   if(!row)result={status:'invalid'};
   else if(row.livemode!==mode)result={status:'wrong-mode'};
   else if(row.checked_at)result={status:'used',name:row.buyer_name,ordinal:row.ordinal,checkedAt:row.checked_at};
   else{
    const at=new Date().toISOString();
    db.prepare('UPDATE admissions SET checked_at=? WHERE token=? AND checked_at IS NULL').run(at,token);
    result={status:'admitted',name:row.buyer_name,ordinal:row.ordinal,checkedAt:at};
   }
   db.exec('COMMIT');return result;
  }catch(error){db.exec('ROLLBACK');throw error;}
 }
 return {issue,check};
}
