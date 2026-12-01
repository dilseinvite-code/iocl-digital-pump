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
import {advancedExcel,advancedPdf,buildAdvancedModel} from '../android/web/advancedExports';
import {PDFDocument} from 'pdf-lib';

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
    for(const [method,path] of [['GET','/users'],['GET','/payroll/queue'],['GET','/outlets'],['POST','/outlets/ro-1001/shifts/open'],['PATCH','/outlets/ro-1001'],['DELETE','/users/user-admin'],['POST','/mobile/outlets/ro-1001/dsr'],['GET','/mobile/outlets/ro-1001/dsr/extra'],['POST','/mobile/outlets/ro-1001/payroll'],['POST','/shifts/unknown/stock-reconciliation/compute'],['PATCH','/mobile/outlets/ro-1001/financial-reconciliation'],['GET','/mobile/outlets/ro-1001/payroll/payment'],['POST','/payroll/outlets/ro-1001/employee']]){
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
    expect(list.body.data.groups.map((g:any)=>g.key)).toEqual(['DIVISION:div-kol']);
    expect(list.body.data.groups[0].outletIds.sort()).toEqual(['ro-1001','ro-1002']);
    expect(scopedList.body.data.groups).toEqual([]);
    for(const [path,date] of [['dsr','businessDate=2025-10-01'],['monthly-operations','month=2025-10'],['payroll','month=2025-10'],['coco-documentation','reportDate=2025-10-01'],['stock-reconciliation','businessDate=2025-10-01'],['financial-reconciliation','businessDate=2025-10-01'],['regional-summary','month=2025-10']]){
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

  it('exports purpose-limited saved payroll and approval/payment records without changing them',async()=>{
    const mobile=await login('admin@iocl.in'), web=await login('admin@iocl.in',false);
    const catalog=(await request('/mobile/outlets','GET',mobile)).body.data;
    const outlet=catalog.outlets.find((o:any)=>o.id==='ro-1001');
    const now='2025-10-02T05:00:00.000Z';
    await database.prepare("INSERT INTO hr_staff(id,outlet_id,employee_code,full_name,designation_id,aadhaar_last4,emergency_contact_name,emergency_contact_phone,joining_date,employment_status,created_by,created_at,updated_at) VALUES ('mobile-employee','ro-1001','MOBILE','Synthetic Employee','gdesig-cashier','1234','Synthetic','1234567890','2025-01-01','ACTIVE','user-admin',?,?)").bind(now,now).run();
    await database.prepare("INSERT INTO payroll_records(id,outlet_id,month,kind,subject_id,subject_name,staff_id,skill_category,wage_paise,misc_paise,incentive_paise,deduction_paise,statutory_paise,fixed_paise,net_paise,basis_json,remarks,stage,version,created_by,last_actor_id,last_actor_role,stage_since,created_at,updated_at,last_action,last_note) VALUES ('mobile-wage','ro-1001','2025-10','EMPLOYEE','mobile-employee','Synthetic Employee','mobile-employee','SKILLED',100000,10000,5000,1000,2000,0,114000,'{}','Synthetic only','DIVISIONAL_HEAD',1,'user-admin','user-admin','ADMIN',?,?,?,'SUBMIT','Synthetic only')").bind(now,now,now).run();
    const before=(await database.prepare("SELECT * FROM payroll_records WHERE id='mobile-wage'").first());
    const r=await request('/mobile/outlets/ro-1001/payroll?month=2025-10','GET',mobile);
    expect(r.status).toBe(200);expect(r.body.data.records).toHaveLength(1);
    const saved=r.body.data.records[0];expect(saved.netPaise).toBe(114000);expect(saved.pendingWith).toBe('Divisional Head');expect(saved.paymentStatus).toBe('UNPAID');expect(saved.outstandingPaise).toBe(114000);
    expect(saved).not.toHaveProperty('basis');expect(saved).not.toHaveProperty('staff_id');expect(saved).not.toHaveProperty('subject_id');
    for(const kind of ['PAYROLL','PAYMENT']){
      const snapshot={kind,outlet,report:r.body.data,period:'2025-10',retrievedAt:now,generatedBy:'Fixture'};
      const wb=XLSX.read(advancedExcel(snapshot),{type:'array'});
      expect(wb.SheetNames.some(n=>n.includes('Employee'))).toBe(true);
      expect((await PDFDocument.load(await advancedPdf(snapshot))).getPageCount()).toBeGreaterThan(0);
      const model=buildAdvancedModel(snapshot) as {tables:{rows:(string|number|null)[][]}[]};expect(model.tables.some(t=>t.rows.some(row=>row.includes('Divisional Head')))).toBe(true);
    }
    expect(await database.prepare("SELECT * FROM payroll_records WHERE id='mobile-wage'").first()).toEqual(before);
    // Report export permission alone is not a wage grant.
    const created=await request('/users','POST',web,{empCode:'MOBILE-NOPAY',name:'Mobile Limited Manager',email:'mobile-limited@example.invalid',phone:'1234567890',password:'Password@123',roleCodes:['DIVISIONAL_MANAGER'],initialScope:{scopeLevel:'DIVISION',divisionId:'div-kol'}});
    expect(created.status).toBe(201);
    await database.prepare("DELETE FROM role_permissions WHERE role_id=(SELECT id FROM roles WHERE code='DIVISIONAL_MANAGER') AND permission_id=(SELECT id FROM permissions WHERE code='payroll.read')").run();
    const limited=await login('mobile-limited@example.invalid');
    const data=(await request('/mobile/outlets','GET',limited)).body.data;
    expect(data.capabilities.dsr).toBe(true);
    expect(data.capabilities.payroll).toBe(false);
    expect((await request('/mobile/outlets/ro-1001/payroll?month=2025-10','GET',limited)).status).toBe(403);
  });
  it('retrieves stock and finance evidence without creating reconciliation or treating pending as zero',async()=>{
    const web=await login('admin@iocl.in',false),mobile=await login('admin@iocl.in');
    const date='2026-11-20';
    const opened=await request('/outlets/ro-1001/shifts/open','POST',web,{shiftTemplateId:'st-ro1-1',businessDate:date});
    expect(opened.status).toBe(201);const shiftId=opened.body.data.id;
    const catalog=(await request('/mobile/outlets','GET',mobile)).body.data;
    const outlet=catalog.outlets.find((o:any)=>o.id==='ro-1001');
    const base='/mobile/outlets/ro-1001/',at=new Date().toISOString();
    const stocks=await request(base+'stock-reconciliation?businessDate='+date,'GET',mobile);
    expect(stocks.status).toBe(200);expect(stocks.body.data.shifts).toHaveLength(1);
    expect(stocks.body.data.shifts[0].shiftId).toBe(shiftId);
    expect(stocks.body.data.shifts[0].expectedCount).toBeGreaterThan(0);
    expect(stocks.body.data.shifts[0].savedCount).toBe(0);
    expect(stocks.body.data.shifts[0].tanks.every((t:any)=>t.opening===null&&t.variance===null)).toBe(true);
    const finance=await request(base+'financial-reconciliation?businessDate='+date,'GET',mobile);
    expect(finance.status).toBe(200);expect(finance.body.data.status).toBe('PENDING');
    expect(finance.body.data.shifts[0].salesPaise).toBeNull();expect(finance.body.data.shifts[0].collectionPaise).toBeNull();
    for(const [kind,report] of [['STOCK',stocks.body.data],['FINANCE',finance.body.data]]){
      const snapshot={kind,outlet,report,period:date,retrievedAt:at,generatedBy:'Fixture'};
      const wb=XLSX.read(advancedExcel(snapshot),{type:'array'});expect(wb.SheetNames.length).toBeGreaterThan(1);
      expect((await PDFDocument.load(await advancedPdf(snapshot))).getPageCount()).toBeGreaterThan(0);
    }
    expect((await database.prepare('SELECT COUNT(*) AS n FROM shift_stock_reconciliations WHERE operational_shift_id=?').bind(shiftId).first<any>())?.n).toBe(0);
    expect((await database.prepare('SELECT COUNT(*) AS n FROM shift_financial_reconciliations WHERE operational_shift_id=?').bind(shiftId).first<any>())?.n).toBe(0);
  });
  it('exports canonical COCO sections and regional report without inventing quantities',async()=>{
    const mobile=await login('admin@iocl.in'),catalog=(await request('/mobile/outlets','GET',mobile)).body.data;
    const outlet=catalog.outlets.find((o:any)=>o.id==='ro-1001'),date='2026-11-17',at=new Date().toISOString();
    const doc=await request('/mobile/outlets/ro-1001/coco-documentation?reportDate='+date,'GET',mobile);
    expect(doc.status).toBe(200);expect(doc.body.data.sections).toHaveLength(5);
    const d={kind:'COCO',outlet,report:doc.body.data,period:date,retrievedAt:at,generatedBy:'Fixture'};
    expect((await PDFDocument.load(await advancedPdf(d))).getPageCount()).toBeGreaterThan(0);
    expect(XLSX.read(advancedExcel(d),{type:'array'}).SheetNames.length).toBeGreaterThan(2);
    const group=catalog.groups.find((g:any)=>g.key==='DIVISION:div-kol');
    expect(group.outletIds.sort()).toEqual(['ro-1001','ro-1002']);
    const entries=[];
    for(const id of group.outletIds){
      const r=await request('/mobile/outlets/'+id+'/regional-summary?month=2025-10','GET',mobile);expect(r.status).toBe(200);
      entries.push({outlet:catalog.outlets.find((o:any)=>o.id===id),report:r.body.data});
    }
    const reg={kind:'REGION',group,report:{entries},period:'2025-10',retrievedAt:at,generatedBy:'Fixture'};
    expect((await PDFDocument.load(await advancedPdf(reg))).getPageCount()).toBeGreaterThan(0);
    expect(XLSX.read(advancedExcel(reg),{type:'array'}).SheetNames.length).toBe(4);
    // Synthetic mixed units and missing data: kg is excluded and blank quantity isn't zero.
    const sample=(id:string,unit:string,recordedNetMilliunits:number|null)=>({productId:id,productCode:id,unit,recordedNetMilliunits,recordedDays:recordedNetMilliunits===null?0:1,totalDays:2,completeDays:1,partialDays:0,noEntryDays:1});
    const fixture={...reg,report:{entries:[{outlet,report:{latestDataDate:date,closedShifts:1,dgLogs:0,products:[sample('MS','LITRE',125000),sample('CNG','KG',125000),sample('HSD','LITRE',null)]}}]}};
    const totals=(buildAdvancedModel(fixture) as {tables:{rows:(string|number|null)[][]}[]}).tables[1].rows;
    expect(totals.find(row=>row[0]==='MS')?.[2]).toBe(125);expect(totals.find(row=>row[0]==='HSD')?.[2]).toBeNull();expect(totals.some(row=>row[0]==='CNG')).toBe(false);
  });
});
