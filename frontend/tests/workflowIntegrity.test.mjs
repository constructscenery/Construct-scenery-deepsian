import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequestFence,pendingTimesheet,pendingPurchaseOrder,rowsMatchProduction,rowsMatchWeek} from '../src/lib/workflowIntegrity.ts';
test('late responses, old callbacks and revisiting a scope cannot replace the current data',()=>{
  const fence=createRequestFence();
  for(let i=0;i<1000;i++){
    fence.enter('A'); const a=fence.begin('A');
    fence.enter('B'); const b=fence.begin('B');
    assert.equal(a(),false);assert.equal(fence.begin('A'),null);
    assert.equal(b(),true);
    const b2=fence.begin('B');assert.equal(b(),false);assert.equal(b2(),true);
    fence.enter('A');assert.equal(a(),false);assert.equal(b2(),false);
    const a2=fence.begin('A');fence.leave();assert.equal(a2(),false);
  }
});
test('pending filters use exact existing dashboard status predicates',()=>{
  const ts=['draft','submitted','distributed','amendment_requested','finalised',''];
  const po=['draft','submitted','invoice_received','approved','voided','issued','pending_approval',''];
  assert.deepEqual(ts.filter(pendingTimesheet),['distributed','amendment_requested']);
  assert.deepEqual(po.filter(pendingPurchaseOrder),['submitted','invoice_received']);
});
test('scope checks reject different production and week, including mixed records',()=>{
 const A={production_id:'A',week_ending_date:'2026-12-13'}, B={production_id:'B',week_ending_date:'2026-12-13'};
 assert.equal(rowsMatchProduction([A,B],'A'),false);
 assert.equal(rowsMatchProduction([A,B],''),true);
 assert.equal(rowsMatchWeek([A],'A','2026-12-13'),true);
 assert.equal(rowsMatchWeek([{...A,week_ending_date:'2026-12-13T00:00:00.000Z'}],'A','2026-12-13'),true);
 assert.equal(rowsMatchWeek([A,B],'A','2026-12-13'),false);
 assert.equal(rowsMatchWeek([A],'A','2026-12-06'),false);
 assert.equal(rowsMatchWeek([],'A','2026-12-13'),true);
});
