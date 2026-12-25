import {existsSync,readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {strToU8,zipSync} from 'fflate';

const files={};
for(const name of readdirSync('dist',{recursive:true})){
  const path=name.replaceAll('\\','/');
  if(!/^(assets\/|toolchain\/|index\.html$|licenses\.md$|SOURCES\.txt$)/.test(path))continue;
  const bytes=readFileSync('dist/'+path);
  files[path]=path.endsWith('.gz')?[bytes,{level:0}]:bytes;
}
files['manifest.toml']=strToU8('name = "CF IDE"\nsource_code_url = "https://github.com/cfabricorg/cfide"\n');
files.LICENSE=readFileSync('LICENSE');
files['WABT-LICENSE.txt']=readFileSync('node_modules/wabt/LICENSE');
if(files['toolchain/root.img.gz']){
  for(const name of ['GPL-2','LGPL-2.1']){
    const path='/usr/share/common-licenses/'+name;
    files[name]=readFileSync(existsSync(path)?path:'dist/'+name);
  }
}
// No network imports, loopback compiler or recursive download in the offline copy.
files['index.html']=strToU8(files['index.html'].toString().replace('<html ','<html data-webxdc '));
writeFileSync('dist/cfide.xdc',zipSync(files));
