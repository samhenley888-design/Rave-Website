export function availability(event,now=Date.now()){
 if(event.soldOut)return {canBuy:false,label:'Sold out',message:'This event is sold out. All tickets have been purchased.'};
 if(event.inventoryStartsAt>now)return {canBuy:false,label:'Sales temporarily paused',message:'Ticket sales are temporarily paused while earlier checkouts finish. Please check back shortly.'};
 if(event.detailsTbd&&!event.testMode)return {canBuy:false,label:'Price TBD',message:'The ticket price has not been announced yet. Tickets are not on sale.'};
 if(!event.sales)return {canBuy:false,label:'Ticket sales closed',message:'Ticket sales are currently closed. Event details and prices are shown below.'};
 if(!event.ready&&!event.testMode)return {canBuy:false,label:'Checkout unavailable',message:'Checkout is temporarily unavailable. Please check back shortly.'};
 if(event.capacity<=0)return {canBuy:false,label:'Tickets not released',message:'Tickets have not been released yet.'};
 if(event.remaining<=0)return {canBuy:false,label:'All tickets currently held',message:'The remaining tickets are in checkout. Check back shortly for released tickets.'};
 return {canBuy:true,label:event.testMode?'Get free test ticket ↗':'Get tickets ↗',message:`${event.remaining} ticket(s) available.${event.testMode?' TEST MODE: tickets are free and no payment is taken.':''}`};
}
