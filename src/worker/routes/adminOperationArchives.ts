import {Hono} from 'hono';
import {requireAuth,type AppContext,type EnvBindings} from '../middleware/auth';
import {adminOperationArchives} from '../services/adminOperationArchives';
const routes=new Hono<{Bindings:EnvBindings}>();
routes.use('*',requireAuth as any);
routes.get('/admin/operation-corrections',(c:AppContext)=>adminOperationArchives(c,false));
routes.post('/admin/operation-corrections',(c:AppContext)=>adminOperationArchives(c,true));
export default routes;
