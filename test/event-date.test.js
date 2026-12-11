import {test} from 'node:test';
import assert from 'node:assert/strict';
import {formatEventDate} from '../public/event-date.js';
test('calendar selections format consistently without shifting the chosen Nashville day',()=>{
 assert.equal(formatEventDate('2027-02-14','00:05'),'Sunday, February 14, 2027 at 12:05 AM Central Time');
 assert.equal(formatEventDate('2027-07-04','12:00'),'Sunday, July 4, 2027 at 12:00 PM Central Time');
 assert.throws(()=>formatEventDate('2027-02-30','20:00'),/valid/);
 assert.throws(()=>formatEventDate('2027-02-14','24:00'),/valid/);
 assert.throws(()=>formatEventDate('',''),/Choose/);
});
