// Generate fixed argv from the same presets as the UI. No shell or client-supplied flags.
import {targets,allowed,switches,resolveBuild} from '../src/targets.js';
const quote=JSON.stringify;
console.log('static char *const flags[] = {'+switches.map(f=>quote(f)).join(',')+'};');
console.log('static const struct preset { const char *id; char *out; unsigned mask, native; char *args[3]; } presets[] = {');
for(const t of targets.values()) {
  const {mask}=resolveBuild({target:t.id,flags:allowed(t)});
  if(t.args.length>2 || t.id.length>=488 || switches.length>32) throw Error('Guest protocol limit');
  console.log(`{${quote(t.id)},${quote('/tmp/'+t.name)},${mask},${+(t.os==='native')},{${t.args.map(f=>quote(f)).join(',')},NULL}},`);
}
console.log('};');
