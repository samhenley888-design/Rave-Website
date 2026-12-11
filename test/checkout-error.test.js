import {test} from 'node:test';
import assert from 'node:assert/strict';
import {describeCheckoutError} from '../checkout-error.js';
test('checkout diagnostics redact credentials and explain authentication failures',()=>{
 const auth=describeCheckoutError({type:'StripeAuthenticationError',message:'Invalid API Key: sk_live_secret123'});
 assert.match(auth.action,/authentication/);assert.match(auth.message,/Invalid API Key/);assert.ok(!JSON.stringify(auth).includes('secret123'));
 const invalid=describeCheckoutError({type:'StripeInvalidRequestError',message:'Invalid value pk_live_secret123 whsec_example',param:'line_items[0][price_data]',requestId:'req_example'});
 assert.ok(!invalid.message.includes('secret123'));assert.ok(!invalid.message.includes('whsec_example'));assert.equal(invalid.requestId,'req_example');
});
test('preserves Stripe-specific reasons, HTTP status and raw error identifiers',()=>{
 const error=describeCheckoutError({type:'StripeAuthenticationError',statusCode:401,message:'Authentication failed',raw:{message:'Expired API Key provided: sk_live_secret123',code:'api_key_expired',requestId:'req_expired'}});
 assert.match(error.message,/Expired API Key/);assert.equal(error.code,'api_key_expired');assert.equal(error.httpStatus,401);assert.equal(error.requestId,'req_expired');assert.ok(!JSON.stringify(error).includes('secret123'));
});
