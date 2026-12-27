/**
 * 2026-12-27 逐行审计回归测试：每项对应报告中的一个已确认问题，
 * 修复前全部失败、修复后必须全部通过。禁止删改断言凑绿。
 */
const path=require('path');const R=path.resolve(__dirname,'..');const MP=path.join(R,'miniprogram');
let fails=0;function check(name,cond,extra=''){console.log((cond?'PASS':'FAIL')+' '+name+(extra?' :: '+extra:''));if(!cond)fails++;}
(async()=>{
 //1 cloud fallback in release
 global.wx={getAccountInfoSync:()=>({miniProgram:{envVersion:'release'}}),cloud:{callFunction:async()=>{throw new Error('not deployed')}}};
 delete require.cache[require.resolve(path.join(MP,'services/cloudClient'))];
 const cc=require(path.join(MP,'services/cloudClient'));
 const r1=await cc.rewardUnlock({trigger:'AD_ENDED'});check('cloud-fallback-release-denied',r1.allowed!==true,JSON.stringify(r1));
 //2 adManager preset/mock in release
 const adConfig=require(path.join(MP,'config/adUnits'));adConfig.useMockInDev=true;adConfig.slots.rewardPrimary='';adConfig.slots.rewardBackup='';
 let sheet=false;global.wx.showActionSheet=({success})=>{sheet=true;success({tapIndex:0})};
 global.wx.getStorageSync=()=>0;global.wx.setStorageSync=()=>{};
 const adManager=require(path.join(MP,'services/adManager'));
 const r2=await adManager.playRewardedVideo('ENDED');check('preset-mock-release-denied',r2.status!=='ENDED',r2.status);
 sheet=false;const r2b=await adManager.playRewardedVideo();check('mock-sheet-release-not-shown',!sheet&&r2b.status!=='ENDED',r2b.status+' sheet='+sheet);
 adConfig.useMockInDev=false;
 //3 parser
 const {parseRequirementText}=require(path.join(MP,'core/requirementParser'));
 let p=parseRequirementText('白底照片，大小大于200KB');check('parser-min-only-200',p.parsed.minKB>=200&&p.parsed.maxKB>p.parsed.minKB,JSON.stringify(p.parsed));
 p=parseRequirementText('白底照片，不超过20KB');check('parser-max-only-no-invented-min',p.parsed.minKB<=5&&p.parsed.maxKB===20,JSON.stringify(p.parsed));
 p=parseRequirementText('白底照片，9999dpi');check('parser-dpi-range',p.parsed.dpi<=1200,'dpi='+p.parsed.dpi);
 p=parseRequirementText('白底照片，10x10像素');check('parser-px-range',p.parsed.widthPx>=50,JSON.stringify(p.parsed));
 //4 kb
 const {compressToKbRangeCore,padJpegToTargetBytes}=require(path.join(MP,'core/kbCompressor'));
 const jpg=(n)=>{const b=new Uint8Array(n);b[0]=0xff;b[1]=0xd8;b[2]=0xff;b[3]=0xe0;b[4]=0;b[5]=16;Buffer.from('JFIF\0').copy(b,6);b[13]=1;b[n-2]=0xff;b[n-1]=0xd9;return b.buffer;};
 const padded=padJpegToTargetBytes(jpg(1000),1002);check('kb-pad-diff-lt4',padded.byteLength>=1002,'len='+padded.byteLength);
 let threw=false;try{await compressToKbRangeCore({minKB:40,maxKB:20,encodeFrame:async()=>jpg(30000)});}catch(e){threw=true;}
 check('kb-min-gt-max-throws',threw);
 const narrow=await compressToKbRangeCore({minKB:20,maxKB:20.05,encodeFrame:async()=>jpg(11000)});
 check('kb-narrow-range-within',narrow.withinRange===true&&narrow.sizeBytes>=20480&&narrow.sizeBytes<=20531,JSON.stringify(narrow.sizeBytes));
 const png=(n)=>{const b=new Uint8Array(n);b.set([137,80,78,71,13,10,26,10]);const dv=new DataView(b.buffer);dv.setUint32(8,13);Buffer.from('IHDR').copy(b,12);dv.setUint32(n-12,0);Buffer.from('IEND').copy(b,n-8);return b.buffer;};
 const pngRes=await compressToKbRangeCore({minKB:20,maxKB:40,format:'png',encodeFrame:async()=>png(2000)});
 check('png-pad-to-min',pngRes.withinRange===true,'size='+pngRes.sizeBytes);
 //5 dpi
 const {injectDpi,readImageDpi}=require(path.join(MP,'core/dpiInjector'));
 threw=false;try{injectDpi(jpg(100),NaN);}catch(e){threw=true;}check('dpi-nan-throws',threw);
 // PNG with pHYs after IDAT (72dpi), inject 300 -> exactly one pHYs and reads 300
 const zlib=require('zlib');function chunk(t,d){const len=Buffer.alloc(4);len.writeUInt32BE(d.length);const body=Buffer.concat([Buffer.from(t),d]);const crc=Buffer.alloc(4);let c=0xffffffff;for(const x of body){c^=x;for(let k=0;k<8;k++)c=(c>>>1)^(0xedb88320&-(c&1));}crc.writeUInt32BE((c^0xffffffff)>>>0);return Buffer.concat([len,body,crc]);}
 const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(10,0);ihdr.writeUInt32BE(10,4);ihdr[8]=8;ihdr[9]=6;
 const phys=(ppm)=>{const d=Buffer.alloc(9);d.writeUInt32BE(ppm,0);d.writeUInt32BE(ppm,4);d[8]=1;return chunk('pHYs',d);};
 const pngBuf=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ihdr),chunk('IDAT',zlib.deflateSync(Buffer.alloc(410))),phys(2835),chunk('IEND',Buffer.alloc(0))]);
 const out=Buffer.from(injectDpi(pngBuf.buffer.slice(pngBuf.byteOffset,pngBuf.byteOffset+pngBuf.byteLength),300));
 const count=(out.toString('latin1').match(/pHYs/g)||[]).length;
 check('png-phys-single-after-idat',count===1&&readImageDpi(out.buffer.slice(out.byteOffset,out.byteOffset+out.byteLength)).dpiX===300,'count='+count);
 //6 zip
 const zip=require(path.join(MP,'subpackages/document-tools/core/zipUtil'));
 check('utf8-overlong-rejected',zip.utf8Decode(new Uint8Array([0xc0,0xaf])).includes('�')&&!zip.utf8Decode(new Uint8Array([0xc0,0xaf])).includes('/'),JSON.stringify(zip.utf8Decode(new Uint8Array([0xc0,0xaf]))));
 const zbuf=Buffer.from(zip.buildZip([{name:'a.txt',content:'hello'}]));zbuf[36]^=0xff; // corrupt stored data
 threw=false;try{zip.parseZip(zbuf);}catch(e){threw=true;}check('zip-crc-verified',threw);
 // inflate dist beyond output: fixed block, literal 'A', len 3 dist 2 -> invalid
 threw=false;try{zip.inflateRaw(new Uint8Array([0x73,0x04,0x42,0x00,0x00]));}catch(e){threw=/DIST|INFLATE/.test(e.message);}
 check('inflate-dist-validated',threw);
 //7 photoZip chinese
 const {packPhotos}=require(path.join(MP,'core/photoZip'));
 const pz=Buffer.from(packPhotos([{name:'证件照.jpg',buffer:new ArrayBuffer(4)}]));
 check('photozip-utf8-name',pz.includes(Buffer.from('证件照.jpg','utf8'))&&pz.readUInt16LE(6)===0x800,'flag='+pz.readUInt16LE(6));
 //8 docx
 const docx=require(path.join(MP,'subpackages/document-tools/core/docxCodec'));
 const dz=Buffer.from(docx.buildDocx({title:'ab',paragraphs:[{text:'xy'}]}));
 const xml=zip.utf8Decode(zip.parseZip(dz).get('word/document.xml'));
 check('docx-control-chars-stripped',!/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(xml));
 threw=false;let ent='';try{const bad=docx.buildDocx({paragraphs:[{text:'t'}]});const files=zip.parseZip(bad);ent='skip';}catch(e){threw=true;}
 // entity overflow via parseDocx crafted
 const badXml='<?xml version="1.0"?><w:document xmlns:w="x"><w:body><w:p><w:r><w:t>&#x110000;</w:t></w:r></w:p></w:body></w:document>';
 const badDocx=zip.buildZip([{name:'word/document.xml',content:badXml}]);
 threw=false;try{docx.parseDocx(badDocx);}catch(e){threw=true;}check('docx-entity-overflow-safe',!threw);
 //9 mattingOnnx http + run throw fallback
 let downloaded=false;global.wx={createInferenceSession:()=>({onLoad(cb){cb()},onError(){},run:async()=>{throw new Error('run fail')}}),getFileSystemManager:()=>({accessSync(){throw new Error('no')},saveFileSync(){}}),env:{USER_DATA_PATH:'/tmp'},downloadFile:({success})=>{downloaded=true;success({tempFilePath:'/tmp/x'});}};
 delete require.cache[require.resolve(path.join(MP,'core/mattingOnnx'))];
 const onnx=require(path.join(MP,'core/mattingOnnx'));
 const prep=await onnx.ensureModelCached('http://evil.example/m.onnx');
 check('onnx-http-rejected',!downloaded&&prep.ready===false,JSON.stringify(prep));
 let onnxThrew=false,onRes=null;try{onRes=await onnx.replaceBackgroundWithOnnx({data:new Uint8ClampedArray(16),width:2,height:2},[255,255,255],'https://example.com/m.onnx');}catch(e){onnxThrew=true;}
 check('onnx-run-failure-fallback',!onnxThrew&&onRes&&onRes.applied===false,JSON.stringify(onRes));
 //10 taskStore truncation flagged
 let calls=0;global.wx={getStorageSync:()=>[],setStorageSync:()=>{calls++;if(calls===1)throw new Error('quota');}};
 delete require.cache[require.resolve(path.join(MP,'subpackages/document-tools/core/taskStore'))];
 const ts=require(path.join(MP,'subpackages/document-tools/core/taskStore'));
 const rec=ts.saveTask({result:{paragraphs:Array.from({length:30},(_,i)=>({text:'p'+i}))}});
 check('taskstore-truncation-flagged',rec.storageTruncated===true,JSON.stringify(Object.keys(rec)));
 //11 cloud actions
 const reward=require(path.join(R,'cloudfunctions/certCore/actions/rewardUnlock'));
 const dbFail={collection:()=>({doc:()=>({get:async()=>({data:{}}),update:async()=>{throw new Error('db down')}})})};
 const rr=await reward({db:dbFail,openid:'u',payload:{trigger:'NO_FILL_FALLBACK'}});
 check('nofill-update-fail-denied',rr.allowed!==true,JSON.stringify(rr));
 const track=require(path.join(R,'cloudfunctions/certCore/actions/trackAdEvent'));
 let added=null;const dbT={collection:()=>({add:async({data})=>{added=data;}})};
 await track({db:dbT,openid:'u',payload:{slotType:'HACK',event:'X'.repeat(5000)}});
 check('track-enum-whitelist',added===null||(added.slotType!=='HACK'&&added.event.length<50),JSON.stringify(added&&added.slotType));
 const silent=require(path.join(R,'cloudfunctions/certCore/actions/silentLogin'));
 const dbS={collection:(n)=>({doc:()=>({get:async()=>({data:n==='app_config'?{adMode:'STRICT_A',secretField:'LEAK'}:{vipExpireAt:0}}),set:async()=>{}})})};
 const sr=await silent({db:dbS,openid:'u'});
 check('silentlogin-config-whitelist',!('secretField' in sr.remoteConfig),JSON.stringify(Object.keys(sr.remoteConfig)));
 //12 watermark export/full coverage
 const pipe=require(path.join(MP,'core/imagePipeline'));
 check('watermark-full-height-exported',typeof pipe.drawPreviewWatermark==='function');
 if(typeof pipe.drawPreviewWatermark==='function'){let rects=[];const ctx={save(){},restore(){},beginPath(){},rect(x,y,w,h){rects.push([x,y,w,h])},clip(){},translate(){},rotate(){},strokeText(){},fillText(){},beginPath(){},moveTo(){},lineTo(){},stroke(){}};
  pipe.drawPreviewWatermark(ctx,295,413,true);check('watermark-not-bottom-only',rects.every(r=>r[1]===0&&r[3]>=413),JSON.stringify(rects));}
 console.log('TOTAL_FAILS='+fails);process.exit(fails?1:0);
})().catch(e=>{console.error(e);process.exit(2);});
