import test from 'node:test';
import assert from 'node:assert/strict';
import { confirmationLink } from '../confirmation-link.js';

test('email confirmation links use the public site despite stale local configuration',()=>{
 for(const configured of ['', 'invalid', 'http://localhost:3000', 'https://localhost:3000', 'https://127.0.0.1', 'https://[::1]']){
  assert.equal(confirmationLink('cs_paid',configured),'https://nashvilleraves.com/success?session_id=cs_paid');
 }
 assert.equal(confirmationLink('cs_paid','https://www.nashvilleraves.com/old/path'),'https://www.nashvilleraves.com/success?session_id=cs_paid');
});
