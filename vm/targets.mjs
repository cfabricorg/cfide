// Generate fixed argv from the same presets as the UI. No shell or client-supplied flags.
import {targets,allowed,switches,resolveBuild} from '../src/targets.js';
import {r2Args} from '../src/r2.js';
const quote=JSON.stringify;
console.log('static char *const flags[] = {'+switches.map(f=>quote(f)).join(',')+'};');
console.log('static const struct preset { const char *id; char *out; unsigned mask, native; char *args[3], *r2[20]; } presets[] = {');
for(const t of targets.values()) {
  const {mask}=resolveBuild({target:t.id,flags:allowed(t)});
  const analysis=t.text||t.direct?[]:r2Args(t);
  if(analysis.length>17 || t.args.length>2 || t.id.length>=488 || switches.length>32) throw Error('Guest protocol limit');
  console.log(`{${quote(t.id)},${t.direct?'NULL':quote('/tmp/'+t.name)},${mask},${+(t.os==='native'&&t.runnable)},{${[...t.args.map(quote),'NULL'].join(',')}},{${[...analysis.map(quote),'NULL'].join(',')}}},`);
}
console.log('};');
