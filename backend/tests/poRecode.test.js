jest.mock('../services/auditService',()=>({logAudit:jest.fn().mockResolvedValue({id:'audit'})}));
jest.mock('../services/setCodeService',()=>({unknownSetCodes:jest.fn().mockResolvedValue([])}));
const {validateRecode,recodeApprovedPO}=require('../services/poRecodeService');
const {logAudit}=require('../services/auditService');
const id='11111111-1111-1111-1111-111111111111',a='22222222-2222-2222-2222-222222222222',b='33333333-3333-3333-3333-333333333333',e='44444444-4444-4444-4444-444444444444';
const input=validateRecode(id,{production_id:b,expected_production_id:a,set_code:'B1',reason:'Wrong job'});
const po={id,production_id:a,status:'approved',po_number:'PO-1',net_amount:'100.00',vat:'20.00',gross_amount:'120.00',set_code:'A1'};
const job=(id)=>({id,name:id,status:'active_build',contract_type:'on_a_price'});
function fixture({order=po,jobs=[job(a),job(b)],entries=[{id:e,production_id:a,entry_type:'supplier',matches:true}],restricted=false}={}){
 return {query:jest.fn(async(sql,params)=>{
 if(sql.includes('SELECT * FROM purchase_orders'))return {rows:[order]};
 if(sql.includes('FROM productions'))return {rows:jobs};
 if(sql.includes('FROM cost_report_entries e'))return {rows:entries};
 if(sql.startsWith('LOCK TABLE'))return {rows:[]};
 if(sql.includes('SELECT EXISTS'))return {rows:[{restricted}]};
 if(sql.startsWith('UPDATE purchase_orders'))return {rows:[{...po,production_id:params[0],set_code:params[1]}]};
 if(sql.startsWith('UPDATE cost_report_entries'))return {rows:[{id:e}]};
 throw Error(sql);})};
}
beforeEach(()=>{logAudit.mockReset();logAudit.mockResolvedValue({id:'audit'});});
test('moves exactly one existing entry, no amount or status update, audits original and new allocation',async()=>{const c=fixture();const r=await recodeApprovedPO(c,id,input,{id:'user'});expect(r).toMatchObject({...po,production_id:b,set_code:'B1'});const writes=c.query.mock.calls.filter(([s])=>s.startsWith('UPDATE'));expect(writes).toHaveLength(2);expect(writes.map(x=>x[1])).toEqual([[b,'B1',id],[b,'B1',e]]);expect(logAudit).toHaveBeenCalledWith(expect.objectContaining({client:c,metadata:expect.objectContaining({from_production_id:a,to_production_id:b,net_amount:'100.00'})}));});
test.each([{entries:[]},{entries:[{id:e,production_id:a,entry_type:'supplier',matches:false}]},{restricted:true},{order:{...po,production_id:b}},{jobs:[job(a),{...job(b),status:'complete'}]},{jobs:[job(a),{...job(b),contract_type:'cost_plus'}]}])('rejects unsafe transfer %j',async cfg=>{const c=fixture(cfg);await expect(recodeApprovedPO(c,id,input,{id:'user'})).rejects.toThrow();expect(c.query.mock.calls.some(([s])=>s.startsWith('UPDATE'))).toBe(false);});
test('requires reason and changed destination',()=>{expect(()=>validateRecode(id,{...input,reason:''})).toThrow();expect(()=>validateRecode(id,{...input,production_id:a})).toThrow();});
test('audit failure aborts transaction caller',async()=>{logAudit.mockResolvedValue(null);await expect(recodeApprovedPO(fixture(),id,input,{id:'user'})).rejects.toThrow('Audit record required');});
