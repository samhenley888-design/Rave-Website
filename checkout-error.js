export function describeCheckoutError(error){
 const type=error.type||error.name;
 let action='Check the failed Checkout Session request in Stripe Workbench → Logs.';
 let message=String(error.message||'Checkout could not be created.');
 if(type==='StripeAuthenticationError'){
  message='Stripe rejected the API key.';
  action='In Railway, set STRIPE_SECRET_KEY to the current secret API key for this account (sk_live_ for live payments), not a publishable key or webhook secret. Deploy the variable change.';
 }else if(type==='StripePermissionError'){
  message='Stripe denied permission to create checkout.';
  action='Check that the Stripe API key can create Checkout Sessions and access the required payment resources.';
 }else if(type==='StripeConnectionError'){
  message='The server could not confirm a response from Stripe.';
  action='Check Stripe connectivity. Ticket holds stay reserved until the payment state can be confirmed.';
 }
 for(const secret of [process.env.STRIPE_SECRET_KEY,process.env.STRIPE_WEBHOOK_SECRET])if(secret)message=message.replaceAll(secret,'[redacted]');
 message=message.replace(/\b(?:sk|rk|pk)_(?:test|live)_[^\s"'<>]+|\bwhsec_[^\s"'<>]+/gi,'[redacted]').slice(0,1200);
 const safeToken=value=>typeof value==='string'&&/^[\w.\[\]-]{1,200}$/.test(value)?value:null;
 return {at:new Date().toISOString(),type:safeToken(type),code:safeToken(error.code),parameter:safeToken(error.param),requestId:safeToken(error.requestId),message,action};
}
