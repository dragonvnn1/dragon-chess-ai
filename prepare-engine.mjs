import { mkdir, copyFile, readdir } from 'node:fs/promises';
await mkdir('public/engine',{recursive:true});
const base='node_modules/stockfish';
for(const f of await readdir(base+'/bin')){
 if(/-lite-single\.(wasm|js)$/.test(f)) await copyFile(base+'/bin/'+f,'public/engine/'+f.replace(/stockfish-\d+-lite-single/,'stockfish'));
}
for(const f of await readdir(base)){
 if(/^(copying|license)/i.test(f)) await copyFile(base+'/'+f,'public/engine/'+f);
}
