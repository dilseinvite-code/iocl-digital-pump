import {afterEach,beforeEach,describe,expect,it} from 'vitest';
import fs from 'node:fs';
import app from '../src/worker/app';
import {createLocalD1Database} from '../src/db/localD1';
import {getDb} from '../src/db';
import {seedDatabase} from '../src/db/seed';
import {isMobileReportRequestAllowed,MOBILE_REPORT_TOKEN_PREFIX} from '../src/worker/middleware/auth';
import {isValidMobileDate} from '../src/worker/routes/mobileReports';
import {dsrExcel,operationsExcel} from '../android/web/exports';
import {generateDsrPdf} from '../src/frontend/utils/dsrReportPdf';
import {MonthlyOperationsPdfService} from '../src/worker/services/monthlyOperationsPdfService';
import * as XLSX from 'xlsx';

describe('Read-only Android reports',()=>{
  let database:ReturnType<typeof createLocalD1Database>,file:string,env:any;
  const request=async(path:string,method='GET',token='',payload?:any)=>{
    const response=await app.fetch(new Request('http://localhost/api/v1'+path,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},...(payload===undefined?{}:{body:JSON.stringify(payload)})}),env);
    return {status:response.status,body:await response.json() as any,cookie:response.headers.get('set-cookie')};
  };
  async function login(email:string,mobile=true){
    const r=await request('/auth/login','POST','',{email,password:'Password@123',...(mobile?{client:'mobile-report-v1'}:{})});
    expect(r.status).toBe(200);
    expect(r.body.data.token.startsWith(MOBILE_REPORT_TOKEN_PREFIX)).toBe(mobile);
    expect(Boolean(r.cookie)).toBe(!mobile);
    return r.body.data.token as string;
  }
  beforeEach(async()=>{
    file='./.sqlite/test_mobile_'+crypto.randomUUID()+'.db'; database=createLocalD1Database(file);
    await seedDatabase(getDb(database as any));env={DB:database,DOCUMENTS_BUCKET:{}};
  });
  afterEach(()=>{database?.close();for(const s of ['','-wal','-shm'])try{fs.unlinkSync(file+s)}catch{}});
  it('does not alter web sign-in and denies every non-report action to an admin mobile session',async()=>{
    const web=await login('admin@iocl.in',false),mobile=await login('admin@iocl.in');
    expect((await request('/outlets','GET',web)).status).toBe(200);
    expect((await request('/mobile/outlets','GET',web)).status).toBe(403);
    const list=await request('/mobile/outlets','GET',mobile);
    expect(list.status).toBe(200);expect(list.body.data.outlets.length).toBeGreaterThan(0);
    expect(list.body.data.outlets.every((o:any)=>!('assignments' in o))).toBe(true);
    for(const [method,path] of [['GET','/users'],['GET','/payroll/queue'],['GET','/outlets'],['POST','/outlets/ro-1001/shifts/open'],['PATCH','/outlets/ro-1001'],['DELETE','/users/user-admin'],['POST','/mobile/outlets/ro-1001/dsr'],['GET','/mobile/outlets/ro-1001/dsr/extra']]){
      const r=await request(path,method,mobile);expect(r.status).toBe(403);expect(r.body.error.code).toBe('MOBILE_READ_ONLY');
    }
    expect((await request('/mobile/outlets','GET',mobile.slice(MOBILE_REPORT_TOKEN_PREFIX.length))).status).toBe(401);
    expect((await request('/auth/logout','POST',mobile)).status).toBe(200);
    expect((await request('/mobile/outlets','GET',mobile)).status).toBe(401);
    expect((await request('/outlets','GET',web)).status).toBe(200);
  });
  it('preserves assigned-outlet boundaries and valid report periods',async()=>{
    const csp=await login('csp.parkstreet@iocl.in');
    const scopedList=await request('/mobile/outlets','GET',csp);
    expect(scopedList.status).toBe(200);
    expect(scopedList.body.data.outlets.map((o:any)=>o.id)).toEqual(['ro-1001']);
    expect(scopedList.body.data.capabilities.dsr).toBe(false);
    expect((await request('/mobile/outlets/ro-1001/dsr?businessDate=2025-10-01','GET',csp)).status).toBe(403);
    const web=await login('admin@iocl.in',false);
    const created=await request('/users','POST',web,{empCode:'MOBILE-TEST-DM',name:'Mobile Test Manager',email:'mobile-manager@example.invalid',phone:'1234567890',password:'Password@123',roleCodes:['DIVISIONAL_MANAGER'],initialScope:{scopeLevel:'DIVISION',divisionId:'div-kol'}});
    expect(created.status).toBe(201);
    const mobile=await login('mobile-manager@example.invalid');
    const list=await request('/mobile/outlets','GET',mobile);
    expect(list.status).toBe(200);
    expect(list.body.data.capabilities.dsr).toBe(true);
    expect(list.body.data.outlets.map((o:any)=>o.id).sort()).toEqual(['ro-1001','ro-1002']);
    expect((await request('/mobile/outlets/ro-1001/dsr?businessDate=2025-10-01','GET',mobile)).status).toBe(200);
    for(const [path,date] of [['dsr','businessDate=2025-10-01'],['monthly-operations','month=2025-10']]){
      expect((await request('/mobile/outlets/ro-1003/'+path+'?'+date,'GET',mobile)).status).toBe(403);
    }
    expect((await request('/mobile/outlets/ro-1001/dsr?businessDate=2025-02-31','GET',mobile)).status).toBe(400);
    expect((await request('/mobile/outlets/ro-1001/monthly-operations?month=9999-01','GET',mobile)).status).toBe(400);
    expect(isValidMobileDate('2024-02-29')).toBe(true);
    expect(isValidMobileDate('2025-02-29')).toBe(false);
    expect(isMobileReportRequestAllowed('GET','/api/v1/mobile/outlets/ro-1001/dsr')).toBe(true);
    expect(isMobileReportRequestAllowed('GET','/api/v1/mobile/outlets/ro-1001/dsr/other')).toBe(false);
  });
  it('retrieves canonical daily and monthly data and generates real PDF and XLSX exports on the same snapshot',async()=>{
    const mobile=await login('admin@iocl.in');
    const outlets=(await request('/mobile/outlets','GET',mobile)).body.data.outlets;
    const outlet=outlets.find((o:any)=>o.id==='ro-1001');
    const daily=await request('/mobile/outlets/ro-1001/dsr?businessDate=2025-10-01','GET',mobile);
    expect(daily.status).toBe(200);expect(daily.body.data.summary.outletId).toBe(outlet.id);
    expect(daily.body.data.summary.businessDate).toBe('2025-10-01');
    const days=[daily.body.data.summary],names=new Map<string,string>(Object.entries(daily.body.data.shiftNames)),at=new Date().toISOString();
    const pdf=await generateDsrPdf({outletName:outlet.name,roCode:outlet.roCode,days,shiftNames:names,generatedAt:at,generatedBy:'Test',periodLabel:'Daily'});
    expect(Buffer.from(pdf).subarray(0,4).toString()).toBe('%PDF');
    const excel=dsrExcel(outlet,days,names,at,'Test');
    const wb=XLSX.read(excel,{type:'array'});expect(wb.SheetNames).toContain('Nozzle readings');
    expect(wb.Sheets['Coverage'].A2.v).toBe('2025-10-01');
    const monthly=await request('/mobile/outlets/ro-1001/monthly-operations?month=2025-10','GET',mobile);
    expect(monthly.status).toBe(200);expect(monthly.body.data.month).toBe('2025-10');
    const monthlyPdf=await MonthlyOperationsPdfService.generatePdf(monthly.body.data);
    expect(Buffer.from(monthlyPdf).subarray(0,4).toString()).toBe('%PDF');
    const monthlyWorkbook=XLSX.read(operationsExcel(outlet,monthly.body.data,at,'Test'),{type:'array'});
    expect(monthlyWorkbook.SheetNames).toContain('DG register');
  });
});
