import {describe,it,expect} from 'vitest';
import fs from 'node:fs';
import {findWorkspaceTasks,WORKSPACE_TASKS} from '../src/frontend/components/layout/workspaceTaskCatalog';
import {PERMISSIONS,type PermissionCode} from '../src/shared/constants';
const access=(...allowed:PermissionCode[])=>(permission:PermissionCode)=>allowed.includes(permission);
describe('Task-first navigation across IOCL workspaces',()=>{
 it('maps all actions to existing modules and keeps task IDs unique',()=>{
   const modules=new Set(['date-progress','daily-ops','stock-ops','fuel-receipts','independent-fuel-receipts','financials','dsr-reports','reports','pump-infra','outlets','products','documents','whatsapp-alerts','equipment-ops','hr-workforce','utilities-ops','municipal-taxes','nfr-ops','cng-ops','lube-ops','users','scopes','audit']);
   for(const task of WORKSPACE_TASKS)expect(modules.has(task.tab),task.id).toBe(true);
   expect(new Set(WORKSPACE_TASKS.map(x=>x.id)).size).toBe(WORKSPACE_TASKS.length);
 });
 it('registers the tracker in the route, sidebar and scoped page',()=>{
   const app=fs.readFileSync('src/App.tsx','utf8');
   const sidebar=fs.readFileSync('src/frontend/components/layout/Sidebar.tsx','utf8');
   expect(app).toContain("'/business-date-progress': 'date-progress'");
   expect(app).toContain("'date-progress': PERMISSIONS.SHIFTS_READ");
   expect(app).toContain('<BusinessDateProgressPage onNavigate={handleSetActiveTab}/>');
   expect(sidebar).toContain("id: 'date-progress', label: 'Business Date Progress'");
   expect(findWorkspaceTasks('business date progress',access(PERMISSIONS.SHIFTS_READ))[0]).toMatchObject({tab:'date-progress'});
   expect(findWorkspaceTasks('business date progress',access())).toHaveLength(0);
 });
 it('opens WhatsApp workspace only with document access',()=>{
   expect(findWorkspaceTasks('whatsapp',access(PERMISSIONS.DOCUMENTS_READ))[0]).toMatchObject({tab:'whatsapp-alerts'});
   expect(findWorkspaceTasks('whatsapp',access(PERMISSIONS.SHIFTS_READ))).toHaveLength(0);
   const app=fs.readFileSync('src/App.tsx','utf8');
   const sidebar=fs.readFileSync('src/frontend/components/layout/Sidebar.tsx','utf8');
   expect(app).toContain("'/whatsapp-alerts': 'whatsapp-alerts'");
   expect(app).toContain("'whatsapp-alerts': PERMISSIONS.DOCUMENTS_READ");
   expect(app).toContain("activeTab === 'whatsapp-alerts' && hasPermission(PERMISSIONS.DOCUMENTS_READ)");
   expect(sidebar).toContain("id: 'whatsapp-alerts', label: 'WhatsApp Alerts'");
   const docs=fs.readFileSync('src/frontend/pages/DocumentsPage.tsx','utf8');
   expect(docs).not.toContain('<WhatsAppAlertsPanel');
   expect(docs).toContain("navigate('whatsapp-alerts')");
 });
 it('finds deep work areas by plain-language queries',()=>{
   const all=()=>true;
   expect(findWorkspaceTasks('tank calibration',all)[0]).toMatchObject({id:'calibration',section:'globalCalibration'});
   expect(findWorkspaceTasks('bank deposit',all)[0]).toMatchObject({id:'deposit',section:'deposits'});
   expect(findWorkspaceTasks('tanker fuel',all)[0]).toMatchObject({id:'receipt',tab:'independent-fuel-receipts'});
   expect(findWorkspaceTasks('licence expiry',all)[0]).toMatchObject({id:'documents',tab:'documents'});
 });
 it('does not reveal restricted tasks',()=>{
   const shiftOnly=access(PERMISSIONS.SHIFTS_READ);
   expect(findWorkspaceTasks('bank deposit',shiftOnly)).toHaveLength(0);
   expect(findWorkspaceTasks('calibration',shiftOnly)).toHaveLength(0);
   expect(findWorkspaceTasks('shift',shiftOnly).some(t=>t.id==='daily')).toBe(true);
 });
});
