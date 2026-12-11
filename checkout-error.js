export function describeCheckoutError(error){
 const type=error.type||error.name;
 let action='Check the failed Checkout Session request in Stripe Workbench → Logs.';
 let message=String(error.raw?.message||error.message||'Checkout could not be created.');
 if(type==='StripeAuthenticationError'){
  action='Stripe returned an authentication failure. Use the Stripe response below to identify why; this error occurs before card payment or webhook processing.';
 }else if(type==='StripePermissionError'){
  action='Check that the Stripe API key can create Checkout Sessions and access the required payment resources.';
 }else if(type==='StripeConnectionError'){
  message='The server could not confirm a response from Stripe.';
  action='Check Stripe connectivity. Ticket holds stay reserved until the payment state can be confirmed.';
 }
 for(const secret of [process.env.STRIPE_SECRET_KEY,process.env.STRIPE_WEBHOOK_SECRET])if(secret){message=message.replaceAll(secret,'[redacted]');if(secret.trim())message=message.replaceAll(secret.trim(),'[redacted]');}
 message=message.replace(/\b(?:sk|rk|pk)_(?:test|live)_[^\s"'<>]+|\bwhsec_[^\s"'<>]+/gi,'[redacted]').slice(0,1200);
 const safeToken=value=>typeof value==='string'&&/^[\w.\[\]-]{1,200}$/.test(value)?value:null;
 return {at:new Date().toISOString(),type:safeToken(type),code:safeToken(error.code||error.raw?.code),httpStatus:Number.isInteger(error.statusCode)?error.statusCode:null,parameter:safeToken(error.param||error.raw?.param),requestId:safeToken(error.requestId||error.raw?.requestId),message,action};
}
