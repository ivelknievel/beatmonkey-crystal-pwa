// Self-contained, loopback-only synthetic demo. Never proxy requests.
// 'unsafe-eval' is demo-only: Butterchurn 2.x compiles MilkDrop preset equations with new Function().
import http from 'node:http';
import { readFile, realpath } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
const root = await realpath(resolve('dist-wl-demo'));
const port = Number(process.env.WL_DEMO_PORT || 4186);
const festivals = ['Awakenings', 'Tomorrowland', 'Time Warp', 'Dekmantel'];
const albums = Array.from({length:20}, (_,i) => { const n=String(i+1).padStart(2,'0'); const id=`fx-album-${n}`; return {id, name:`Fixture DJ ${n} @ ${festivals[i%4]} 2026`, artist:`Fixture DJ ${n}`, duration:600, year:2026, coverArt:id, song:[{id:`fx-song-${n}`,albumId:id,title:`Fixture set ${n}`,duration:600}]}; });
// Audible, fully synthetic 124 BPM test groove (kick, off-beat hat, bass, pad), 22.05 kHz 16-bit mono, 600 s.
// Generated in-process: no sample files, no real recordings. Sections change at the fixture tracklist marks (0/180/450 s).
const SR=22050, LEN=SR*600, wav=Buffer.alloc(44+LEN*2); wav.write('RIFF',0); wav.writeUInt32LE(wav.length-8,4); wav.write('WAVEfmt ',8); wav.writeUInt32LE(16,16); wav.writeUInt16LE(1,20); wav.writeUInt16LE(1,22); wav.writeUInt32LE(SR,24); wav.writeUInt32LE(SR*2,28); wav.writeUInt16LE(2,32); wav.writeUInt16LE(16,34); wav.write('data',36); wav.writeUInt32LE(LEN*2,40);
{ const beat=60/124, roots=[55,49,61.74], bassSteps=[0,0,12,0,7,0,12,10]; let seed=1, hp=0, prev=0;
  for(let i=0;i<LEN;i++){ const t=i/SR, sec=t<180?0:t<450?1:2, r=roots[sec], bt=t%beat, b=Math.floor(t/beat), st=t%(beat/2), step=Math.floor(t/(beat/2))%8;
   const kick=Math.sin(2*Math.PI*(45*bt+90*(1-Math.exp(-bt*30))/30))*Math.exp(-bt*9);
   seed=(seed*1103515245+12345)&0x7fffffff; const n=seed/0x3fffffff-1; hp=0.6*(hp+n-prev); prev=n; const ht=(t+beat/2)%beat; const hat=hp*Math.exp(-ht*40)*(sec===0&&b%16<4?0:1);
   const bf=r*Math.pow(2,bassSteps[step]/12), bass=(2*((bf*t)%1)-1)*Math.exp(-st*6)*(sec===2||b%32>=8?1:0.4);
   const swell=0.5+0.5*Math.sin(2*Math.PI*t/(beat*16)), pad=(Math.sin(2*Math.PI*r*4*t)+Math.sin(2*Math.PI*r*4*1.26*t)+Math.sin(2*Math.PI*r*4*1.5*t))/3*swell;
   const fade=Math.min(1,t/2,(600-t)/2); const v=Math.tanh((0.55*kick+0.18*hat+0.22*bass+0.12*pad)*1.2)*0.6*fade;
   wav.writeInt16LE(Math.round(v*32767),44+i*2); } }
const csp = "default-src 'none'; script-src 'self' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; media-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'";
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.ttf':'font/ttf','.woff2':'font/woff2','.svg':'image/svg+xml','.png':'image/png'};
http.createServer(async(req,res)=>{
 res.setHeader('Content-Security-Policy',csp); res.setHeader('X-Content-Type-Options','nosniff'); res.setHeader('Cache-Control','no-store'); res.setHeader('Referrer-Policy','no-referrer');
 const send=(status,body,type='application/json')=>{res.writeHead(status,{'Content-Type':type});res.end(typeof body==='string'||Buffer.isBuffer(body)?body:JSON.stringify(body));};
 const url=new URL(req.url,'http://localhost'); const path=url.pathname;
 if (!['GET','HEAD'].includes(req.method)) return send(405,{error:'demo only'});
 if(path.startsWith('/rest/')) {
  const method=path.split('/').pop().replace(/\.view$/,''); const id=url.searchParams.get('id');
  if(method==='stream') { const m=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range||''); const start=m?Number(m[1]):0; const end=m&&m[2]?Math.min(Number(m[2]),wav.length-1):wav.length-1; if(start>=wav.length||start>end){res.writeHead(416,{'Content-Range':`bytes */${wav.length}`});return res.end();} const h={'Content-Type':'audio/wav','Accept-Ranges':'bytes','Content-Length':end-start+1};if(m)h['Content-Range']=`bytes ${start}-${end}/${wav.length}`;res.writeHead(m?206:200,h);return res.end(wav.subarray(start,end+1)); }
  if(method==='getCoverArt') return send(200,`<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><rect width="300" height="300" fill="#d86530"/><circle cx="180" cy="100" r="100" fill="#edc84b"/><text x="20" y="280" font-family="sans-serif" font-size="25">SYNTHETIC</text></svg>`,'image/svg+xml');
  if(!['ping','getAlbumList2','getAlbum','getSong','getStarred2','getPlayQueue','savePlayQueue','star','unstar'].includes(method)) return send(404,{error:'no synthetic fixture'});
  let data={}; if(method==='getAlbumList2') data={albumList2:{album:albums}}; else if(method==='getAlbum') data={album:albums.find(a=>a.id===id)}; else if(method==='getSong') data={song:albums.flatMap(a=>a.song).find(s=>s.id===id)}; else if(method==='getStarred2') data={starred2:{album:[albums[3],albums[5]],song:[]}};
  return send(200,{'subsonic-response':{status:'ok',version:'1.16.1',...data}});
 }
 if(path==='/api/festivals') return send(200,festivals.map(name=>({name,slug:name.toLowerCase().replaceAll(' ','-'),logo:'',date:'2026',description:'Synthetic',stages:[]})));
 if(path==='/api/discover/djs') return send(200,{djs:albums.slice(0,8).map(a=>({dj_name:a.artist,liveset_count:2,genres:'Techno, House'}))});
 if(path.startsWith('/api/tracklists/')) return send(200,[{title:'Opening Fixture Groove',artist:'Fixture Artist A',timeSec:0},{title:'Second Fixture Tune',artist:'Fixture Artist B',timeSec:180},{title:'Closing Fixture Track',artist:'Fixture Artist C',timeSec:450}]);
 if(path==='/api/tracklist/resolve') return send(200,{found:false});
 if(path.startsWith('/api/')) return send(404,{error:'no synthetic fixture'});
 if(!path.startsWith('/wl-demo/')) return send(404,'Not found','text/plain');
 let relative; try { relative=decodeURIComponent(path.slice('/wl-demo/'.length)); } catch { return send(400,'Bad request','text/plain'); } if(!relative || !extname(relative)) relative='index.html';
 try { const file=await realpath(resolve(root,relative)); if(!file.startsWith(root+sep)) return send(403,'Forbidden','text/plain'); const body=await readFile(file); return send(200,body,mime[extname(file)]||'application/octet-stream'); } catch { return send(404,'Not found','text/plain'); }
}).listen(port,'127.0.0.1',()=>console.log(`Synthetic demo only: http://127.0.0.1:${port}/wl-demo/`));
