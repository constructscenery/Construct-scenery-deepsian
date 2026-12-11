const request=require('supertest');
const {makeApp,authHeader,dbMock}=require('./setup');
const {SQL,RULES}=require('../services/financialHealth');
const app=makeApp(['/api/dashboard',require('../routes/dashboard')]);
beforeEach(()=>dbMock.reset());
test.each(['md','accountant'])('permitted %s gets exact aggregate data, one SELECT and no-store',async role=>{
 const row={rule:'missing_po_booking',production_id:'test',production_name:'Synthetic',scope:'open',count:2,net:'176.53'};
 dbMock.respond([row]);
 const res=await request(app).get('/api/dashboard/financial-health').set(authHeader(role));
 expect(res.status).toBe(200);expect(res.body.findings).toEqual([row]);expect(res.body.rules).toEqual(RULES);expect(res.headers['cache-control']).toContain('no-store');expect(dbMock.queries).toHaveLength(1);expect(dbMock.queries[0].sql).toBe(SQL);
});
test.each(['guest','coordinator','hod'])('denies %s without database query',async role=>{
 const res=await request(app).get('/api/dashboard/financial-health').set(authHeader(role));
 expect(res.status).toBe(403);expect(dbMock.queries).toHaveLength(0);
});
test('no exceptions is distinct from unavailable',async()=>{
 dbMock.respond([]);const res=await request(app).get('/api/dashboard/financial-health').set(authHeader('md'));expect(res.status).toBe(200);expect(res.body.findings).toEqual([]);
 dbMock.query.mockRejectedValueOnce(new Error('synthetic outage'));const fail=await request(app).get('/api/dashboard/financial-health').set(authHeader('md'));expect(fail.status).toBe(503);expect(fail.body).not.toHaveProperty('findings');
});
