/* ============================= STORAGE =============================
   Uses Claude's artifact window.storage when available (running inside claude.ai);
   falls back to plain localStorage automatically when the file is opened standalone
   or deployed elsewhere — same file works in both places without changes. */
async function storeGet(key, fallback){
  try{
    if(window.storage){
      const r = await window.storage.get(key,false);
      return r ? JSON.parse(r.value) : fallback;
    }
  }catch(e){ /* fall through to localStorage */ }
  try{
    const raw = localStorage.getItem('cutsmart:'+key);
    return raw!=null ? JSON.parse(raw) : fallback;
  }catch(e){ return fallback; }
}
async function storeSet(key, value){
  try{
    if(window.storage){ await window.storage.set(key, JSON.stringify(value), false); return; }
  }catch(e){ /* fall through to localStorage */ }
  try{ localStorage.setItem('cutsmart:'+key, JSON.stringify(value)); }catch(e){ console.error('storage set failed',e); }
}

/* ============================= STATE ============================= */
const uid = ()=> Date.now().toString(36)+Math.random().toString(36).slice(2,7);

/* ============================= SUPABASE (cloud sync + auth) =============================
   If the library or keys fail to load for any reason, sb stays null and the app behaves
   exactly like the local-only version — nothing about the offline/guest flow changes. */
const SUPABASE_URL = 'https://krersrncgeanjtprgerz.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_u2XIZeS-0QguuJLo1vSs1g_36F_bIYt';
let sb = null;
try{
  if(window.supabase && window.supabase.createClient){
    sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  }
}catch(e){ console.error('Supabase init failed, running in local-only mode', e); sb = null; }
function ruDateToIso(s){ const m = s && s.match(/^(\d{2})\.(\d{2})\.(\d{4})$/); return m ? `${m[3]}-${m[2]}-${m[1]}` : null; }


const DEFAULT_SHEET_MATERIALS = [
  {id:uid(), name:'ЛДСП 16мм', width:2750, height:1830, thickness:16, price:1850},
  {id:uid(), name:'Фанера ФК 1525×1525 18мм', width:1525, height:1525, thickness:18, price:1750},
  {id:uid(), name:'МДФ 16мм', width:2800, height:2070, thickness:16, price:2400},
];
const DEFAULT_BOARD_MATERIALS = [
  {id:uid(), name:'Доска обрезная сосна 50×150', length:6000, crossW:150, crossH:50, price:900},
  {id:uid(), name:'Брус сосна 100×100', length:6000, crossW:100, crossH:100, price:1200},
];

const state = {
  tab:'overview',
  materials:{ sheets:[], boards:[] },
  residuals:[],
  history:[],
  sheetForm:{
    materialId:null, residualId:null, width:2750, height:1830, thickness:16, price:1850, kerf:4,
    parts:[
      {id:uid(), name:'Боковина', w:800, h:500, qty:2, rotate:true},
      {id:uid(), name:'Полка', w:600, h:400, qty:4, rotate:true}
    ]
  },
  sheetResult:null,
  sheetView:{ activeSheet:0, zoom:1 },
  boardForm:{
    materialId:null, residualId:null, length:6000, crossW:150, crossH:50, price:900, kerf:4, endTrim:10,
    parts:[
      {id:uid(), name:'Стропило', len:1200, width:150, height:50, qty:6, rotate:false, leftAngle:90, rightAngle:90},
      {id:uid(), name:'Балка', len:2400, width:150, height:50, qty:4, rotate:false, leftAngle:90, rightAngle:90}
    ]
  },
  boardResult:null,
  boardView:{ activeBoard:0, zoom:1 },
  libraryTab:'sheets',
  libraryDraft:null,
  warehouseFilter:{ type:'all', q:'' },
  clients:[],
  clientDraft:null,
  projects:[],
  user:null,
  guestMode:false,
  authMode:'login',
  authError:null,
  syncError:null
};

async function loadState(){
  if(sb){
    try{
      const { data:{ session } } = await sb.auth.getSession();
      if(session) state.user = session.user;
    }catch(e){ console.error('supabase getSession failed', e); }
  }

  if(state.user && sb){
    try{
      const [shR,boR,reR,clR,prR,hiR] = await Promise.all([
        sb.from('materials_sheets').select('*').eq('user_id', state.user.id).throwOnError(),
        sb.from('materials_boards').select('*').eq('user_id', state.user.id).throwOnError(),
        sb.from('residuals').select('*').eq('user_id', state.user.id).throwOnError(),
        sb.from('clients').select('*').eq('user_id', state.user.id).throwOnError(),
        sb.from('projects').select('*').eq('user_id', state.user.id).order('created_at').throwOnError(),
        sb.from('calc_history').select('*').eq('user_id', state.user.id).order('created_at').throwOnError()
      ]);
      state.materials.sheets = (shR.data||[]).map(r=>({id:r.id, name:r.name, width:+r.width, height:+r.height, thickness:+r.thickness, price:+r.price}));
      state.materials.boards = (boR.data||[]).map(r=>({id:r.id, name:r.name, length:+r.length, crossW:+r.cross_w, crossH:+r.cross_h, price:+r.price}));
      state.residuals = (reR.data||[]).map(r=>({id:r.id, kind:r.kind, material:r.material, name:r.name, w:r.w!=null?+r.w:undefined, h:r.h!=null?+r.h:undefined, len:r.len!=null?+r.len:undefined, width:r.width!=null?+r.width:undefined, thickness:r.thickness!=null?+r.thickness:undefined, source:r.source, value:+r.value||0, date:new Date(r.created_at).toLocaleDateString('ru-RU')}));
      state.clients = (clR.data||[]).map(r=>({id:r.id, name:r.name, phone:r.phone||'', projectsCount:r.projects_count||0, revenue:+r.revenue||0, since:r.since?new Date(r.since).toLocaleDateString('ru-RU'):new Date(r.created_at).toLocaleDateString('ru-RU')}));
      state.projects = (prR.data||[]).map(r=>({id:r.id, kind:r.kind, name:r.name, client:r.client||'', material:r.material, units:r.units, waste:+r.waste, cost:+r.cost, form:r.form, result:r.result, date:new Date(r.created_at).toLocaleDateString('ru-RU')}));
      state.history = (hiR.data||[]).map(r=>({type:r.type, material:r.material, units:r.units, waste:+r.waste, cost:+r.cost, date:new Date(r.created_at).toLocaleDateString('ru-RU')}));
      state.syncError = null;
      if(state.materials.sheets.length===0 && state.materials.boards.length===0){
        // brand-new account — seed with the same starter materials the guest version ships with
        state.materials.sheets = DEFAULT_SHEET_MATERIALS.map(m=>Object.assign({},m));
        state.materials.boards = DEFAULT_BOARD_MATERIALS.map(m=>Object.assign({},m));
        await persistMaterials();
      }
      return;
    }catch(e){
      console.error('Supabase load failed, falling back to local storage for this session', e);
      state.syncError = 'Не удалось загрузить данные из облака (' + (e.message||'ошибка сети') + '). Показаны локальные данные этого браузера.';
    }
  }

  // guest mode / not logged in / Supabase unreachable — same local behaviour as before
  state.materials.sheets = await storeGet('cs_materials_sheets', null) || DEFAULT_SHEET_MATERIALS;
  state.materials.boards = await storeGet('cs_materials_boards', null) || DEFAULT_BOARD_MATERIALS;
  state.residuals = await storeGet('cs_residuals', []);
  state.history = await storeGet('cs_history', []);
  state.clients = await storeGet('cs_clients', []);
  state.projects = await storeGet('cs_projects', []);
}

async function persistMaterials(){
  if(state.user && sb){
    try{
      await sb.from('materials_sheets').delete().eq('user_id', state.user.id).throwOnError();
      if(state.materials.sheets.length) await sb.from('materials_sheets').insert(state.materials.sheets.map(m=>({id:m.id, user_id:state.user.id, name:m.name, width:m.width, height:m.height, thickness:m.thickness, price:m.price}))).throwOnError();
      await sb.from('materials_boards').delete().eq('user_id', state.user.id).throwOnError();
      if(state.materials.boards.length) await sb.from('materials_boards').insert(state.materials.boards.map(m=>({id:m.id, user_id:state.user.id, name:m.name, length:m.length, cross_w:m.crossW, cross_h:m.crossH, price:m.price}))).throwOnError();
      state.syncError = null;
      return;
    }catch(e){ console.error('persist materials to Supabase failed', e); state.syncError = 'Не удалось сохранить материалы в облако: ' + (e.message||'ошибка сети'); }
  }
  storeSet('cs_materials_sheets', state.materials.sheets); storeSet('cs_materials_boards', state.materials.boards);
}
async function persistResiduals(){
  if(state.user && sb){
    try{
      await sb.from('residuals').delete().eq('user_id', state.user.id).throwOnError();
      if(state.residuals.length) await sb.from('residuals').insert(state.residuals.map(r=>({id:r.id, user_id:state.user.id, kind:r.kind, material:r.material, name:r.name, w:r.w, h:r.h, len:r.len, width:r.width, thickness:r.thickness, source:r.source, value:r.value}))).throwOnError();
      state.syncError = null;
      return;
    }catch(e){ console.error('persist residuals to Supabase failed', e); state.syncError = 'Не удалось сохранить склад в облако: ' + (e.message||'ошибка сети'); }
  }
  storeSet('cs_residuals', state.residuals);
}
async function persistHistory(){
  if(state.user && sb){
    try{
      await sb.from('calc_history').delete().eq('user_id', state.user.id).throwOnError();
      if(state.history.length) await sb.from('calc_history').insert(state.history.map(h=>({user_id:state.user.id, type:h.type, material:h.material, units:h.units, waste:h.waste, cost:h.cost}))).throwOnError();
      return;
    }catch(e){ console.error('persist history to Supabase failed', e); }
  }
  storeSet('cs_history', state.history);
}
async function persistClients(){
  if(state.user && sb){
    try{
      await sb.from('clients').delete().eq('user_id', state.user.id).throwOnError();
      if(state.clients.length) await sb.from('clients').insert(state.clients.map(c=>({id:c.id, user_id:state.user.id, name:c.name, phone:c.phone, projects_count:c.projectsCount||0, revenue:c.revenue||0, since:ruDateToIso(c.since)}))).throwOnError();
      state.syncError = null;
      return;
    }catch(e){ console.error('persist clients to Supabase failed', e); state.syncError = 'Не удалось сохранить клиентов в облако: ' + (e.message||'ошибка сети'); }
  }
  storeSet('cs_clients', state.clients);
}
async function persistProjects(){
  if(state.user && sb){
    try{
      await sb.from('projects').delete().eq('user_id', state.user.id).throwOnError();
      if(state.projects.length) await sb.from('projects').insert(state.projects.map(p=>({id:p.id, user_id:state.user.id, kind:p.kind, name:p.name, client:p.client, material:p.material, units:p.units, waste:p.waste, cost:p.cost, form:p.form, result:p.result}))).throwOnError();
      state.syncError = null;
      return;
    }catch(e){ console.error('persist projects to Supabase failed', e); state.syncError = 'Не удалось сохранить проект в облако: ' + (e.message||'ошибка сети'); }
  }
  storeSet('cs_projects', state.projects);
}
function clone(o){ return JSON.parse(JSON.stringify(o)); }

/* ============================= PACKING: SHEETS (guillotine tree, best-fit, multi-heuristic) ============================= */
function packSheetsCore(sheetW, sheetH, kerf, items){
  const sheets = [];
  function newSheet(){
    const root = {x:0,y:0,w:sheetW,h:sheetH,used:false,down:null,right:null};
    const s = {root, placements:[]};
    sheets.push(s);
    return s;
  }
  // adaptive guillotine split: choose the split that leaves the larger single leftover rectangle
  // (reduces fragmentation compared to a single fixed split rule)
  function splitNode(node,w,h){
    node.used = true;
    const rightW = node.w - w - kerf;
    const downH = node.h - h - kerf;
    if(rightW > downH){
      // keep a full-height rectangle to the right, a shallow strip below the placed part
      node.right = {x:node.x+w+kerf, y:node.y, w:Math.max(rightW,0), h:node.h, used:false, down:null, right:null};
      node.down  = {x:node.x, y:node.y+h+kerf, w:w, h:Math.max(downH,0), used:false, down:null, right:null};
    } else {
      // keep a full-width rectangle below, a shallow strip to the right of the placed part
      node.down  = {x:node.x, y:node.y+h+kerf, w:node.w, h:Math.max(downH,0), used:false, down:null, right:null};
      node.right = {x:node.x+w+kerf, y:node.y, w:Math.max(rightW,0), h:h, used:false, down:null, right:null};
    }
  }
  // best-area-fit: search every free leaf across every open sheet (both orientations if allowed),
  // pick the placement that leaves the least leftover area rather than the first that fits.
  function findBest(w,h,allowRotate){
    let best=null;
    sheets.forEach(s=>{
      (function walk(node){
        if(!node) return;
        if(node.used){ walk(node.right); walk(node.down); return; }
        if(w<=node.w+0.001 && h<=node.h+0.001){
          const leftover = node.w*node.h - w*h;
          if(!best || leftover<best.leftover) best = {sheet:s, node, rotated:false, leftover};
        }
        if(allowRotate && h<=node.w+0.001 && w<=node.h+0.001){
          const leftover = node.w*node.h - w*h;
          if(!best || leftover<best.leftover) best = {sheet:s, node, rotated:true, leftover};
        }
      })(s.root);
    });
    return best;
  }

  items.forEach(item=>{
    const found = findBest(item.w, item.h, item.rotate);
    if(found){
      const w = found.rotated?item.h:item.w, h = found.rotated?item.w:item.h;
      splitNode(found.node, w, h);
      found.sheet.placements.push({name:item.name,x:found.node.x,y:found.node.y,w,h,rotated:found.rotated});
    } else {
      const s = newSheet();
      let rotated=false, fits=false;
      if(item.w<=sheetW+0.001 && item.h<=sheetH+0.001){ fits=true; rotated=false; }
      else if(item.rotate && item.h<=sheetW+0.001 && item.w<=sheetH+0.001){ fits=true; rotated=true; }
      if(fits){
        const w = rotated?item.h:item.w, h = rotated?item.w:item.h;
        splitNode(s.root, w, h);
        s.placements.push({name:item.name,x:s.root.x,y:s.root.y,w,h,rotated});
      } else {
        s.placements.push({name:item.name+' — НЕ ПОМЕЩАЕТСЯ В ЛИСТ', x:4,y:4,w:Math.min(item.w,sheetW-8),h:Math.min(item.h,sheetH-8),error:true});
      }
    }
  });

  function collectFree(node,list){
    if(!node) return;
    if(!node.used) list.push({x:node.x,y:node.y,w:node.w,h:node.h});
    else { collectFree(node.right,list); collectFree(node.down,list); }
  }
  return sheets.map((s,idx)=>{
    const free=[]; collectFree(s.root,free);
    const usedArea = s.placements.reduce((a,p)=>a+(p.w*p.h),0);
    const totalArea = sheetW*sheetH;
    return { index:idx+1, placements:s.placements, free, usedArea, wasteArea:totalArea-usedArea, wastePercent:(totalArea-usedArea)/totalArea*100 };
  });
}

function packSheets(sheetW, sheetH, kerf, priceParSheet, partsInput){
  let baseItems = [];
  partsInput.forEach(p=>{
    const q = Math.max(0, parseInt(p.qty)||0);
    for(let i=0;i<q;i++) baseItems.push({name:p.name||'Деталь', w:+p.w, h:+p.h, rotate:p.rotate!==false});
  });

  // try several sorting strategies and keep whichever produces the least waste —
  // a simple, well-known trick to improve guillotine packing quality without a heavyweight solver.
  const strategies = [
    (a,b)=> (b.w*b.h)-(a.w*a.h),                         // by area, descending
    (a,b)=> Math.max(b.w,b.h)-Math.max(a.w,a.h),         // by longer side, descending
    (a,b)=> Math.min(b.w,b.h)-Math.min(a.w,a.h),         // by shorter side, descending
    (a,b)=> (b.w+b.h)-(a.w+a.h),                         // by perimeter, descending
    (a,b)=> b.h-a.h,                                     // by height, descending
    (a,b)=> b.w-a.w,                                     // by width, descending
  ];

  let bestSheets = null, bestScore = null;
  strategies.forEach(cmp=>{
    const items = baseItems.slice().sort(cmp);
    const sheets = packSheetsCore(sheetW, sheetH, kerf, items);
    const errCount = sheets.reduce((a,s)=>a+s.placements.filter(p=>p.error).length,0);
    const totalWaste = sheets.reduce((a,s)=>a+s.wasteArea,0);
    const score = [errCount, sheets.length, totalWaste]; // fewer errors, then fewer sheets, then less waste
    if(!bestScore || score[0]<bestScore[0] || (score[0]===bestScore[0] && (score[1]<bestScore[1] || (score[1]===bestScore[1] && score[2]<bestScore[2])))){
      bestScore = score; bestSheets = sheets;
    }
  });

  const sheetResults = bestSheets;
  const totalArea = sheetW*sheetH*sheetResults.length;
  const totalUsed = sheetResults.reduce((a,s)=>a+s.usedArea,0);
  const totalWaste = totalArea-totalUsed;
  const hasErrors = sheetResults.some(s=>s.placements.some(p=>p.error));
  return {
    sheets:sheetResults, sheetsNeeded:sheetResults.length,
    wastePercent: totalArea? totalWaste/totalArea*100 : 0,
    wasteAreaM2: totalWaste/1e6,
    cost: sheetResults.length*(+priceParSheet||0),
    partsCount: baseItems.length,
    hasErrors
  };
}

/* ============================= PACKING: BOARDS (2D guillotine — length × ширина распуска) ============================= */
function packBoards(boardLen, boardWidth, kerf, edgeMargin, pricePerBoard, partsInput, stockThickness){
  const usableLen = Math.max(0, boardLen - 2*edgeMargin);
  const usableWidth = Math.max(0, boardWidth - 2*edgeMargin);
  // reuse the sheet guillotine packer: length↔width plays the role of width↔height
  const packed = packSheets(usableLen, usableWidth, kerf, pricePerBoard, partsInput.map(p=>({
    id:p.id, name:p.name, w:p.len, h:p.width, qty:p.qty, rotate:p.rotate
  })));
  // re-attach per-piece thickness & cut angles by matching name+dims (best effort, for display only)
  const metaLookup = {};
  partsInput.forEach(p=>{ metaLookup[p.name+'|'+p.len+'|'+p.width] = { height:p.height, leftAngle:p.leftAngle==null?90:+p.leftAngle, rightAngle:p.rightAngle==null?90:+p.rightAngle }; });

  const thicknessIssues = partsInput.some(p=> (+p.height||0) > (+stockThickness||0) + 0.01);

  const boards = packed.sheets.map(s=>({
    index:s.index,
    placements: s.placements.map(pl=>{
      const key = pl.name+'|'+(pl.rotated?pl.h:pl.w)+'|'+(pl.rotated?pl.w:pl.h);
      const meta = metaLookup[key] || {};
      // angle cuts refer to the two length-wise ends of the piece; if the piece was rotated
      // during nesting, those ends are no longer aligned with the drawing's horizontal axis,
      // so we skip drawing them rather than show a misleading cut.
      return Object.assign({}, pl, {
        height: meta.height,
        leftAngle: pl.rotated ? null : meta.leftAngle,
        rightAngle: pl.rotated ? null : meta.rightAngle
      });
    }),
    free: s.free,
    usedArea: s.usedArea,
    wasteArea: s.wasteArea + (boardLen*boardWidth - usableLen*usableWidth), // margin counted as waste too
    wastePercent: (s.wasteArea + (boardLen*boardWidth - usableLen*usableWidth)) / (boardLen*boardWidth) * 100
  }));

  const totalArea = boardLen*boardWidth*boards.length;
  const totalUsed = boards.reduce((a,b)=>a+b.usedArea,0);
  const totalWaste = totalArea-totalUsed;

  return {
    boards, boardsNeeded: packed.sheetsNeeded,
    wastePercent: totalArea? totalWaste/totalArea*100 : 0,
    wasteAreaM2: totalWaste/1e6,
    usedLenM: totalUsed/ (boardWidth>0?boardWidth:1) /1000, // approximate running length used
    cost: packed.cost,
    partsCount: packed.partsCount,
    hasErrors: packed.hasErrors,
    thicknessIssues
  };
}

/* ============================= COLOR HELPERS ============================= */
const PALETTE = ['#ff7a1a','#3da9fc','#33cc7a','#b980f0','#ffd166','#ff5c8a','#5cc8ff','#f2a65a','#7ee787','#e2b8ff'];
function colorFor(name){
  let h=0; for(let i=0;i<name.length;i++) h = (h*31 + name.charCodeAt(i))>>>0;
  return PALETTE[h % PALETTE.length];
}
function fmt(n, d=1){ return (Math.round(n*Math.pow(10,d))/Math.pow(10,d)).toLocaleString('ru-RU'); }
function money(n){ return Math.round(n).toLocaleString('ru-RU')+' ₽'; }

/* ============================= CANVAS: SHEET / BOARD MAP (shared 2D renderer) ============================= */
function drawAngleCut(ctx, x, y, w, h, angleDeg, side, colLine, colShade){
  if(angleDeg==null || Math.abs(angleDeg-90)<0.5) return;
  const rad = angleDeg*Math.PI/180;
  let offset = h / Math.tan(rad);
  offset = Math.max(-w*0.85, Math.min(w*0.85, offset));
  ctx.save();
  if(side==='left'){
    const topX = x + Math.max(offset,0);
    const botX = x + Math.max(-offset,0);
    ctx.beginPath();
    ctx.moveTo(x,y); ctx.lineTo(topX,y); ctx.lineTo(botX,y+h); ctx.lineTo(x,y+h); ctx.closePath();
    ctx.fillStyle = colShade; ctx.fill();
    ctx.beginPath(); ctx.moveTo(topX,y); ctx.lineTo(botX,y+h);
    ctx.strokeStyle = colLine; ctx.lineWidth = 1.5; ctx.setLineDash([]); ctx.stroke();
    ctx.fillStyle = colLine; ctx.font='9px IBM Plex Mono'; ctx.textAlign='left';
    ctx.fillText(Math.round(angleDeg)+'°', x+3, y+h/2+3);
  } else {
    const topX = x+w - Math.max(offset,0);
    const botX = x+w - Math.max(-offset,0);
    ctx.beginPath();
    ctx.moveTo(x+w,y); ctx.lineTo(topX,y); ctx.lineTo(botX,y+h); ctx.lineTo(x+w,y+h); ctx.closePath();
    ctx.fillStyle = colShade; ctx.fill();
    ctx.beginPath(); ctx.moveTo(topX,y); ctx.lineTo(botX,y+h);
    ctx.strokeStyle = colLine; ctx.lineWidth = 1.5; ctx.setLineDash([]); ctx.stroke();
    ctx.fillStyle = colLine; ctx.font='9px IBM Plex Mono'; ctx.textAlign='right';
    ctx.fillText(Math.round(angleDeg)+'°', x+w-3, y+h/2+3);
  }
  ctx.restore();
}

function drawSheetMap(canvas, sheetW, sheetH, sheetData, zoom, printMode){
  const pad=24;
  const baseW = 760, baseH = 560;
  const scale = Math.min((baseW-2*pad)/sheetW, (baseH-2*pad)/sheetH) * zoom;
  canvas.width = sheetW*scale + 2*pad;
  canvas.height = sheetH*scale + 2*pad;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0,0,canvas.width,canvas.height);
  ctx.save();
  ctx.translate(pad,pad);

  const COL = printMode ? {
    bg:'#ffffff', border:'#333333',
    wasteFill:'rgba(210,50,50,0.08)', wasteStroke:'rgba(170,40,40,0.6)', wasteText:'rgba(150,30,30,0.9)',
    partAlpha:0.55, partStroke:'rgba(0,0,0,.55)', partText:'#111111',
    angleLine:'#111111', angleShade:'rgba(0,0,0,0.14)'
  } : {
    bg:'#171b20', border:'#3a4048',
    wasteFill:'rgba(255,92,92,0.07)', wasteStroke:'rgba(255,92,92,0.25)', wasteText:'rgba(255,92,92,0.65)',
    partAlpha:0.85, partStroke:'rgba(0,0,0,.35)', partText:'#14161a',
    angleLine:'#ffffff', angleShade:'rgba(0,0,0,0.35)'
  };

  // sheet border
  ctx.fillStyle = COL.bg;
  ctx.fillRect(0,0,sheetW*scale, sheetH*scale);
  ctx.strokeStyle = COL.border;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(0,0,sheetW*scale, sheetH*scale);

  // free / waste
  sheetData.free.forEach(f=>{
    if(f.w<1||f.h<1) return;
    ctx.fillStyle = COL.wasteFill;
    ctx.fillRect(f.x*scale, f.y*scale, f.w*scale, f.h*scale);
    ctx.strokeStyle = COL.wasteStroke;
    ctx.setLineDash([4,3]);
    ctx.strokeRect(f.x*scale, f.y*scale, f.w*scale, f.h*scale);
    ctx.setLineDash([]);
    if(f.w*scale>60 && f.h*scale>26){
      ctx.fillStyle = COL.wasteText;
      ctx.font = '11px IBM Plex Mono';
      ctx.textAlign='center';
      ctx.fillText(Math.round(f.w)+'×'+Math.round(f.h), f.x*scale+f.w*scale/2, f.y*scale+f.h*scale/2);
    }
  });

  // parts
  sheetData.placements.forEach(p=>{
    const c = p.error ? '#ff5c5c' : colorFor(p.name);
    const px = p.x*scale, py = p.y*scale, pw = p.w*scale, ph = p.h*scale;
    ctx.fillStyle = c;
    ctx.globalAlpha = COL.partAlpha;
    ctx.fillRect(px, py, pw, ph);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = COL.partStroke;
    ctx.lineWidth=1;
    ctx.strokeRect(px, py, pw, ph);
    ctx.fillStyle = COL.partText;
    ctx.font = '600 12px Inter';
    ctx.textAlign='center';
    const cx = px+pw/2, cy=py+ph/2;
    if(pw>50 && ph>34){
      ctx.fillText(p.name, cx, cy-6);
      ctx.font='11px IBM Plex Mono';
      ctx.fillText(Math.round(p.w)+'×'+Math.round(p.h)+(p.rotated?' ⟳':''), cx, cy+10);
    }
    // angled end cuts (board module only — sheet parts never carry these fields)
    if(!p.error){
      drawAngleCut(ctx, px, py, pw, ph, p.leftAngle, 'left', COL.angleLine, COL.angleShade);
      drawAngleCut(ctx, px, py, pw, ph, p.rightAngle, 'right', COL.angleLine, COL.angleShade);
    }
  });
  ctx.restore();
}

/* ============================= NAV ============================= */
const NAV = [
  {id:'overview', label:'Обзор', icon:'▦'},
  {id:'sheet', label:'Раскрой листов', icon:'▤'},
  {id:'board', label:'Раскрой досок / бруса', icon:'▥'},
  {id:'library', label:'Библиотека материалов', icon:'▧'},
  {id:'warehouse', label:'Склад остатков', icon:'▨'},
  {id:'clients', label:'Клиенты', icon:'◐'},
  {id:'projects', label:'Проекты', icon:'▣'},
];

function renderSidebar(){
  const sidebarEl = document.getElementById('sidebar');
  sidebarEl.innerHTML = `
    <div class="brand">
      <div class="mark">CS</div>
      <div><div class="name">CutSmart</div><div class="sub">Lite · рабочая версия</div></div>
    </div>
    <div class="nav-section">Разделы</div>
    ${NAV.map(n=>`<div class="navitem ${state.tab===n.id?'active':''}" data-nav="${n.id}"><span>${n.icon}</span><span>${n.label}</span></div>`).join('')}
    <div style="flex:1"></div>
    <div style="padding:12px 8px 4px;border-top:1px solid var(--border);margin-top:8px;">
      ${state.user
        ? `<div style="font-size:11px;color:var(--text-dim);margin-bottom:6px;word-break:break-all;padding:0 4px;">${state.user.email}</div><div class="navitem" id="nav-logout"><span>⎋</span><span>Выйти</span></div>`
        : `<div style="font-size:11px;color:var(--text-dim);margin-bottom:6px;padding:0 4px;">Гостевой режим · данные только в этом браузере</div><div class="navitem" id="nav-login"><span>👤</span><span>Войти / Регистрация</span></div>`}
    </div>
  `;
  sidebarEl.querySelectorAll('[data-nav]').forEach(el=>{
    el.onclick = ()=>{ state.tab = el.getAttribute('data-nav'); render(); };
  });
  if(document.getElementById('nav-logout')) document.getElementById('nav-logout').onclick = async ()=>{
    if(sb){ try{ await sb.auth.signOut(); }catch(e){} }
    state.user = null; state.guestMode = false;
    state.materials = {sheets:[], boards:[]}; state.residuals = []; state.clients = []; state.projects = []; state.history = [];
    render();
  };
  if(document.getElementById('nav-login')) document.getElementById('nav-login').onclick = ()=>{
    state.guestMode = false; state.authError = null; render();
  };
}

/* ============================= AUTH SCREEN ============================= */
function renderAuthScreen(){
  return `
  <div style="min-height:100vh;width:100%;display:flex;align-items:center;justify-content:center;padding:20px;">
    <div class="panel" style="max-width:380px;width:100%;">
      <div style="text-align:center;margin-bottom:20px;">
        <div style="width:48px;height:48px;margin:0 auto 12px;border-radius:12px;background:linear-gradient(135deg,var(--accent),#ffb066);display:flex;align-items:center;justify-content:center;font-family:'Sora';font-weight:800;color:#181a1d;font-size:20px;">CS</div>
        <h1 style="font-size:22px;">CutSmart</h1>
        <p style="color:var(--text-dim);font-size:13px;margin-top:4px;">${state.authMode==='login'?'Вход в аккаунт':'Регистрация'}</p>
      </div>
      ${state.authError?`<div class="banner" style="color:var(--bad);border-color:var(--bad);background:rgba(255,92,92,.08);margin-bottom:14px;">${state.authError}</div>`:''}
      <label class="field">Email</label>
      <input type="email" id="auth-email" placeholder="you@example.com" autocomplete="email">
      <label class="field">Пароль</label>
      <input type="password" id="auth-password" placeholder="минимум 6 символов" autocomplete="${state.authMode==='login'?'current-password':'new-password'}">
      <button class="btn primary block" id="auth-submit" style="margin-top:16px;">${state.authMode==='login'?'Войти':'Зарегистрироваться'}</button>
      <button class="btn block" id="auth-google" style="margin-top:8px;">Войти через Google</button>
      <div style="text-align:center;margin-top:14px;font-size:13px;color:var(--text-dim);">
        ${state.authMode==='login'?'Нет аккаунта?':'Уже есть аккаунт?'}
        <span style="color:var(--accent);cursor:pointer;" id="auth-toggle">${state.authMode==='login'?'Зарегистрироваться':'Войти'}</span>
      </div>
      <div style="text-align:center;margin-top:18px;border-top:1px solid var(--border);padding-top:14px;">
        <span style="color:var(--text-dim);font-size:12px;cursor:pointer;" id="auth-guest">Продолжить без регистрации →</span>
      </div>
    </div>
  </div>`;
}
function attachAuthHandlers(){
  document.getElementById('auth-toggle').onclick = ()=>{ state.authMode = state.authMode==='login'?'register':'login'; state.authError=null; render(); };
  document.getElementById('auth-guest').onclick = ()=>{ state.guestMode = true; loadState().then(render); };
  document.getElementById('auth-google').onclick = async ()=>{
    if(!sb){ state.authError='Supabase не настроен.'; render(); return; }
    try{ await sb.auth.signInWithOAuth({ provider:'google', options:{ redirectTo: window.location.href } }); }
    catch(e){ state.authError = 'Вход через Google пока не включён в настройках проекта.'; render(); }
  };
  document.getElementById('auth-submit').onclick = async ()=>{
    if(!sb){ state.authError='Supabase не настроен.'; render(); return; }
    const email = document.getElementById('auth-email').value.trim();
    const password = document.getElementById('auth-password').value;
    if(!email || password.length<6){ state.authError='Введите email и пароль от 6 символов.'; render(); return; }
    try{
      if(state.authMode==='login'){
        const { error } = await sb.auth.signInWithPassword({ email, password });
        if(error) throw error;
      } else {
        const { error } = await sb.auth.signUp({ email, password });
        if(error) throw error;
      }
      state.authError = null;
      const { data:{ session } } = await sb.auth.getSession();
      state.user = session ? session.user : null;
      if(!state.user){ state.authError = 'Проверьте почту и подтвердите email, затем войдите.'; render(); return; }
      await loadState();
      render();
    }catch(e){
      state.authError = e.message || 'Ошибка входа';
      render();
    }
  };
}

/* ============================= RENDER DISPATCH ============================= */
function render(){
  const rootEl = document.getElementById('root');
  if(sb && !state.user && !state.guestMode){
    rootEl.innerHTML = renderAuthScreen();
    attachAuthHandlers();
    return;
  }
  if(!document.getElementById('sidebar')){
    rootEl.innerHTML = `<div class="sidebar" id="sidebar"></div><div class="main" id="main"></div>`;
  }
  renderSidebar();
  const main = document.getElementById('main');
  const syncBanner = state.syncError ? `<div class="banner" style="color:var(--bad);border-color:var(--bad);background:rgba(255,92,92,.08);">⚠ ${state.syncError}</div>` : '';
  if(state.tab==='overview') main.innerHTML = syncBanner + viewOverview();
  else if(state.tab==='sheet') main.innerHTML = syncBanner + viewSheet();
  else if(state.tab==='board') main.innerHTML = syncBanner + viewBoard();
  else if(state.tab==='library') main.innerHTML = syncBanner + viewLibrary();
  else if(state.tab==='warehouse') main.innerHTML = syncBanner + viewWarehouse();
  else if(state.tab==='clients') main.innerHTML = syncBanner + viewClients();
  else if(state.tab==='projects') main.innerHTML = syncBanner + viewProjects();
  attachHandlers();
}

/* ============================= OVERVIEW ============================= */
function viewOverview(){
  const h = state.history;
  const calcCount = h.length;
  const avgWaste = h.length? h.reduce((a,x)=>a+x.waste,0)/h.length : 0;
  const totalCost = h.reduce((a,x)=>a+x.cost,0);
  const resCount = state.residuals.length;
  return `
    <div class="pagehead">
      <div class="eyebrow">Обзор</div>
      <h1>Добро пожаловать в CutSmart</h1>
      <p>Раскрой листов и досок, библиотека материалов и склад остатков — всё в одном инструменте, работает прямо здесь, без установки.</p>
    </div>
    <div class="kpis">
      <div class="kpi"><div class="label">Расчётов сделано</div><div class="value">${calcCount}</div></div>
      <div class="kpi"><div class="label">Средний отход</div><div class="value ${avgWaste<15?'good':avgWaste<30?'warn':'bad'}">${h.length?fmt(avgWaste)+'%':'—'}</div></div>
      <div class="kpi"><div class="label">Стоимость материалов</div><div class="value">${money(totalCost)}</div></div>
      <div class="kpi"><div class="label">Остатков на складе</div><div class="value">${resCount}</div></div>
      <div class="kpi"><div class="label">Материалов в библиотеке</div><div class="value">${state.materials.sheets.length+state.materials.boards.length}</div></div>
      <div class="kpi"><div class="label">Проектов сохранено</div><div class="value">${state.projects.length}</div></div>
      <div class="kpi"><div class="label">Клиентов в базе</div><div class="value">${state.clients.length}</div></div>
    </div>
    <div class="row">
      <div class="col panel" style="cursor:pointer" data-goto="sheet">
        <h3>▤ Раскрой листового материала</h3>
        <p style="color:var(--text-dim);margin-top:8px;font-size:13px;">ЛДСП, МДФ, фанера, ДВП — оптимизация по алгоритму гильотинного раскроя.</p>
      </div>
      <div class="col panel" style="cursor:pointer" data-goto="board">
        <h3>▥ Раскрой доски / бруса</h3>
        <p style="color:var(--text-dim);margin-top:8px;font-size:13px;">Линейная оптимизация погонажа, углы запила, торцевые припуски.</p>
      </div>
    </div>
    <div class="panel" style="margin-top:16px;">
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <h3>Последние расчёты</h3>
        <span class="btn sm" style="cursor:pointer;" data-goto="projects">Все проекты →</span>
      </div>
      ${h.length===0? `<div class="empty"><div class="icon">▦</div>Здесь появится история после первого расчёта раскроя.</div>` :
      `<table style="margin-top:10px;"><thead><tr><th>Тип</th><th>Материал</th><th>Единиц</th><th>Отход</th><th>Стоимость</th><th>Дата</th></tr></thead>
      <tbody>${h.slice().reverse().slice(0,8).map(x=>`
        <tr><td>${x.type==='sheet'?'Листовой':'Доска/брус'}</td><td>${x.material}</td><td>${x.units}</td>
        <td><span class="tag ${x.waste<15?'good':x.waste<30?'warn':'bad'}">${fmt(x.waste)}%</span></td>
        <td>${money(x.cost)}</td><td>${x.date}</td></tr>`).join('')}</tbody></table>`}
    </div>
    <div class="footer-note">Данные (материалы, остатки, история) сохраняются автоматически в этом чате и будут на месте, когда вы вернётесь.</div>
  `;
}

/* ============================= SHEET VIEW ============================= */
function viewSheet(){
  const f = state.sheetForm;
  const matOptions = state.materials.sheets.map(m=>`<option value="${m.id}" ${f.materialId===m.id?'selected':''}>${m.name}</option>`).join('');
  const sheetResiduals = state.residuals.filter(r=>r.kind==='sheet');
  const residualOptions = sheetResiduals.map(r=>`<option value="${r.id}" ${f.residualId===r.id?'selected':''}>${r.material} · ${Math.round(r.w)}×${Math.round(r.h)} мм</option>`).join('');
  return `
  <div class="pagehead">
    <div class="eyebrow">Раскрой</div>
    <h1>Раскрой листового материала</h1>
    <p>ЛДСП, МДФ, фанера и другие листовые материалы — гильотинный раскрой с учётом пропила.</p>
  </div>
  <div class="row">
    <div class="col" style="flex:0 0 380px;max-width:380px;">
      <div class="panel">
        <label class="field">Материал из библиотеки</label>
        <select id="sh-material"><option value="">— свой размер —</option>${matOptions}</select>
        ${sheetResiduals.length? `
        <label class="field">Или взять остаток со склада</label>
        <select id="sh-residual"><option value="">— не использовать —</option>${residualOptions}</select>` : ''}
        <div class="grid2">
          <div><label class="field">Ширина листа, мм</label><input type="number" id="sh-w" value="${f.width}"></div>
          <div><label class="field">Высота листа, мм</label><input type="number" id="sh-h" value="${f.height}"></div>
        </div>
        <div class="grid2">
          <div><label class="field">Толщина, мм</label><input type="number" id="sh-t" value="${f.thickness}"></div>
          <div><label class="field">Цена / лист, ₽</label><input type="number" id="sh-price" value="${f.price}"></div>
        </div>
        <label class="field">Ширина пропила (kerf), мм</label>
        <input type="number" id="sh-kerf" value="${f.kerf}">
      </div>
      <div class="panel">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <h3 style="font-size:14px;">Детали (${f.parts.reduce((a,p)=>a+(+p.qty||0),0)})</h3>
          <div style="display:flex;gap:6px;">
            <button class="btn sm" id="sh-import-csv">⇧ CSV</button>
            <button class="btn sm" id="sh-add-part">+ Добавить</button>
          </div>
        </div>
        <input type="file" id="sh-csv-file" accept=".csv" style="display:none;">
        <div style="font-size:11px;color:var(--text-dim2);margin-top:4px;">Формат CSV: название;ширина;высота;кол-во</div>
        <div style="margin-top:10px;">
        ${f.parts.map((p,i)=>`
          <div class="partcard" data-i="${i}">
            <div class="name-row">
              <input type="text" class="p-name" value="${p.name}" placeholder="Название детали">
              <label class="rotate-toggle"><input type="checkbox" class="p-rotate" ${p.rotate!==false?'checked':''}> разворот</label>
              <span class="btn sm danger p-del" style="cursor:pointer;">✕</span>
            </div>
            <div class="dims-row" style="grid-template-columns:repeat(3,1fr);">
              <div class="dim"><label>Ширина, мм</label><input type="number" class="p-w" value="${p.w}"></div>
              <div class="dim"><label>Высота, мм</label><input type="number" class="p-h" value="${p.h}"></div>
              <div class="dim"><label>Кол-во</label><input type="number" class="p-qty" value="${p.qty}"></div>
            </div>
          </div>`).join('')}
        </div>
        <button class="btn primary block" id="sh-calc" style="margin-top:16px;">▶ Рассчитать раскрой</button>
      </div>
    </div>
    <div class="col">
      ${state.sheetResult ? renderSheetResult() : `<div class="panel empty"><div class="icon">▤</div>Заполните параметры листа и детали слева, затем нажмите «Рассчитать раскрой».</div>`}
    </div>
  </div>`;
}

function renderSheetResult(){
  const r = state.sheetResult;
  const wcls = r.wastePercent<15?'good':r.wastePercent<30?'warn':'bad';
  const sv = state.sheetView;
  if(sv.activeSheet >= r.sheets.length) sv.activeSheet = 0;
  const sd = r.sheets[sv.activeSheet];
  return `
    ${r.hasErrors?`<div class="banner">⚠ Некоторые детали крупнее листа и не были размещены — уменьшите деталь или увеличьте лист.</div>`:''}
    <div class="kpis">
      <div class="kpi"><div class="label">Листов нужно</div><div class="value">${r.sheetsNeeded}</div></div>
      <div class="kpi"><div class="label">Отходы</div><div class="value ${wcls}">${fmt(r.wastePercent)}%</div></div>
      <div class="kpi"><div class="label">Площадь отхода</div><div class="value">${fmt(r.wasteAreaM2,2)} м²</div></div>
      <div class="kpi"><div class="label">Стоимость</div><div class="value">${money(r.cost)}</div></div>
      <div class="kpi"><div class="label">Деталей</div><div class="value">${r.partsCount}</div></div>
    </div>
    <div class="panel">
      <div class="toolbar">
        <div class="sheettabs">
          ${r.sheets.map((s,i)=>`<div class="sheettab ${i===sv.activeSheet?'active':''}" data-sheet-i="${i}">Лист ${s.index}/${r.sheets.length}</div>`).join('')}
        </div>
        <div class="spacer"></div>
        <button class="btn sm" id="sh-zoom-out">−</button>
        <button class="btn sm" id="sh-zoom-in">+</button>
        <button class="btn sm" id="sh-export-xlsx">⇩ Excel</button>
        <button class="btn sm" id="sh-export-pdf">⇩ PDF (все листы)</button>
        <button class="btn sm" id="sh-save-residual">📦 Остатки на склад</button>
        <button class="btn sm primary" id="sh-save-project">💾 Сохранить проект</button>
        ${state.sheetForm.residualId? `<button class="btn sm danger" id="sh-writeoff-residual">✓ Списать остаток</button>`:''}
      </div>
      <div class="canvaswrap"><canvas id="sh-canvas"></canvas></div>
    </div>
    <div class="panel">
      <h3 style="font-size:14px;">Спецификация резов</h3>
      <table style="margin-top:10px;">
        <thead><tr><th>Лист</th><th>Деталь</th><th>Размер</th><th>Позиция X,Y</th><th>Площадь</th><th>Поворот</th></tr></thead>
        <tbody>
        ${r.sheets.flatMap(s=>s.placements.map(p=>`
          <tr><td>#${s.index}</td><td>${p.name}</td><td>${Math.round(p.w)}×${Math.round(p.h)}</td>
          <td>${Math.round(p.x)}, ${Math.round(p.y)}</td><td>${fmt(p.w*p.h/1e6,3)} м²</td><td>${p.rotated?'⟳':'—'}</td></tr>`)).join('')}
        </tbody>
      </table>
    </div>
  `;
}

/* ============================= BOARD VIEW ============================= */
function viewBoard(){
  const f = state.boardForm;
  const matOptions = state.materials.boards.map(m=>`<option value="${m.id}" ${f.materialId===m.id?'selected':''}>${m.name}</option>`).join('');
  const boardResiduals = state.residuals.filter(r=>r.kind==='board');
  const residualOptions = boardResiduals.map(r=>`<option value="${r.id}" ${f.residualId===r.id?'selected':''}>${r.material} · ${Math.round(r.len)}×${Math.round(r.width||r.crossW||0)} мм</option>`).join('');
  return `
  <div class="pagehead">
    <div class="eyebrow">Раскрой</div>
    <h1>Раскрой доски / бруса</h1>
    <p>Раскрой доски по длине и распуск по ширине — сколько досок нужно и как их распилить.</p>
  </div>
  <div class="row">
    <div class="col" style="flex:0 0 380px;max-width:380px;">
      <div class="panel">
        <label class="field">Материал из библиотеки</label>
        <select id="bd-material"><option value="">— свой размер —</option>${matOptions}</select>
        ${boardResiduals.length? `
        <label class="field">Или взять остаток со склада</label>
        <select id="bd-residual"><option value="">— не использовать —</option>${residualOptions}</select>` : ''}
        <div class="grid2">
          <div><label class="field">Длина доски, мм</label><input type="number" id="bd-len" value="${f.length}"></div>
          <div><label class="field">Ширина доски, мм</label><input type="number" id="bd-cw" value="${f.crossW}"></div>
        </div>
        <div class="grid2">
          <div><label class="field">Толщина, мм</label><input type="number" id="bd-ch" value="${f.crossH}"></div>
          <div><label class="field">Цена / доска, ₽</label><input type="number" id="bd-price" value="${f.price}"></div>
        </div>
        <div class="grid2">
          <div><label class="field">Пропил, мм</label><input type="number" id="bd-kerf" value="${f.kerf}"></div>
          <div><label class="field">Припуск от края, мм</label><input type="number" id="bd-trim" value="${f.endTrim}"></div>
        </div>
      </div>
      <div class="panel">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <h3 style="font-size:14px;">Детали (${f.parts.reduce((a,p)=>a+(+p.qty||0),0)})</h3>
          <div style="display:flex;gap:6px;">
            <button class="btn sm" id="bd-import-csv">⇧ CSV</button>
            <button class="btn sm" id="bd-add-part">+ Добавить</button>
          </div>
        </div>
        <input type="file" id="bd-csv-file" accept=".csv" style="display:none;">
        <div style="font-size:11px;color:var(--text-dim2);margin-top:4px;">Формат CSV: название;длина;ширина;высота;кол-во;угол слева;угол справа</div>
        <div style="margin-top:10px;">
        ${f.parts.map((p,i)=>`
          <div class="partcard" data-i="${i}">
            <div class="name-row">
              <input type="text" class="p-name" value="${p.name}" placeholder="Название детали">
              <label class="rotate-toggle"><input type="checkbox" class="p-rotate" ${p.rotate?'checked':''}> разворот</label>
              <span class="btn sm danger p-del" style="cursor:pointer;">✕</span>
            </div>
            <div class="dims-row">
              <div class="dim"><label>Длина, мм</label><input type="number" class="p-len" value="${p.len}"></div>
              <div class="dim"><label>Ширина, мм</label><input type="number" class="p-width" value="${p.width!=null?p.width:f.crossW}"></div>
              <div class="dim"><label>Высота, мм</label><input type="number" class="p-height" value="${p.height!=null?p.height:f.crossH}"></div>
              <div class="dim"><label>Кол-во</label><input type="number" class="p-qty" value="${p.qty}"></div>
              <div class="dim"><label>Угол слева, °</label><input type="number" class="p-leftangle" value="${p.leftAngle!=null?p.leftAngle:90}" min="10" max="170"></div>
              <div class="dim"><label>Угол справа, °</label><input type="number" class="p-rightangle" value="${p.rightAngle!=null?p.rightAngle:90}" min="10" max="170"></div>
            </div>
          </div>`).join('')}
        </div>
        <div style="font-size:11px;color:var(--text-dim2);margin-top:2px;">«Разворот» позволяет поменять местами длину и ширину детали при раскладке — выключите для деталей с фиксированным направлением волокон. Углы реза по умолчанию 90° (прямой рез); измените, если торец детали пилится под углом — это отобразится на схеме.</div>
        <button class="btn primary block" id="bd-calc" style="margin-top:16px;">▶ Рассчитать раскрой</button>
      </div>
    </div>
    <div class="col">
      ${state.boardResult ? renderBoardResult() : `<div class="panel empty"><div class="icon">▥</div>Заполните параметры доски и детали слева, затем нажмите «Рассчитать раскрой».</div>`}
    </div>
  </div>`;
}

function renderBoardResult(){
  const r = state.boardResult;
  const wcls = r.wastePercent<15?'good':r.wastePercent<30?'warn':'bad';
  const bv = state.boardView;
  if(bv.activeBoard >= r.boards.length) bv.activeBoard = 0;
  const bd = r.boards[bv.activeBoard];
  const f = state.boardForm;
  return `
    ${r.hasErrors?`<div class="banner">⚠ Некоторые детали крупнее доски и не были размещены — уменьшите деталь или возьмите доску большего размера.</div>`:''}
    ${r.thicknessIssues?`<div class="banner">⚠ У одной или нескольких деталей высота больше толщины доски — такую деталь из этой заготовки не получить.</div>`:''}
    <div class="kpis">
      <div class="kpi"><div class="label">Досок нужно</div><div class="value">${r.boardsNeeded}</div></div>
      <div class="kpi"><div class="label">Отходы</div><div class="value ${wcls}">${fmt(r.wastePercent)}%</div></div>
      <div class="kpi"><div class="label">Площадь отхода</div><div class="value">${fmt(r.wasteAreaM2,2)} м²</div></div>
      <div class="kpi"><div class="label">Стоимость</div><div class="value">${money(r.cost)}</div></div>
      <div class="kpi"><div class="label">Деталей</div><div class="value">${r.partsCount}</div></div>
    </div>
    <div class="panel">
      <div class="toolbar">
        <div class="sheettabs">
          ${r.boards.map((b,i)=>`<div class="sheettab ${i===bv.activeBoard?'active':''}" data-board-i="${i}">Доска ${b.index}/${r.boards.length}</div>`).join('')}
        </div>
        <div class="spacer"></div>
        <button class="btn sm" id="bd-zoom-out">−</button>
        <button class="btn sm" id="bd-zoom-in">+</button>
        <button class="btn sm" id="bd-export-xlsx">⇩ Excel</button>
        <button class="btn sm" id="bd-export-pdf">⇩ PDF (все доски)</button>
        <button class="btn sm" id="bd-save-residual">📦 Остатки на склад</button>
        <button class="btn sm primary" id="bd-save-project">💾 Сохранить проект</button>
        ${state.boardForm.residualId? `<button class="btn sm danger" id="bd-writeoff-residual">✓ Списать остаток</button>`:''}
      </div>
      <div class="canvaswrap"><canvas id="bd-canvas"></canvas></div>
    </div>
    <div class="panel">
      <h3 style="font-size:14px;">Спецификация резов</h3>
      <table style="margin-top:10px;">
        <thead><tr><th>Доска</th><th>Деталь</th><th>Длина×Ширина</th><th>Высота</th><th>X, Y</th><th>Угол Л/П</th><th>Поворот</th></tr></thead>
        <tbody>
        ${r.boards.flatMap(b=>b.placements.map(p=>`
          <tr><td>#${b.index}</td><td>${p.name}</td><td>${Math.round(p.w)}×${Math.round(p.h)} мм</td><td>${p.height?Math.round(p.height)+' мм':'—'}</td><td>${Math.round(p.x)}, ${Math.round(p.y)}</td><td>${p.leftAngle!=null?Math.round(p.leftAngle):'—'}° / ${p.rightAngle!=null?Math.round(p.rightAngle):'—'}°</td><td>${p.rotated?'⟳':'—'}</td></tr>`)).join('')}
        </tbody>
      </table>
    </div>
  `;
}

/* ============================= LIBRARY VIEW ============================= */
function viewLibrary(){
  const lt = state.libraryTab;
  const list = lt==='sheets'?state.materials.sheets:state.materials.boards;
  return `
  <div class="pagehead">
    <div class="eyebrow">Управление</div>
    <h1>Библиотека материалов</h1>
    <p>Сохранённые материалы для быстрого выбора в раскрое.</p>
  </div>
  <div class="tabs2">
    <div class="t ${lt==='sheets'?'active':''}" data-libtab="sheets">Листы</div>
    <div class="t ${lt==='boards'?'active':''}" data-libtab="boards">Доска / брус</div>
  </div>
  <div class="panel">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
      <h3 style="font-size:14px;">${lt==='sheets'?'Листовые материалы':'Погонажные материалы'} (${list.length})</h3>
      <button class="btn primary sm" id="lib-add">+ Добавить материал</button>
    </div>
    ${list.length===0? `<div class="empty"><div class="icon">▧</div>Материалов пока нет — добавьте первый.</div>` :
    `<table><thead><tr>
      <th>Название</th>${lt==='sheets'?'<th>Размер</th><th>Толщина</th>':'<th>Длина</th><th>Сечение</th>'}<th>Цена</th><th></th>
     </tr></thead><tbody>
     ${list.map(m=>`<tr>
       <td style="font-family:Inter;">${m.name}</td>
       ${lt==='sheets'? `<td>${m.width}×${m.height} мм</td><td>${m.thickness} мм</td>` : `<td>${m.length} мм</td><td>${m.crossW}×${m.crossH} мм</td>`}
       <td>${money(m.price)}</td>
       <td style="white-space:nowrap;">
         <span class="btn sm" style="cursor:pointer;" data-lib-edit="${m.id}">Изменить</span>
         <span class="btn sm danger" style="cursor:pointer;" data-lib-del="${m.id}">Удалить</span>
       </td>
     </tr>`).join('')}
     </tbody></table>`}
  </div>
  ${state.libraryDraft ? renderLibraryDraft() : ''}
  `;
}

function renderLibraryDraft(){
  const d = state.libraryDraft;
  const isEdit = !!d.editId;
  return `
  <div class="panel" style="margin-top:14px;">
    <h3 style="font-size:14px;">${isEdit? 'Редактировать материал' : 'Новый материал'}</h3>
    <label class="field">Название</label>
    <input type="text" id="ld-name" value="${d.name||''}" placeholder="напр. Дуб 40×150">
    ${d.kind==='sheets' ? `
      <div class="grid2">
        <div><label class="field">Ширина, мм</label><input type="number" id="ld-width" value="${d.width||2750}"></div>
        <div><label class="field">Высота, мм</label><input type="number" id="ld-height" value="${d.height||1830}"></div>
      </div>
      <div class="grid2">
        <div><label class="field">Толщина, мм</label><input type="number" id="ld-thickness" value="${d.thickness||16}"></div>
        <div><label class="field">Цена / лист, ₽</label><input type="number" id="ld-price" value="${d.price||0}"></div>
      </div>
    ` : `
      <label class="field">Длина, мм</label><input type="number" id="ld-length" value="${d.length||6000}">
      <div class="grid2">
        <div><label class="field">Сечение Ш, мм</label><input type="number" id="ld-crossw" value="${d.crossW||100}"></div>
        <div><label class="field">Сечение В, мм</label><input type="number" id="ld-crossh" value="${d.crossH||50}"></div>
      </div>
      <label class="field">Цена / доска, ₽</label><input type="number" id="ld-price2" value="${d.price||0}">
    `}
    <div style="display:flex;gap:8px;margin-top:16px;">
      <button class="btn primary" id="ld-save">${isEdit? 'Сохранить изменения' : 'Сохранить'}</button>
      <button class="btn" id="ld-cancel">Отмена</button>
    </div>
  </div>`;
}

/* ============================= WAREHOUSE VIEW ============================= */
function viewWarehouse(){
  const wf = state.warehouseFilter;
  let list = state.residuals.slice().reverse();
  if(wf.type!=='all') list = list.filter(r=>r.kind===wf.type);
  if(wf.q) list = list.filter(r=>(r.material+' '+r.name).toLowerCase().includes(wf.q.toLowerCase()));
  const totalValue = state.residuals.reduce((a,r)=>a+(r.value||0),0);
  return `
  <div class="pagehead">
    <div class="eyebrow">Управление</div>
    <h1>Склад остатков</h1>
    <p>Пригодные обрезки автоматически предлагаются к сохранению после каждого раскроя.</p>
  </div>
  <div class="kpis">
    <div class="kpi"><div class="label">Позиций</div><div class="value">${state.residuals.length}</div></div>
    <div class="kpi"><div class="label">Оценочная стоимость</div><div class="value">${money(totalValue)}</div></div>
  </div>
  <div class="panel">
    <div class="toolbar">
      <input type="text" placeholder="Поиск по материалу..." id="wh-search" value="${wf.q}" style="max-width:240px;">
      <select id="wh-type" style="max-width:180px;">
        <option value="all" ${wf.type==='all'?'selected':''}>Все типы</option>
        <option value="sheet" ${wf.type==='sheet'?'selected':''}>Листовые</option>
        <option value="board" ${wf.type==='board'?'selected':''}>Доска/брус</option>
      </select>
    </div>
    ${list.length===0? `<div class="empty"><div class="icon">▨</div>Склад остатков пуст. Остатки появляются автоматически после раскроя листов или досок.</div>` :
    `<table><thead><tr><th>Материал</th><th>Тип</th><th>Размер</th><th>Источник</th><th>Дата</th><th>Оценка</th><th></th></tr></thead>
    <tbody>${list.map(r=>`
      <tr>
        <td>${r.material}</td>
        <td>${r.kind==='sheet'?'Лист':'Доска'}</td>
        <td>${r.kind==='sheet'?Math.round(r.w)+'×'+Math.round(r.h)+' мм':Math.round(r.len)+'×'+Math.round(r.width||0)+' мм'}</td>
        <td>${r.source}</td>
        <td>${r.date}</td>
        <td>${money(r.value||0)}</td>
        <td><span class="btn sm danger" style="cursor:pointer;" data-wh-del="${r.id}">Удалить</span></td>
      </tr>`).join('')}</tbody></table>`}
  </div>`;
}

/* ============================= CLIENTS VIEW ============================= */
function viewClients(){
  const list = state.clients;
  const totalRevenue = list.reduce((a,c)=>a+(c.revenue||0),0);
  return `
  <div class="pagehead">
    <div class="eyebrow">Управление</div>
    <h1>Клиенты</h1>
    <p>База заказчиков — пополняется автоматически при сохранении проекта с указанием клиента.</p>
  </div>
  <div class="kpis">
    <div class="kpi"><div class="label">Всего клиентов</div><div class="value">${list.length}</div></div>
    <div class="kpi"><div class="label">Оборот</div><div class="value">${money(totalRevenue)}</div></div>
  </div>
  <div class="panel">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
      <h3 style="font-size:14px;">Все клиенты</h3>
      <button class="btn primary sm" id="cl-add">+ Новый клиент</button>
    </div>
    ${list.length===0? `<div class="empty"><div class="icon">◐</div>Клиентов пока нет. Добавьте вручную или укажите клиента при сохранении проекта.</div>` :
    `<table><thead><tr><th>Имя</th><th>Телефон</th><th>Проектов</th><th>Оборот</th><th>С</th><th></th></tr></thead>
    <tbody>${list.map(c=>`
      <tr><td>${c.name}</td><td>${c.phone||'—'}</td><td>${c.projectsCount||0}</td><td>${money(c.revenue||0)}</td><td>${c.since}</td>
      <td><span class="btn sm danger" style="cursor:pointer;" data-cl-del="${c.id}">Удалить</span></td></tr>`).join('')}</tbody></table>`}
  </div>
  ${state.clientDraft ? `
  <div class="panel" style="margin-top:14px;">
    <h3 style="font-size:14px;">Новый клиент</h3>
    <label class="field">Имя / компания</label><input type="text" id="cl-name" value="${state.clientDraft.name||''}">
    <label class="field">Телефон</label><input type="text" id="cl-phone" value="${state.clientDraft.phone||''}">
    <div style="display:flex;gap:8px;margin-top:16px;">
      <button class="btn primary" id="cl-save">Сохранить</button>
      <button class="btn" id="cl-cancel">Отмена</button>
    </div>
  </div>` : ''}
  `;
}

/* ============================= PROJECTS VIEW ============================= */
function viewProjects(){
  const list = state.projects.slice().reverse();
  const totalCost = state.projects.reduce((a,p)=>a+p.cost,0);
  const avgWaste = state.projects.length? state.projects.reduce((a,p)=>a+p.waste,0)/state.projects.length : 0;
  return `
  <div class="pagehead">
    <div class="eyebrow">Управление</div>
    <h1>Проекты</h1>
    <p>Сохранённые расчёты раскроя — можно открыть заново и посмотреть карту раскроя.</p>
  </div>
  <div class="kpis">
    <div class="kpi"><div class="label">Всего проектов</div><div class="value">${state.projects.length}</div></div>
    <div class="kpi"><div class="label">Средний отход</div><div class="value ${avgWaste<15?'good':avgWaste<30?'warn':'bad'}">${state.projects.length?fmt(avgWaste)+'%':'—'}</div></div>
    <div class="kpi"><div class="label">Общая стоимость</div><div class="value">${money(totalCost)}</div></div>
  </div>
  <div class="panel">
    ${list.length===0? `<div class="empty"><div class="icon">▣</div>Проектов пока нет. Нажмите «Сохранить проект» после расчёта раскроя.</div>` :
    `<table><thead><tr><th>Проект</th><th>Материал</th><th>Клиент</th><th>Тип</th><th>Единиц</th><th>Отход</th><th>Стоимость</th><th>Дата</th><th></th></tr></thead>
    <tbody>${list.map(p=>`
      <tr>
        <td style="font-family:Inter;">${p.name}</td><td>${p.material}</td><td>${p.client||'—'}</td>
        <td><span class="tag ${p.kind==='sheet'?'good':'warn'}">${p.kind==='sheet'?'Листовой':'Доска/брус'}</span></td>
        <td>${p.units}</td>
        <td><span class="tag ${p.waste<15?'good':p.waste<30?'warn':'bad'}">${fmt(p.waste)}%</span></td>
        <td>${money(p.cost)}</td><td>${p.date}</td>
        <td style="white-space:nowrap;">
          <span class="btn sm" style="cursor:pointer;" data-proj-open="${p.id}">Открыть</span>
          <span class="btn sm danger" style="cursor:pointer;" data-proj-del="${p.id}">✕</span>
        </td>
      </tr>`).join('')}</tbody></table>`}
  </div>
  `;
}

/* ============================= EVENT HANDLERS ============================= */
function attachHandlers(){
  document.querySelectorAll('[data-goto]').forEach(el=>{
    el.onclick = ()=>{ state.tab = el.getAttribute('data-goto'); render(); };
  });

  if(state.tab==='sheet') attachSheetHandlers();
  if(state.tab==='board') attachBoardHandlers();
  if(state.tab==='library') attachLibraryHandlers();
  if(state.tab==='warehouse') attachWarehouseHandlers();
  if(state.tab==='clients') attachClientsHandlers();
  if(state.tab==='projects') attachProjectsHandlers();
}

/* ============================= CLIENTS / PROJECTS HANDLERS ============================= */
function attachClientsHandlers(){
  document.getElementById('cl-add').onclick = ()=>{ state.clientDraft = {}; render(); };
  document.querySelectorAll('[data-cl-del]').forEach(el=>{
    el.onclick = ()=>{
      const id = el.getAttribute('data-cl-del');
      state.clients = state.clients.filter(c=>c.id!==id);
      persistClients(); render();
    };
  });
  if(state.clientDraft){
    document.getElementById('cl-name').onchange = e=>state.clientDraft.name=e.target.value;
    document.getElementById('cl-phone').onchange = e=>state.clientDraft.phone=e.target.value;
    document.getElementById('cl-cancel').onclick = ()=>{ state.clientDraft=null; render(); };
    document.getElementById('cl-save').onclick = ()=>{
      if(!state.clientDraft.name){ alert('Укажите имя клиента'); return; }
      state.clients.push({ id:uid(), name:state.clientDraft.name, phone:state.clientDraft.phone||'', projectsCount:0, revenue:0, since:new Date().toLocaleDateString('ru-RU') });
      persistClients();
      state.clientDraft=null;
      render();
    };
  }
}

function findOrCreateClient(name){
  if(!name) return null;
  let c = state.clients.find(x=>x.name.toLowerCase()===name.toLowerCase());
  if(!c){
    c = { id:uid(), name, phone:'', projectsCount:0, revenue:0, since:new Date().toLocaleDateString('ru-RU') };
    state.clients.push(c);
  }
  return c;
}

function attachProjectsHandlers(){
  document.querySelectorAll('[data-proj-open]').forEach(el=>{
    el.onclick = ()=>{
      const p = state.projects.find(x=>x.id===el.getAttribute('data-proj-open'));
      if(!p) return;
      if(p.kind==='sheet'){
        state.sheetForm = clone(p.form);
        state.sheetResult = clone(p.result);
        state.sheetView = {activeSheet:0, zoom:1};
        state.tab = 'sheet';
      } else {
        if(p.result.boards && p.result.boards[0] && p.result.boards[0].cuts){
          alert('Этот проект сохранён в старом формате раскроя досок (до появления распуска по ширине). Пересчитайте раскрой заново с текущими параметрами и пересохраните проект.');
          state.tab = 'board';
          render();
          return;
        }
        state.boardForm = clone(p.form);
        state.boardResult = clone(p.result);
        state.boardView = {activeBoard:0, zoom:1};
        state.tab = 'board';
      }
      render();
    };
  });
  document.querySelectorAll('[data-proj-del]').forEach(el=>{
    el.onclick = ()=>{
      state.projects = state.projects.filter(p=>p.id!==el.getAttribute('data-proj-del'));
      persistProjects(); render();
    };
  });
}

function attachSheetHandlers(){
  const f = state.sheetForm;
  const byId = id=>document.getElementById(id);

  byId('sh-material').onchange = e=>{
    const m = state.materials.sheets.find(x=>x.id===e.target.value);
    if(m){ f.materialId=m.id; f.residualId=null; f.width=m.width; f.height=m.height; f.thickness=m.thickness; f.price=m.price; }
    else f.materialId=null;
    render();
  };
  if(byId('sh-residual')) byId('sh-residual').onchange = e=>{
    const r = state.residuals.find(x=>x.id===e.target.value);
    if(r){ f.residualId=r.id; f.materialId=null; f.width=r.w; f.height=r.h; f.price=0; }
    else f.residualId=null;
    render();
  };
  byId('sh-w').onchange = e=>{ f.width=+e.target.value; };
  byId('sh-h').onchange = e=>{ f.height=+e.target.value; };
  byId('sh-t').onchange = e=>{ f.thickness=+e.target.value; };
  byId('sh-price').onchange = e=>{ f.price=+e.target.value; };
  byId('sh-kerf').onchange = e=>{ f.kerf=+e.target.value; };

  byId('sh-add-part').onclick = ()=>{ f.parts.push({id:uid(),name:'Деталь',w:300,h:300,qty:1,rotate:true}); render(); };
  byId('sh-import-csv').onclick = ()=> byId('sh-csv-file').click();
  byId('sh-csv-file').onchange = e=>{
    const file = e.target.files[0]; if(!file) return;
    const reader = new FileReader();
    reader.onload = ()=>{
      const rows = parseCsv(reader.result);
      const imported = rows.map(cols=>({
        id:uid(), name:cols[0]||'Деталь', w:+cols[1]||0, h:+cols[2]||0, qty:+cols[3]||1, rotate:true
      })).filter(p=>p.w>0 && p.h>0);
      if(imported.length===0){ alert('Не удалось распознать ни одной строки. Проверьте формат: название;ширина;высота;кол-во'); return; }
      f.parts = f.parts.concat(imported);
      render();
    };
    reader.readAsText(file, 'utf-8');
  };
  document.querySelectorAll('#main .partcard').forEach(row=>{
    const i = +row.getAttribute('data-i');
    row.querySelector('.p-name').onchange = e=>f.parts[i].name=e.target.value;
    row.querySelector('.p-w').onchange = e=>f.parts[i].w=+e.target.value;
    row.querySelector('.p-h').onchange = e=>f.parts[i].h=+e.target.value;
    row.querySelector('.p-qty').onchange = e=>f.parts[i].qty=+e.target.value;
    row.querySelector('.p-rotate').onchange = e=>f.parts[i].rotate=e.target.checked;
    row.querySelector('.p-del').onclick = ()=>{ f.parts.splice(i,1); render(); };
  });

  byId('sh-calc').onclick = ()=>{
    const result = packSheets(+f.width,+f.height,+f.kerf,+f.price,f.parts);
    state.sheetResult = result;
    state.sheetView = {activeSheet:0, zoom:1};
    const matName = state.materials.sheets.find(m=>m.id===f.materialId)?.name || (f.width+'×'+f.height+' мм');
    state.history.push({type:'sheet', material:matName, units:result.sheetsNeeded+' л.', waste:result.wastePercent, cost:result.cost, date:new Date().toLocaleDateString('ru-RU')});
    if(state.history.length>50) state.history.shift();
    persistHistory();
    render();
  };

  if(state.sheetResult){
    document.querySelectorAll('[data-sheet-i]').forEach(el=>{
      el.onclick = ()=>{ state.sheetView.activeSheet = +el.getAttribute('data-sheet-i'); render(); };
    });
    byId('sh-zoom-in').onclick = ()=>{ state.sheetView.zoom = Math.min(3, state.sheetView.zoom+0.25); render(); };
    byId('sh-zoom-out').onclick = ()=>{ state.sheetView.zoom = Math.max(0.4, state.sheetView.zoom-0.25); render(); };
    byId('sh-export-pdf').onclick = ()=> exportPdf('sheet');
    byId('sh-export-xlsx').onclick = ()=> exportSheetXlsx();
    byId('sh-save-residual').onclick = ()=> saveSheetResiduals();
    byId('sh-save-project').onclick = ()=> saveSheetProject();
    if(byId('sh-writeoff-residual')) byId('sh-writeoff-residual').onclick = ()=> writeOffResidual(f.residualId, 'sh');

    const canvas = byId('sh-canvas');
    const sd = state.sheetResult.sheets[state.sheetView.activeSheet];
    drawSheetMap(canvas, +f.width, +f.height, sd, state.sheetView.zoom);
  }
}

function attachBoardHandlers(){
  const f = state.boardForm;
  const byId = id=>document.getElementById(id);

  byId('bd-material').onchange = e=>{
    const m = state.materials.boards.find(x=>x.id===e.target.value);
    if(m){ f.materialId=m.id; f.residualId=null; f.length=m.length; f.crossW=m.crossW; f.crossH=m.crossH; f.price=m.price; }
    else f.materialId=null;
    render();
  };
  if(byId('bd-residual')) byId('bd-residual').onchange = e=>{
    const r = state.residuals.find(x=>x.id===e.target.value);
    if(r){ f.residualId=r.id; f.materialId=null; f.length=r.len; f.crossW=r.width||f.crossW; f.price=0; }
    else f.residualId=null;
    render();
  };
  byId('bd-len').onchange = e=>{ f.length=+e.target.value; };
  byId('bd-cw').onchange = e=>{ f.crossW=+e.target.value; };
  byId('bd-ch').onchange = e=>{ f.crossH=+e.target.value; };
  byId('bd-kerf').onchange = e=>{ f.kerf=+e.target.value; };
  byId('bd-trim').onchange = e=>{ f.endTrim=+e.target.value; };
  byId('bd-price').onchange = e=>{ f.price=+e.target.value; };

  byId('bd-add-part').onclick = ()=>{ f.parts.push({id:uid(),name:'Деталь',len:1000,width:f.crossW,height:f.crossH,qty:1,rotate:false,leftAngle:90,rightAngle:90}); render(); };
  byId('bd-import-csv').onclick = ()=> byId('bd-csv-file').click();
  byId('bd-csv-file').onchange = e=>{
    const file = e.target.files[0]; if(!file) return;
    const reader = new FileReader();
    reader.onload = ()=>{
      const rows = parseCsv(reader.result);
      const imported = rows.map(cols=>({
        id:uid(), name:cols[0]||'Деталь', len:+cols[1]||0,
        width: cols.length>=5 ? (+cols[2]||f.crossW) : f.crossW,
        height: cols.length>=5 ? (+cols[3]||f.crossH) : f.crossH,
        qty: +cols[cols.length>=5?4:2]||1,
        rotate:false,
        leftAngle: cols.length>=7 ? Math.min(170,Math.max(10,+cols[5]||90)) : 90,
        rightAngle: cols.length>=7 ? Math.min(170,Math.max(10,+cols[6]||90)) : 90
      })).filter(p=>p.len>0);
      if(imported.length===0){ alert('Не удалось распознать ни одной строки. Проверьте формат: название;длина;ширина;высота;кол-во'); return; }
      f.parts = f.parts.concat(imported);
      render();
    };
    reader.readAsText(file, 'utf-8');
  };
  document.querySelectorAll('#main .partcard').forEach(row=>{
    const i = +row.getAttribute('data-i');
    row.querySelector('.p-name').onchange = e=>f.parts[i].name=e.target.value;
    row.querySelector('.p-len').onchange = e=>f.parts[i].len=+e.target.value;
    row.querySelector('.p-width').onchange = e=>f.parts[i].width=+e.target.value;
    row.querySelector('.p-height').onchange = e=>f.parts[i].height=+e.target.value;
    row.querySelector('.p-leftangle').onchange = e=>f.parts[i].leftAngle=Math.min(170,Math.max(10,+e.target.value||90));
    row.querySelector('.p-rightangle').onchange = e=>f.parts[i].rightAngle=Math.min(170,Math.max(10,+e.target.value||90));
    row.querySelector('.p-qty').onchange = e=>f.parts[i].qty=+e.target.value;
    row.querySelector('.p-rotate').onchange = e=>f.parts[i].rotate=e.target.checked;
    row.querySelector('.p-del').onclick = ()=>{ f.parts.splice(i,1); render(); };
  });

  byId('bd-calc').onclick = ()=>{
    const result = packBoards(+f.length,+f.crossW,+f.kerf,+f.endTrim,+f.price,f.parts,+f.crossH);
    state.boardResult = result;
    state.boardView = {activeBoard:0, zoom:1};
    const matName = state.materials.boards.find(m=>m.id===f.materialId)?.name || (f.length+'×'+f.crossW+' мм');
    state.history.push({type:'board', material:matName, units:result.boardsNeeded+' шт.', waste:result.wastePercent, cost:result.cost, date:new Date().toLocaleDateString('ru-RU')});
    if(state.history.length>50) state.history.shift();
    persistHistory();
    render();
  };

  if(state.boardResult){
    document.querySelectorAll('[data-board-i]').forEach(el=>{
      el.onclick = ()=>{ state.boardView.activeBoard = +el.getAttribute('data-board-i'); render(); };
    });
    byId('bd-zoom-in').onclick = ()=>{ state.boardView.zoom = Math.min(3, state.boardView.zoom+0.25); render(); };
    byId('bd-zoom-out').onclick = ()=>{ state.boardView.zoom = Math.max(0.4, state.boardView.zoom-0.25); render(); };
    byId('bd-export-pdf').onclick = ()=> exportPdf('board');
    byId('bd-export-xlsx').onclick = ()=> exportBoardXlsx();
    byId('bd-save-residual').onclick = ()=> saveBoardResiduals();
    byId('bd-save-project').onclick = ()=> saveBoardProject();
    if(byId('bd-writeoff-residual')) byId('bd-writeoff-residual').onclick = ()=> writeOffResidual(f.residualId, 'bd');

    const canvas = byId('bd-canvas');
    const bd = state.boardResult.boards[state.boardView.activeBoard];
    drawSheetMap(canvas, +f.length, +f.crossW, bd, state.boardView.zoom);
  }
}

function attachLibraryHandlers(){
  document.querySelectorAll('[data-libtab]').forEach(el=>{
    el.onclick = ()=>{ state.libraryTab = el.getAttribute('data-libtab'); state.libraryDraft=null; render(); };
  });
  document.getElementById('lib-add').onclick = ()=>{
    state.libraryDraft = { kind: state.libraryTab };
    render();
  };
  document.querySelectorAll('[data-lib-edit]').forEach(el=>{
    el.onclick = ()=>{
      const id = el.getAttribute('data-lib-edit');
      const list = state.libraryTab==='sheets' ? state.materials.sheets : state.materials.boards;
      const m = list.find(x=>x.id===id);
      if(!m) return;
      state.libraryDraft = Object.assign({ kind: state.libraryTab, editId: id }, m);
      render();
    };
  });
  document.querySelectorAll('[data-lib-del]').forEach(el=>{
    el.onclick = ()=>{
      const id = el.getAttribute('data-lib-del');
      if(state.libraryTab==='sheets') state.materials.sheets = state.materials.sheets.filter(m=>m.id!==id);
      else state.materials.boards = state.materials.boards.filter(m=>m.id!==id);
      persistMaterials(); render();
    };
  });
  if(state.libraryDraft){
    const d = state.libraryDraft;
    document.getElementById('ld-name').onchange = e=>d.name=e.target.value;
    if(d.kind==='sheets'){
      document.getElementById('ld-width').onchange = e=>d.width=+e.target.value;
      document.getElementById('ld-height').onchange = e=>d.height=+e.target.value;
      document.getElementById('ld-thickness').onchange = e=>d.thickness=+e.target.value;
      document.getElementById('ld-price').onchange = e=>d.price=+e.target.value;
    } else {
      document.getElementById('ld-length').onchange = e=>d.length=+e.target.value;
      document.getElementById('ld-crossw').onchange = e=>d.crossW=+e.target.value;
      document.getElementById('ld-crossh').onchange = e=>d.crossH=+e.target.value;
      document.getElementById('ld-price2').onchange = e=>d.price=+e.target.value;
    }
    document.getElementById('ld-cancel').onclick = ()=>{ state.libraryDraft=null; render(); };
    document.getElementById('ld-save').onclick = ()=>{
      if(!d.name){ alert('Укажите название материала'); return; }
      if(d.editId){
        const list = d.kind==='sheets' ? state.materials.sheets : state.materials.boards;
        const m = list.find(x=>x.id===d.editId);
        if(m){
          m.name = d.name;
          if(d.kind==='sheets'){ m.width=d.width||2750; m.height=d.height||1830; m.thickness=d.thickness||16; m.price=d.price||0; }
          else { m.length=d.length||6000; m.crossW=d.crossW||100; m.crossH=d.crossH||50; m.price=d.price||0; }
        }
      } else {
        const item = { id: uid(), name:d.name };
        if(d.kind==='sheets'){ item.width=d.width||2750; item.height=d.height||1830; item.thickness=d.thickness||16; item.price=d.price||0; state.materials.sheets.push(item); }
        else { item.length=d.length||6000; item.crossW=d.crossW||100; item.crossH=d.crossH||50; item.price=d.price||0; state.materials.boards.push(item); }
      }
      persistMaterials();
      state.libraryDraft=null;
      render();
    };
  }
}

function attachWarehouseHandlers(){
  document.getElementById('wh-search').oninput = e=>{ state.warehouseFilter.q = e.target.value; render(); };
  document.getElementById('wh-type').onchange = e=>{ state.warehouseFilter.type = e.target.value; render(); };
  document.querySelectorAll('[data-wh-del]').forEach(el=>{
    el.onclick = ()=>{
      const id = el.getAttribute('data-wh-del');
      state.residuals = state.residuals.filter(r=>r.id!==id);
      persistResiduals(); render();
    };
  });
}

/* ============================= RESIDUALS ============================= */
function saveSheetResiduals(){
  const r = state.sheetResult;
  const f = state.sheetForm;
  const matName = state.materials.sheets.find(m=>m.id===f.materialId)?.name || (f.width+'×'+f.height+' мм');
  const pricePerArea = (+f.price||0) / (f.width*f.height);
  let added = 0;
  r.sheets.forEach(s=>{
    s.free.forEach(fr=>{
      if(fr.w>=150 && fr.h>=150){
        state.residuals.push({
          id:uid(), kind:'sheet', material:matName, name:'Обрезок',
          w:fr.w, h:fr.h, source:'Раскрой листов', date:new Date().toLocaleDateString('ru-RU'),
          value: Math.round(fr.w*fr.h*pricePerArea)
        });
        added++;
      }
    });
  });
  persistResiduals();
  alert(added>0? `Сохранено остатков: ${added}` : 'Крупных остатков (от 150×150 мм) не найдено.');
  render();
}

function saveBoardResiduals(){
  const r = state.boardResult;
  const f = state.boardForm;
  const matName = state.materials.boards.find(m=>m.id===f.materialId)?.name || (f.length+'×'+f.crossW+' мм');
  const pricePerArea = (+f.price||0) / (f.length*f.crossW);
  let added = 0;
  r.boards.forEach(b=>{
    b.free.forEach(fr=>{
      if(fr.w>=150 && fr.h>=100){
        state.residuals.push({
          id:uid(), kind:'board', material:matName, name:'Обрезок',
          len:fr.w, width:fr.h, thickness:+f.crossH, source:'Раскрой доски/бруса', date:new Date().toLocaleDateString('ru-RU'),
          value: Math.round(fr.w*fr.h*pricePerArea)
        });
        added++;
      }
    });
  });
  persistResiduals();
  alert(added>0? `Сохранено остатков: ${added}` : 'Крупных остатков (от 150×100 мм) не найдено.');
  render();
}

/* ============================= SAVE PROJECT ============================= */
function saveSheetProject(){
  const name = prompt('Название проекта', 'Раскрой от ' + new Date().toLocaleDateString('ru-RU'));
  if(name===null) return;
  const clientName = prompt('Клиент (необязательно, оставьте пустым если для себя)', '');
  const f = state.sheetForm, r = state.sheetResult;
  const matName = state.materials.sheets.find(m=>m.id===f.materialId)?.name || (f.width+'×'+f.height+' мм');
  const project = {
    id: uid(), kind:'sheet', name: name||'Раскрой листов', client: clientName||'',
    material: matName, units: r.sheetsNeeded+' л.', waste: r.wastePercent, cost: r.cost,
    date: new Date().toLocaleDateString('ru-RU'),
    form: clone(f), result: clone(r)
  };
  state.projects.push(project);
  persistProjects();
  if(clientName){
    const c = findOrCreateClient(clientName);
    c.projectsCount = (c.projectsCount||0)+1;
    c.revenue = (c.revenue||0)+r.cost;
    persistClients();
  }
  alert('Проект сохранён: '+project.name);
  render();
}
function saveBoardProject(){
  const name = prompt('Название проекта', 'Раскрой от ' + new Date().toLocaleDateString('ru-RU'));
  if(name===null) return;
  const clientName = prompt('Клиент (необязательно, оставьте пустым если для себя)', '');
  const f = state.boardForm, r = state.boardResult;
  const matName = state.materials.boards.find(m=>m.id===f.materialId)?.name || (f.length+' мм');
  const project = {
    id: uid(), kind:'board', name: name||'Раскрой доски', client: clientName||'',
    material: matName, units: r.boardsNeeded+' шт.', waste: r.wastePercent, cost: r.cost,
    date: new Date().toLocaleDateString('ru-RU'),
    form: clone(f), result: clone(r)
  };
  state.projects.push(project);
  persistProjects();
  if(clientName){
    const c = findOrCreateClient(clientName);
    c.projectsCount = (c.projectsCount||0)+1;
    c.revenue = (c.revenue||0)+r.cost;
    persistClients();
  }
  alert('Проект сохранён: '+project.name);
  render();
}

/* ============================= CSV IMPORT / RESIDUAL WRITE-OFF ============================= */
function parseCsv(text){
  const lines = text.split(/\r?\n/).map(l=>l.trim()).filter(Boolean);
  return lines.map(line=>{
    const sep = line.includes(';') ? ';' : (line.includes('\t') ? '\t' : ',');
    return line.split(sep).map(c=>c.trim());
  }).filter(cols=>{
    // drop header rows where numeric columns aren't numbers
    return cols.length>=2 && cols.slice(1).some(c=>!isNaN(parseFloat(c)));
  });
}
function writeOffResidual(residualId, prefix){
  if(!residualId) return;
  if(!confirm('Списать этот остаток со склада? Это действие нельзя отменить.')) return;
  state.residuals = state.residuals.filter(r=>r.id!==residualId);
  persistResiduals();
  if(prefix==='sh') state.sheetForm.residualId = null;
  else state.boardForm.residualId = null;
  render();
}

/* ============================= EXCEL EXPORT (SheetJS) ============================= */
function exportSheetXlsx(){
  if(!window.XLSX){ alert('Библиотека Excel ещё не загрузилась (нужен интернет при первом использовании). Подождите секунду и попробуйте ещё раз.'); return; }
  const r = state.sheetResult, f = state.sheetForm;
  const matName = state.materials.sheets.find(m=>m.id===f.materialId)?.name || (f.width+'×'+f.height+' мм');
  const rows = [['Лист','Деталь','Ширина, мм','Высота, мм','X, мм','Y, мм','Площадь, м²','Поворот']];
  r.sheets.forEach(s=>s.placements.forEach(p=>{
    rows.push([s.index,p.name,Math.round(p.w),Math.round(p.h),Math.round(p.x),Math.round(p.y),+(p.w*p.h/1e6).toFixed(3),p.rotated?'да':'нет']);
  }));
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [{wch:6},{wch:24},{wch:11},{wch:11},{wch:8},{wch:8},{wch:11},{wch:9}];
  const summary = [
    ['CutSmart — раскрой листового материала'],[],
    ['Материал', matName],
    ['Пропил, мм', +f.kerf],
    ['Листов нужно', r.sheetsNeeded],
    ['Отход, %', +r.wastePercent.toFixed(1)],
    ['Площадь отхода, м²', +r.wasteAreaM2.toFixed(2)],
    ['Стоимость, ₽', r.cost],
    ['Деталей', r.partsCount],
    ['Дата', new Date().toLocaleDateString('ru-RU')]
  ];
  const ws2 = XLSX.utils.aoa_to_sheet(summary);
  ws2['!cols'] = [{wch:22},{wch:32}];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws2, 'Сводка');
  XLSX.utils.book_append_sheet(wb, ws, 'Спецификация');
  XLSX.writeFile(wb, 'cutsmart-raskroy-listov.xlsx');
}
function exportBoardXlsx(){
  if(!window.XLSX){ alert('Библиотека Excel ещё не загрузилась (нужен интернет при первом использовании). Подождите секунду и попробуйте ещё раз.'); return; }
  const r = state.boardResult, f = state.boardForm;
  const matName = state.materials.boards.find(m=>m.id===f.materialId)?.name || (f.length+'×'+f.crossW+' мм');
  const rows = [['Доска','Деталь','Длина, мм','Ширина, мм','Высота, мм','X, мм','Y, мм','Угол слева','Угол справа','Поворот']];
  r.boards.forEach(b=>b.placements.forEach(p=>{
    rows.push([b.index,p.name,Math.round(p.w),Math.round(p.h),p.height?Math.round(p.height):'',Math.round(p.x),Math.round(p.y),p.leftAngle!=null?Math.round(p.leftAngle):'',p.rightAngle!=null?Math.round(p.rightAngle):'',p.rotated?'да':'нет']);
  }));
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [{wch:7},{wch:20},{wch:10},{wch:10},{wch:10},{wch:8},{wch:8},{wch:10},{wch:11},{wch:9}];
  const summary = [
    ['CutSmart — раскрой доски / бруса'],[],
    ['Материал', matName],
    ['Пропил, мм', +f.kerf],
    ['Досок нужно', r.boardsNeeded],
    ['Отход, %', +r.wastePercent.toFixed(1)],
    ['Площадь отхода, м²', +r.wasteAreaM2.toFixed(2)],
    ['Стоимость, ₽', r.cost],
    ['Деталей', r.partsCount],
    ['Дата', new Date().toLocaleDateString('ru-RU')]
  ];
  const ws2 = XLSX.utils.aoa_to_sheet(summary);
  ws2['!cols'] = [{wch:22},{wch:32}];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws2, 'Сводка');
  XLSX.utils.book_append_sheet(wb, ws, 'Спецификация');
  XLSX.writeFile(wb, 'cutsmart-raskroy-doski.xlsx');
}

/* ============================= PDF EXPORT (jsPDF, rendered from canvas pages —
   guarantees correct Cyrillic text and pixel-perfect diagrams, independent of the
   browser's print dialog) ============================= */
const PDF_PX_MM = 6; // ~150dpi equivalent, good balance of sharpness vs file size
const PDF_PAGE_W_MM = 297, PDF_PAGE_H_MM = 210; // A4 landscape

function pdfCanvas(){
  const c = document.createElement('canvas');
  c.width = Math.round(PDF_PAGE_W_MM*PDF_PX_MM);
  c.height = Math.round(PDF_PAGE_H_MM*PDF_PX_MM);
  return c;
}
function drawPdfCoverPage(ctx, kind, r, f, matName, dateStr){
  const W=ctx.canvas.width, H=ctx.canvas.height, MM=PDF_PX_MM;
  ctx.fillStyle='#ffffff'; ctx.fillRect(0,0,W,H);
  ctx.fillStyle='#ff7a1a'; ctx.fillRect(0,0,W,14*MM);
  ctx.fillStyle='#ffffff'; ctx.textBaseline='middle'; ctx.textAlign='left';
  ctx.font=`800 ${6*MM}px Sora, sans-serif`;
  ctx.fillText('CutSmart', 10*MM, 7*MM);
  ctx.font=`600 ${3.4*MM}px Sora, sans-serif`;
  ctx.fillText(kind==='sheet' ? 'Раскрой листового материала' : 'Раскрой доски / бруса', 52*MM, 7*MM);

  ctx.fillStyle='#111'; ctx.textAlign='left'; ctx.textBaseline='alphabetic';
  let y = 26*MM;
  ctx.font=`${3.6*MM}px Inter, sans-serif`;
  [['Материал', matName],['Дата', dateStr],['Пропил', f.kerf+' мм']].forEach(row=>{
    ctx.fillStyle='#888'; ctx.fillText(row[0]+':', 10*MM, y);
    ctx.fillStyle='#111'; ctx.fillText(String(row[1]), 32*MM, y);
    y += 7*MM;
  });
  y += 6*MM;

  const kpis = kind==='sheet' ? [
    ['Листов нужно', String(r.sheetsNeeded)],
    ['Отход', fmt(r.wastePercent)+'%'],
    ['Площадь отхода', fmt(r.wasteAreaM2,2)+' м²'],
    ['Стоимость', money(r.cost)],
    ['Деталей', String(r.partsCount)]
  ] : [
    ['Досок нужно', String(r.boardsNeeded)],
    ['Отход', fmt(r.wastePercent)+'%'],
    ['Площадь отхода', fmt(r.wasteAreaM2,2)+' м²'],
    ['Стоимость', money(r.cost)],
    ['Деталей', String(r.partsCount)]
  ];
  const cardW=48*MM, cardH=26*MM, gap=6*MM;
  kpis.forEach((k,i)=>{
    const x = 10*MM + i*(cardW+gap);
    ctx.strokeStyle='#ddd'; ctx.lineWidth=1; ctx.strokeRect(x,y,cardW,cardH);
    ctx.fillStyle='#888'; ctx.font=`${2.5*MM}px Inter`; ctx.fillText(k[0], x+4*MM, y+8*MM);
    ctx.fillStyle='#111'; ctx.font=`700 ${5*MM}px 'IBM Plex Mono', monospace`; ctx.fillText(k[1], x+4*MM, y+19*MM);
  });

  ctx.fillStyle='#aaa'; ctx.font=`${2.3*MM}px Inter`; ctx.textAlign='center';
  ctx.fillText('CutSmart · документ сформирован автоматически', W/2, H-6*MM);
}
function drawPdfDiagramPage(ctx, title, subtitle, diagramCanvas){
  const W=ctx.canvas.width, H=ctx.canvas.height, MM=PDF_PX_MM;
  ctx.fillStyle='#ffffff'; ctx.fillRect(0,0,W,H);
  ctx.fillStyle='#111'; ctx.textAlign='left'; ctx.textBaseline='alphabetic';
  ctx.font=`700 ${4.6*MM}px Sora, sans-serif`;
  ctx.fillText(title, 10*MM, 12*MM);
  if(subtitle){ ctx.fillStyle='#888'; ctx.font=`${3*MM}px Inter`; ctx.fillText(subtitle, 10*MM, 18*MM); }

  const areaX=10*MM, areaY=23*MM, areaW=W-20*MM, areaH=H-33*MM;
  const s = Math.min(areaW/diagramCanvas.width, areaH/diagramCanvas.height);
  const dw = diagramCanvas.width*s, dh = diagramCanvas.height*s;
  const dx = areaX+(areaW-dw)/2, dy = areaY+(areaH-dh)/2;
  ctx.strokeStyle='#eee'; ctx.strokeRect(dx-1,dy-1,dw+2,dh+2);
  ctx.drawImage(diagramCanvas, dx, dy, dw, dh);

  ctx.fillStyle='#aaa'; ctx.font=`${2.3*MM}px Inter`; ctx.textAlign='center';
  ctx.fillText('CutSmart', W/2, H-6*MM);
}
function buildPdfTablePages(kind, r){
  const MM = PDF_PX_MM;
  const marginX = 10*MM, marginTop = 22*MM, headerH = 8*MM, rowH = 6.4*MM, footerReserve = 12*MM;
  const usableH = PDF_PAGE_H_MM*MM - marginTop - headerH - footerReserve;
  const rowsPerPage = Math.max(6, Math.floor(usableH/rowH));

  let cols, rows;
  if(kind==='sheet'){
    cols = [['№ листа',16],['Деталь',60],['Размер, мм',28],['X, мм',18],['Y, мм',18],['Поворот',18]];
    rows = r.sheets.flatMap(s=>s.placements.filter(p=>!p.error).map(p=>[String(s.index), p.name, Math.round(p.w)+'×'+Math.round(p.h), String(Math.round(p.x)), String(Math.round(p.y)), p.rotated?'да':'нет']));
  } else {
    cols = [['№ доски',16],['Деталь',46],['Длина×Ширина, мм',30],['Высота, мм',18],['X, мм',15],['Y, мм',15],['Угол Л/П',22]];
    rows = r.boards.flatMap(b=>b.placements.filter(p=>!p.error).map(p=>[String(b.index), p.name, Math.round(p.w)+'×'+Math.round(p.h), p.height?String(Math.round(p.height)):'—', String(Math.round(p.x)), String(Math.round(p.y)), (p.leftAngle!=null?Math.round(p.leftAngle):'—')+'° / '+(p.rightAngle!=null?Math.round(p.rightAngle):'—')+'°']));
  }
  const weightTotal = cols.reduce((a,c)=>a+c[1],0);
  const usableWmm = PDF_PAGE_W_MM - 20;
  const colWmm = cols.map(c=> c[1]/weightTotal*usableWmm);

  const pageCount = Math.max(1, Math.ceil(rows.length/rowsPerPage));
  const pages = [];
  for(let pI=0; pI<pageCount; pI++){
    const chunk = rows.slice(pI*rowsPerPage, (pI+1)*rowsPerPage);
    const canvas = pdfCanvas();
    const ctx = canvas.getContext('2d');
    ctx.fillStyle='#fff'; ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.fillStyle='#111'; ctx.textAlign='left'; ctx.textBaseline='alphabetic';
    ctx.font=`700 ${4.6*MM}px Sora, sans-serif`;
    ctx.fillText('Спецификация резов'+(pageCount>1?` — стр. ${pI+1} из ${pageCount}`:''), marginX, 12*MM);

    let x = marginX; const headerY = marginTop;
    ctx.font = `700 ${2.5*MM}px Inter`;
    cols.forEach((c,ci)=>{
      const wPx = colWmm[ci]*MM;
      ctx.fillStyle='#f2f2f2'; ctx.fillRect(x, headerY, wPx, headerH);
      ctx.strokeStyle='#ccc'; ctx.strokeRect(x, headerY, wPx, headerH);
      ctx.fillStyle='#333';
      ctx.fillText(c[0], x+2*MM, headerY+headerH*0.65);
      x += wPx;
    });
    let y = headerY+headerH;
    ctx.font = `${2.5*MM}px 'IBM Plex Mono', monospace`;
    chunk.forEach((row,ri)=>{
      x = marginX;
      if(ri%2===1){ ctx.fillStyle='#fafafa'; ctx.fillRect(marginX, y, colWmm.reduce((a,w)=>a+w,0)*MM, rowH); }
      row.forEach((val,ci)=>{
        const wPx = colWmm[ci]*MM;
        ctx.strokeStyle='#e6e6e6'; ctx.strokeRect(x,y,wPx,rowH);
        ctx.fillStyle='#111';
        ctx.fillText(String(val), x+2*MM, y+rowH*0.68);
        x += wPx;
      });
      y += rowH;
    });
    ctx.fillStyle='#aaa'; ctx.font=`${2.3*MM}px Inter`; ctx.textAlign='center';
    ctx.fillText('CutSmart', canvas.width/2, canvas.height-6*MM);
    pages.push(canvas);
  }
  return pages;
}
function exportPdf(kind){
  if(!window.jspdf){ alert('Библиотека PDF ещё не загрузилась (нужен интернет при первом использовании). Подождите секунду и попробуйте ещё раз.'); return; }
  const dateStr = new Date().toLocaleDateString('ru-RU');
  const pages = [];

  if(kind==='sheet'){
    const r = state.sheetResult, f = state.sheetForm;
    if(!r){ return; }
    const matName = state.materials.sheets.find(m=>m.id===f.materialId)?.name || (f.width+'×'+f.height+' мм');
    const cover = pdfCanvas();
    drawPdfCoverPage(cover.getContext('2d'), 'sheet', r, f, matName, dateStr);
    pages.push(cover);
    r.sheets.forEach(sd=>{
      const diagram = document.createElement('canvas');
      drawSheetMap(diagram, +f.width, +f.height, sd, 2.2, true);
      const page = pdfCanvas();
      drawPdfDiagramPage(page.getContext('2d'), `Лист ${sd.index} из ${r.sheets.length}`, `Отход по листу: ${fmt(sd.wastePercent)}%`, diagram);
      pages.push(page);
    });
    pages.push(...buildPdfTablePages('sheet', r));
  } else {
    const r = state.boardResult, f = state.boardForm;
    if(!r){ return; }
    const matName = state.materials.boards.find(m=>m.id===f.materialId)?.name || (f.length+'×'+f.crossW+' мм');
    const cover = pdfCanvas();
    drawPdfCoverPage(cover.getContext('2d'), 'board', r, f, matName, dateStr);
    pages.push(cover);
    r.boards.forEach(bd=>{
      const diagram = document.createElement('canvas');
      drawSheetMap(diagram, +f.length, +f.crossW, bd, 2.2, true);
      const page = pdfCanvas();
      drawPdfDiagramPage(page.getContext('2d'), `Доска ${bd.index} из ${r.boards.length}`, '', diagram);
      pages.push(page);
    });
    pages.push(...buildPdfTablePages('board', r));
  }

  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({unit:'mm', format:'a4', orientation:'landscape'});
  pages.forEach((canvas,i)=>{
    if(i>0) doc.addPage('a4','landscape');
    const img = canvas.toDataURL('image/jpeg', 0.94);
    doc.addImage(img, 'JPEG', 0, 0, PDF_PAGE_W_MM, PDF_PAGE_H_MM);
  });
  doc.save(kind==='sheet' ? 'cutsmart-raskroy-listov.pdf' : 'cutsmart-raskroy-doski.pdf');
}

/* ============================= INIT ============================= */
(async function init(){
  document.getElementById('root').innerHTML = '<div style="padding:40px;color:var(--text-dim);">Загрузка…</div>';
  if(sb){
    sb.auth.onAuthStateChange((event, session)=>{
      const nextUser = session ? session.user : null;
      const changed = (nextUser?.id||null) !== (state.user?.id||null);
      state.user = nextUser;
      if(nextUser) state.guestMode = false;
      if(changed && (event==='SIGNED_IN' || event==='SIGNED_OUT')){
        loadState().then(render);
      }
    });
  }
  await loadState();
  render();
})();
