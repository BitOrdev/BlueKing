import handler from 'vinext/server/fetch-handler';
import {runWithEnvironment} from '../src/server/runtime/runtime.mjs';
export default {fetch(request,env,ctx){return runWithEnvironment(env,()=>handler.fetch(request,env,ctx));}};
