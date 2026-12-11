import {test} from 'node:test';
import assert from 'node:assert/strict';
import {describeCheckoutError} from '../checkout-error.js';
test('checkout diagnostics redact credentials and explain authentication failures',()=>{
 const auth=describeCheckoutError({type:'StripeAuthenticationError',message:'Invalid API Key: sk_live_secret123'});
 assert.match(auth.action,/STRIPE_SECRET_KEY/);assert.ok(!JSON.stringify(auth).includes('secret123'));
 const invalid=describeCheckoutError({type:'StripeInvalidRequestError',message:'Invalid value pk_live_secret123 whsec_example',param:'line_items[0][price_data]',requestId:'req_example'});
 assert.ok(!invalid.message.includes('secret123'));assert.ok(!invalid.message.includes('whsec_example'));assert.equal(invalid.requestId,'req_example');
});
