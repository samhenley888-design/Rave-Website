import {test} from 'node:test';
import assert from 'node:assert/strict';
import {availability} from '../public/availability.js';
test('public and admin distinguish open, closed, unconfigured, held, and sold-out tickets',()=>{
 const event={sales:true,ready:true,capacity:20,remaining:10,soldOut:false};
 assert.equal(availability(event).canBuy,true);
 assert.equal(availability({...event,sales:false}).label,'Ticket sales closed');
 assert.equal(availability({...event,ready:false}).label,'Checkout unavailable');
 assert.equal(availability({...event,capacity:0}).label,'Tickets not released');
 assert.equal(availability({...event,remaining:0}).label,'All tickets currently held');
 assert.equal(availability({...event,remaining:0,soldOut:true}).label,'Sold out');
 assert.equal(availability({...event,inventoryStartsAt:2000},1000).label,'Sales temporarily paused');
});
