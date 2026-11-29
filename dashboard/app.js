// Shared by every dashboard page. <body data-page="overview|skillpp|rank|hybrid|skill"> picks what renders.
// Overview: formula-independent ratings, map predictor, rate any player, charts, validation, method.
// Formula pages: that formula's fairness, values, team checker and only the settings it depends on.
(async function(){
const PAGE = document.body.dataset.page || "overview";
const FORM = PAGE==="overview" ? null : PAGE;
// Dataset switch (top bar): "all" = every cached match, "fixed" = fixed-roster
// tournaments since 2025. Picked by ?data=, remembered per browser.
const DSETS = [["all","All matches"],["recent","Last 12 months"],["recent6","Last 6 months"],["recent3","Last 3 months"],["fixed","Fixed rosters, 2025+"]];
const DS = (()=>{let q=new URLSearchParams(location.search).get("data"), v=null;
  try{v=localStorage.getItem("tsi.data")}catch(e){}
  if(q&&DSETS.some(d=>d[0]===q)){try{localStorage.setItem("tsi.data",q)}catch(e){} return q}
  return DSETS.some(d=>d[0]===v)?v:"all"})();
const D = await (await fetch(DS==="all"?"data.json":`data-${DS}.json`)).json();
(function dataSwitch(){
  // Lives in the sticky settings bar, first: it is upstream of every other setting.
  const bar=document.querySelector(".bar .wrap"); if(!bar) return;
  const box=document.createElement("div"); box.className="ctl dsw";
  box.innerHTML=`<label for="dsSel">Data</label><div class="row"><select id="dsSel">${
    DSETS.map(([k,l])=>`<option value="${k}"${k===DS?" selected":""}>${l}</option>`).join("")}</select></div>`;
  box.querySelector("select").onchange=e=>{ const v=e.target.value; if(v===DS) return;
    try{localStorage.setItem("tsi.data",v)}catch(err){}
    const u=new URL(location.href); u.searchParams.set("data",v); location.href=u.toString(); };
  bar.prepend(box);
  document.querySelectorAll("[data-dsfield]").forEach(e=>{ const v=(D.dataset||{})[e.dataset.dsfield]; if(v) e.textContent=v; });
})();
const M = D.model;
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const store = {
  get(k,d){try{const v=JSON.parse(localStorage.getItem(k)); return v==null?d:v}catch(e){return d}},
  set(k,v){try{localStorage.setItem(k,JSON.stringify(v))}catch(e){}}
};
// cap and pool are shared across pages so formulas compare at the same settings; K, λ, c, floor are per formula
const SH = store.get("tsi.shared",{}), LO = store.get("tsi."+PAGE,{});
const S = {cap:SH.cap||20000, K:0, pool:SH.pool||+D.pool.median.toFixed(2), poolMode:SH.poolMode||"level",
  lam:LO.lam==null?1:LO.lam, c:LO.c||0, ppFloor:LO.ppFloor==null?true:LO.ppFloor,
  f:FORM||"skillpp", A:26911, B:1890, limit:150000, sel:null, sort:FORM?"v":"th", dir:-1, src:"all", q:""};
function save(){store.set("tsi.shared",{cap:S.cap,pool:S.pool,poolMode:S.poolMode});
  if(FORM) store.set("tsi."+PAGE,{K:S.K,lam:S.lam,c:S.c,ppFloor:S.ppFloor});}
const NAME = {rank:"Rank formula",hybrid:"Hybrid formula",skill:"Skill formula",skillpp:"Skill-pp formula"};
const Kgrid = [0,5,10,20,35,50,75,100,150,200,300,500,750,1000,1500,2000,3000,5000,7500,10000,15000,20000,30000];
const fmt = (x,d=0) => x==null||isNaN(x) ? "–" : x.toLocaleString("en-US",{maximumFractionDigits:d,minimumFractionDigits:d});
const erf = x => {const t=1/(1+.3275911*Math.abs(x));const y=1-(((((1.061405429*t-1.453152027)*t)+1.421413741)*t-.284496736)*t+.254829592)*t*Math.exp(-x*x);return x>=0?y:-y};
const Phi = x => .5*(1+erf(x/Math.SQRT2));
const clamp = (x,a,b)=>Math.max(a,Math.min(b,x));
const aSR = sr => M.cA[0]+M.cA[1]*sr+M.cA[2]*sr*sr, bSR = sr => M.cB[0]+M.cB[1]*sr;
const grid = () => [-.6,-.3,0,.3,.6].map(d=>S.pool+d);
const shareAt = (th,sr) => clamp(aSR(sr)+bSR(sr)*th, 0.005, 1.02);

// The maps expected scores are averaged over: a star-level band, or the mappool built on the overview page.
let POOL = store.get("pool",[]); if(!Array.isArray(POOL)) POOL=[];
if(!POOL.length) S.poolMode="level";
const poolActive = () => S.poolMode==="maps" && POOL.length>0;
const poolMaps = () => poolActive() ? POOL : grid().map(sr=>({a:aSR(sr),b:bSR(sr)}));
const shareM = (th,m) => clamp(m.a+m.b*th, 0.005, 1.02);
const poolLabel = () => poolActive() ? `the ${POOL.length}-map pool` : `a ${S.pool.toFixed(2)}★ pool`;
const share = th => {const ms=poolMaps();return ms.reduce((s,m)=>s+shareM(th,m),0)/ms.length};
// Skill profiles: a measured player's skill on a map = overall skill + x·sk, where x says what
// the map tests (from its .osu file, per mods) and sk are the player's adjustments. Maps without
// a profile (star-level mode, or saved before profiles existed) use the overall skill.
const SKM = M.skills || null;
// every skill moves expected scores; the model already pulls a skill's estimates toward zero
// when players don't really differ on it
const skAdj = (p,m) => (m && m.x && p && p.sk) ? m.x.reduce((s,v,k)=>s+v*p.sk[k],0) : 0;
const shareP = (p,m) => shareM(p.th+skAdj(p,m), m);
const shareOf = p => {const ms=poolMaps();return ms.reduce((s,m)=>s+shareP(p,m),0)/ms.length};
// one skill's effect in score points on a map that clearly tests it (feature +1.5 sd), at the pool level
const skPts = (v) => 1e6*bSR(S.pool)*v*1.5;
const skZ = (p,k) => p.sk && p.sks[k]>0 ? Math.abs(p.sk[k])/p.sks[k] : 0;
// how sure the player's own estimate is: clear at 90%+, leaning at 75%+ sure of the direction
// (0.674 standard errors from zero, shown lighter)
const skSure = (p,k) => !!p.sk && skZ(p,k) > 1.645;
const skLean = (p,k) => !!p.sk && skZ(p,k) > 0.674;
const skTip = (p,k) => { const v=p.sk[k], pts=fmt(Math.abs(skPts(v))), dir=v>0?"Stronger":"Weaker";
  return skSure(p,k) ? `${dir} than their overall level: ${pts} points on a map that clearly tests this`
    : `Leaning ${v>0?"stronger":"weaker"}, not yet clear: about ${Math.round(Phi(skZ(p,k))*100)}% sure of the direction, ${pts} points on a map that clearly tests this`; };
function styleTags(p,n=2){
  if(!SKM||!p.sk) return [];
  return SKM.names.map((_,k)=>({k,v:p.sk[k]})).filter(o=>skLean(p,o.k)).map(o=>({...o,sure:skSure(p,o.k)})).sort((a,b)=>(b.sure-a.sure)||Math.abs(b.v)-Math.abs(a.v)).slice(0,n);
}
const ppAt = r => Math.max(800, M.pp_rank[0]+M.pp_rank[1]*Math.log(r));
// pp prior: skill = c0 + c1·x(pp) + c2·acc, x = pp/1000 (straight in pp) or ln pp for older data files
const PRIOR_LOG = M.prior_form!=="pp";
const thFromPP = pp => M.cT[0]+M.cT[1]*(PRIOR_LOG?Math.log(pp):pp/1000)+M.cT[2]*M.acc_mean;
const thTyp = r => thFromPP(ppAt(r));
const vRank = (r,K=S.K) => S.A - S.B*Math.log(r+K) - S.B*K/(r+K);
const P = D.players;
P.forEach(p=>{p.meas = p.n>0; p.srcKey = p.meas?"m":"x";});
const maxDataRank = Math.max(...P.map(p=>p.gr));
let RATED = store.get("rated",[]); if(!Array.isArray(RATED)) RATED=[];
RATED.forEach(p=>p.meas=p.measured);

// straight-line fit of the rank formula to typical skill (for the Skill formula and β)
function affine(K){
  const xs=[],ys=[];
  for(let i=0;i<=60;i++){const r=Math.exp(Math.log(50)+i/60*(Math.log(S.limit)-Math.log(50)));xs.push(share(thTyp(r)));ys.push(vRank(r,K));}
  const mx=d3.mean(xs),my=d3.mean(ys);let sxy=0,sxx=0;xs.forEach((x,i)=>{sxy+=(x-mx)*(ys[i]-my);sxx+=(x-mx)**2});
  const beta=sxy/sxx; return {alpha:my-beta*mx,beta};
}
let AF = affine(S.K);
// Skill-pp formula: value = 0.75 · skill-pp + 2400, never above cap − value(#limit).
// Straight in skill-pp because typical skill is straight in pp (the model's pp prior), so equal value sums are equal teams.
// skill-pp = the pp a typical player with this skill has; outside the analysed TR set it is just their pp.
const SPP={a:0.75,b:2400};
const skillPP = th => {const x=(th-M.cT[0]-M.cT[2]*M.acc_mean)/M.cT[1]; return PRIOR_LOG?Math.exp(x):Math.max(100,x*1000)};
const rankFromPP = pp => Math.exp((pp-M.pp_rank[0])/M.pp_rank[1]);
// Bend coefficient c, anchored at the equal cap team (pp_eq): with e = 1 + c, value = cap/2 + (0.75·pp_eq/e)·((pp/pp_eq)^e − 1).
// c = 0 is the straight formula; c = −1 is the old log form. The equal cap team is cap/2 for every c, so only the edges move.
const ppEq = () => (S.cap/2-SPP.b)/SPP.a;
const vPP = pp => {const e=1+(S.c||0), q=ppEq(), s=SPP.a*q; // e = 1 is the straight formula
  return Math.abs(e)<1e-9 ? S.cap/2 + s*Math.log(pp/q) : S.cap/2 + (s/e)*(Math.pow(pp/q,e)-1)};
const sppCeiling = () => S.cap - vPP(ppAt(S.limit));
// With the floor on, a measured player who scores below what their pp predicts is counted at their own pp,
// and players without match data use their pp.
const ownPP = p => p.pp || p.ppIn || ppAt(p.gr);
const isMeas = p => !!(p.meas || p.measured);
function sppOf(p){
  const own = ownPP(p);
  if(isMeas(p)){const s=skillPP(p.th); return S.ppFloor? Math.max(s,own) : s;}
  return (!S.ppFloor && p.th!=null) ? skillPP(p.th) : own;
}
function valueTyp(r,f=S.f,K=S.K,af=AF){return f==="skillpp"? vPP(ppAt(r)) : f==="skill"? af.alpha+af.beta*share(thTyp(r)) : vRank(r,K)}
function valueOf(p,f=S.f,K=S.K,af=AF,lam=S.lam){ // p: {gr, th?, ppIn?}
  if(f==="skillpp") return Math.min(vPP(sppOf(p)), sppCeiling());
  if(!p.gr) return NaN;
  if(f==="rank") return vRank(p.gr,K);
  const known = p.th!=null;
  if(f==="skill") return af.alpha+af.beta*share(known?p.th:thTyp(p.gr));
  // the form bonus needs match evidence: estimated players get the plain rank value
  return vRank(p.gr,K) + (known && isMeas(p) ? lam*af.beta*(share(p.th)-share(thTyp(p.gr))) : 0);
}
function rankFor(v,f=S.f,K=S.K,af=AF){ // value decreasing in rank
  let lo=0,hi=Math.log(5e7);
  if(v>=valueTyp(1,f,K,af)) return 1;
  for(let i=0;i<60;i++){const mid=(lo+hi)/2; if(valueTyp(Math.exp(mid),f,K,af)>v) lo=mid; else hi=mid;}
  return Math.exp((lo+hi)/2);
}
function mapWin(A,B){ // arrays of skills; per-map normal approx over the pool
  const ms=poolMaps(); let s=0;
  for(const m of ms){const mA=A.reduce((t,th)=>t+shareM(th,m),0), mB=B.reduce((t,th)=>t+shareM(th,m),0);
    s+=Phi((mA-mB)/(Math.sqrt(A.length+B.length)*M.sigma));}
  return s/ms.length;
}
function starTest(p,f=S.f,K=S.K,cap=S.cap,af=AF){
  const vs=valueOf(p,f,K,af), vp=cap-vs;
  const re=rankFor(cap/2,f,K,af), eq=[thTyp(re),thTyp(re)];
  if(vp < valueTyp(S.limit,f,K,af) - 1e-6) return {ok:false, vs, need:rankFor(vp,f,K,af), re};
  const rp=rankFor(vp,f,K,af);
  return {ok:true, vs, rp, re, win:mapWin([p.th, thTyp(rp)], eq)};
}
const stars = P.filter(p=>p.meas).sort((a,b)=>b.th-a.th).slice(0,20);
function raikoHandicap(){ // multiplier on the top star's scores that makes his best legal team 50%
  const p=stars[0], t=starTest(p); if(!t.ok) return 1;
  const ms=poolMaps(), eq=thTyp(rankFor(S.cap/2)), pt=thTyp(t.rp);
  const w=m=>ms.reduce((s,x)=>s+Phi((shareM(p.th,x)*m+shareM(pt,x)-2*shareM(eq,x))/(2*M.sigma)),0)/ms.length;
  let lo=.4,hi=1; for(let i=0;i<40;i++){const mid=(lo+hi)/2; if(w(mid)>.5) hi=mid; else lo=mid;} return hi;
}
function fairness(f,K,cap=S.cap){
  const af=affine(K); let dev=0,n=0,blocked=0;
  for(const p of stars){const t=starTest(p,f,K,cap,af); if(!t.ok){blocked++;continue;} dev+=Math.abs(t.win-.5); n++;}
  return {dev:n?dev/n:NaN, blocked};
}
function bestK(f){let best=null;for(const K of Kgrid){const r=fairness(f,K);if(r.blocked===0&&(!best||r.dev<best.dev))best={K,...r};}return best;}
const kForm = FORM==="hybrid" ? "hybrid" : "rank"; // the Skill formula is scaled to the rank formula at K

// ---------- controls (each page has only the ones it needs)
const KfromSlider=v=>Kgrid[Math.round(v/100*(Kgrid.length-1))];
const sliderFromK=K=>Math.round(Kgrid.indexOf(K)/(Kgrid.length-1)*100);
if($("#K")){
  const bk=bestK(kForm);
  S.K = Kgrid.includes(LO.K) ? LO.K : (bk?bk.K:1000);
  $("#K").value=sliderFromK(S.K);
  $("#K").oninput=e=>{S.K=KfromSlider(+e.target.value);update()};
  if($("#Kbest")) $("#Kbest").onclick=()=>{const b=bestK(kForm); if(b){S.K=b.K;$("#K").value=sliderFromK(S.K);update()}};
}
const bind=(id,key,ev="oninput",read=e=>+e.target.value)=>{const el=$("#"+id); if(!el) return;
  if(el.type==="checkbox") el.checked=S[key]; else el.value=S[key]; el[ev]=e=>{S[key]=read(e);update()};};
bind("cap","cap"); bind("pool","pool"); bind("lam","lam"); bind("bend","c");
bind("ppFloor","ppFloor","onchange",e=>e.target.checked);
function syncOut(){
  const set=(id,t)=>{const el=$("#"+id); if(el) el.textContent=t;};
  set("capO",fmt(S.cap)); set("KO",fmt(S.K)); set("lamO",S.lam.toFixed(2)); set("bendO",(S.c>0?"+":"")+(S.c||0).toFixed(2));
  if($("#Kbest")){const b=bestK(kForm); $("#Kbest").disabled=!b||b.K===S.K; $("#Kbest").textContent=b&&b.K===S.K?"At fairest K":"Use fairest K"+(b?` (${fmt(b.K)})`:"");}
  syncPoolMode();
}
function syncPoolMode(){
  const pm=$('#poolMode button[data-p=maps]'); if(!pm) return;
  pm.disabled=!POOL.length; pm.title=POOL.length?`${POOL.length} maps`:"Add maps in the map predictor on the overview page first";
  $$("#poolMode button").forEach(x=>x.setAttribute("aria-pressed",x.dataset.p===S.poolMode));
  if($("#pool")) $("#pool").disabled=S.poolMode==="maps";
  if($("#poolO")) $("#poolO").textContent=S.poolMode==="maps"?`${POOL.length} maps`:S.pool.toFixed(2)+"★";
}
$$("#poolMode button").forEach(b=>b.onclick=()=>{S.poolMode=b.dataset.p;update()});

// ---------- tooltip
const tip=$("#tip");
function showTip(ev,html){tip.innerHTML=html;tip.hidden=false;const x=Math.min(ev.clientX+14,innerWidth-270);tip.style.left=x+"px";tip.style.top=(ev.clientY+14)+"px"}
function hideTip(){tip.hidden=true}

// ---------- player tables (column sets differ per page)
const srcChip = p => p.rated ? `<span class="chip s">rated live${isMeas(p)?` · ${p.n} scores`:" · from pp"}</span>`
  : p.meas?`<span class="chip m">${p.m} matches</span>`:(p.otr?`<span class="chip">inactive · from pp</span>`:`<span class="chip x">not on o!TR · from pp</span>`);
const signed = (b,d=0) => Math.abs(b)<(d?0.005:1)?"<span class='muted'>0</span>":`<span class="delta ${b>0?"up":"dn"}">${b>0?"+":""}${fmt(b,d)}</span>`;
const sbX=v=>clamp((v-(-2.2))/(5.2-(-2.2)),0,1)*110;
const COL = {
  srank:{h:"#",n:1,c:p=>p.srank||"<span class='muted'>–</span>"},
  u:{h:"Player",c:p=>`<a href="https://osu.ppy.sh/users/${p.id}" target="_blank" rel="noopener" onclick="event.stopPropagation()">${p.u}</a>`},
  cr:{h:"TR",n:1,c:p=>p.cr||"<span class='muted'>–</span>"}, gr:{h:"Global",n:1,c:p=>p.gr?fmt(p.gr):"–"}, pp:{h:"pp",n:1,c:p=>fmt(p.pp)},
  th:{h:"Skill",n:1,c:p=>p.th.toFixed(2)},
  range:{h:"Range",k:"th",c:p=>{const lo=p.th-1.645*p.sd,hi=p.th+1.645*p.sd,st=p.meas?"":"background:var(--pt-muted)";
    return `<span class="skillbar" title="90% range ${lo.toFixed(2)} to ${hi.toFixed(2)}"><i style="left:${sbX(lo)}px;width:${Math.max(2,sbX(hi)-sbX(lo))}px;${st}"></i><b style="left:${sbX(p.th)-1.5}px;${st}"></b></span>`}},
  tr:{h:"Trend/yr",n:1,c:p=>p.meas&&Math.abs(p.tr)>=0.005?signed(p.tr,2):"<span class='muted'>–</span>"},
  exp:{h:"Exp. score",n:1,c:p=>fmt(p.exp)},
  n:{h:"Scores",n:1,c:p=>p.n||"<span class='muted'>0</span>"},
  src:{h:"Source",c:srcChip},
  style:{h:"Style",c:p=>{const t=styleTags(p);return t.length?t.map(o=>`<span class="pill ${o.v>0?"ok":"no"}${o.sure?"":" soft"}" title="${skTip(p,o.k)}">${o.v>0?"+":"−"} ${SKM.labels[o.k]}</span>`).join(" "):"<span class='muted'>–</span>"}},
  spp:{h:"Skill-pp",n:1,c:p=>fmt(p.spp)+(p.floored?` <span class="pill mid" title="Scores like ${fmt(skillPP(p.th))}pp, counted at own pp">pp floor</span>`:"")},
  vr:{h:"Rank value",n:1,c:p=>fmt(p.vr)},
  bonus:{h:"Form bonus",n:1,c:p=>isNaN(p.bonus)?"–":signed(p.bonus)},
  v:{h:"Value",n:1,c:p=>`<b>${fmt(p.v)}</b>`+(p.capped?` <span class="pill mid" title="Held at the ceiling: cap − value of #${fmt(S.limit)}">ceiling</span>`:"")},
};
const COLS = {
  overview:["srank","u","cr","gr","pp","th","range","tr","exp","style","n","src"],
  skillpp:["srank","u","cr","pp","th","spp","v","src"],
  rank:["srank","u","cr","gr","th","v","src"],
  hybrid:["srank","u","cr","gr","th","vr","bonus","v","src"],
  skill:["srank","u","cr","gr","th","exp","v","src"],
}[PAGE];
const ROWS = FORM ? P.concat(RATED.map(p=>Object.assign(p,{rated:true,srcKey:"r"}))) : P;
function rowsComputed(){
  [...P].sort((a,b)=>b.th-a.th).forEach((p,i)=>p.srank=i+1);
  ROWS.forEach(p=>{p.exp=Math.round(1e6*shareOf(p));
    if(!FORM) return;
    p.vr=p.gr?vRank(p.gr):NaN; p.v=valueOf(p,FORM);
    if(FORM==="hybrid") p.bonus=p.v-p.vr;
    if(FORM==="skillpp"){p.spp=sppOf(p); p.capped=vPP(p.spp)>sppCeiling(); p.floored=S.ppFloor&&isMeas(p)&&skillPP(p.th)<p.pp;}
  });
}
function buildHead(){
  const tr=$("#tbl thead tr"); if(!tr) return;
  tr.innerHTML=COLS.map(k=>{const c=COL[k];return `<th data-k="${c.k||k}"${c.n?' class="n"':""}>${FORM&&k==="v"?NAME[FORM].replace(" formula"," value"):c.h}</th>`}).join("");
  $$("#tbl thead th").forEach(th=>th.onclick=()=>{const k=th.dataset.k; if(S.sort===k) S.dir*=-1; else {S.sort=k; S.dir=["u","cr","gr","srank"].includes(k)?1:-1;} renderTable()});
}
function renderTable(){
  if(!$("#tbl")) return;
  let rows=ROWS.filter(p=>(S.src==="all"||p.srcKey===S.src)&&(!S.q||p.u.toLowerCase().includes(S.q)));
  const k=S.sort, val=x=>x==null||(typeof x==="number"&&isNaN(x))?null:x;
  rows.sort((a,b)=>{const x=val(a[k]),y=val(b[k]); if(x==null) return 1; if(y==null) return -1; return (typeof x==="string"? x.localeCompare(y): (x-y))*S.dir});
  $$("#tbl thead th").forEach(th=>th.toggleAttribute("aria-sort",false));
  const th=$$("#tbl thead th").find(t=>t.dataset.k===k); if(th) th.setAttribute("aria-sort",S.dir<0?"descending":"ascending");
  $("#tbl tbody").innerHTML=rows.map(p=>`<tr data-u="${p.u}" class="${S.sel===p.u?"sel":""}">${COLS.map(c=>`<td${COL[c].n?' class="n"':""}>${COL[c].c(p)}</td>`).join("")}</tr>`).join("");
  $("#count").textContent=`${rows.length} players`;
  if(!FORM) $$("#tbl tbody tr").forEach(tr=>tr.onclick=()=>{S.sel=S.sel===tr.dataset.u?null:tr.dataset.u;renderTable();renderDetail();renderPP()});
}
$$("#src button").forEach(b=>b.onclick=()=>{S.src=b.dataset.s;$$("#src button").forEach(x=>x.setAttribute("aria-pressed",x===b));renderTable()});
if($("#q")) $("#q").oninput=e=>{S.q=e.target.value.toLowerCase();renderTable()};

// =====================================================================  overview page
function renderFacts(){
  const C=D.counts;
  $("#facts").innerHTML=[
   [fmt(C.scores_tr),"scores by TR players"],[fmt(C.scores),"scores in total"],[fmt(C.matches),"matches"],[fmt(C.tournaments),"tournaments"],
   [fmt(C.map_versions),"map versions"],[fmt(C.stats_samples),`worldwide map samples (${fmt(C.stats_maps)} maps)`],
   [C.measured+" / "+P.length,"measured, rest estimated"],[D.generated,"data as of"]].map(([a,b])=>`<span><b>${a}</b> ${b}</span>`).join("");
}
function skillBlock(p){
  if(!SKM||!p.sk) return "";
  const rows=SKM.names.map((_,k)=>({k,v:skPts(p.sk[k]),e:skPts(1.645*p.sks[k]),sure:skSure(p,k),lean:skLean(p,k),n:p.skn?p.skn[k]:null}));
  const lim=Math.max(60000,...rows.map(r=>Math.abs(r.v)+r.e));
  const pos=v=>50+50*v/lim;
  return `<h4 style="margin:.8rem 0 .2rem">Skill profile</h4>
  <p class="small muted" style="margin:0 0 .5rem">Points above or below their overall level on a map that clearly tests each skill, at ${S.pool.toFixed(2)}★. The thin line is the 90% range; Maps counts the map versions they played that clearly test each skill.</p>
  <ul class="sk-key" aria-label="How to read the skill profile">
    <li><i class="sk-sw"></i><b>Solid</b> clearly stronger or weaker</li>
    <li class="lean"><i class="sk-sw"></i><b>Light</b> probably (75%+ sure)</li>
    <li class="faint"><i class="sk-sw"></i><b>Faded</b> no clear difference yet</li>
    <li><span class="sk-c thin">3</span><b>Amber count</b> under 5 maps, thin evidence</li>
  </ul>
  <div class="skills"><div class="sk-row sk-head" aria-hidden="true"><span>Skill</span><span>Vs. their level</span><span>Points</span><span>Maps</span></div>${rows.map(r=>`<div class="sk-row${r.sure?"":r.lean?" lean":" faint"}"${r.lean&&!r.sure?` title="${skTip(p,r.k)}"`:""}><span class="sk-l">${SKM.labels[r.k]}</span>
    <span class="sk-bar"><i class="sk-zero"></i><i class="sk-ci" style="left:${pos(r.v-r.e)}%;width:${pos(r.v+r.e)-pos(r.v-r.e)}%"></i><i class="sk-v ${r.v>=0?"up":"dn"}" style="left:${Math.min(pos(0),pos(r.v))}%;width:${Math.abs(pos(r.v)-pos(0))}%"></i></span>
    <span class="sk-n mono">${r.v>=0?"+":"−"}${fmt(Math.abs(Math.round(r.v/1000)))}k</span>
    <span class="sk-c${r.n!=null&&r.n<5?" thin":""}" title="${r.n==null?"":`${r.n} map version${r.n===1?"":"s"} they played that clearly test ${SKM.labels[r.k].toLowerCase()}${r.n<5?": thin evidence":""}`}">${r.n==null?"–":`${r.n}<span class="sk-cu"> map${r.n===1?"":"s"}</span>`}</span></div>`).join("")}</div>`;
}
function renderDetail(){
  const box=$("#detail"); if(!box) return; const p=P.find(x=>x.u===S.sel);
  if(!p){box.hidden=true;return;} box.hidden=false;
  const sc=D.scores[p.u]||[];
  box.innerHTML=`<div style="display:flex;flex-wrap:wrap;justify-content:space-between;gap:.5rem"><h3>${p.u} <span class="muted small">#${p.cr} TR · #${fmt(p.gr)} global · ${fmt(p.pp)}pp</span></h3><button type="button" class="chip" id="closeD" style="cursor:pointer">Close</button></div>
  <p class="small ink2" style="margin:.4rem 0">${p.meas?`Skill ${p.th.toFixed(2)} ± ${p.sd.toFixed(2)} from ${p.n} scores on ${p.maps} map versions in ${p.m} matches (last ${p.last}). pp alone predicts ${p.prior.toFixed(2)}. Each dot is one score; the line is the model’s expected score for this player by star rating.`:`No o!TR matches in this dataset (${(D.dataset||{}).window||"last 3 years"}), so skill is estimated from players with similar pp and accuracy: ${p.th.toFixed(2)} ± ${p.sd.toFixed(2)}.`}</p>
  ${p.tours.length?`<p class="small muted">Tournaments: ${p.tours.join(" · ")}</p>`:""}${skillBlock(p)}<div id="dchart"></div>`;
  $("#closeD").onclick=()=>{S.sel=null;renderTable();renderDetail();renderPP()};
  if(!sc.length) return;
  const W=Math.min(760,box.clientWidth-30),H=240,m={l:44,r:12,t:10,b:30};
  const x=d3.scaleLinear().domain([Math.min(4,d3.min(sc,d=>d[1])-.2),Math.max(8.5,d3.max(sc,d=>d[1])+.2)]).range([m.l,W-m.r]);
  const y=d3.scaleLinear().domain([0,1.05]).range([H-m.b,m.t]);
  const svg=d3.select("#dchart").append("svg").attr("viewBox",`0 0 ${W} ${H}`).attr("width","100%");
  svg.append("g").attr("class","grid").attr("transform",`translate(${m.l},0)`).call(d3.axisLeft(y).ticks(5).tickSize(-(W-m.l-m.r)).tickFormat("")).select(".domain").remove();
  svg.append("g").attr("class","axis").attr("transform",`translate(0,${H-m.b})`).call(d3.axisBottom(x).ticks(8).tickFormat(d=>d+"★"));
  svg.append("g").attr("class","axis").attr("transform",`translate(${m.l},0)`).call(d3.axisLeft(y).ticks(5).tickFormat(d3.format(".0%")));
  const xs=d3.range(x.domain()[0],x.domain()[1]+.01,.05);
  svg.append("path").attr("d",d3.line().x(d=>x(d)).y(d=>y(shareAt(p.th,d)))(xs)).attr("fill","none").attr("stroke","var(--s2)").attr("stroke-width",2);
  svg.append("path").attr("d",d3.line().x(d=>x(d)).y(d=>y(shareAt(p.prior,d)))(xs)).attr("fill","none").attr("stroke","var(--pt-muted)").attr("stroke-width",1.5).attr("stroke-dasharray","4 3");
  svg.selectAll("circle").data(sc).join("circle").attr("cx",d=>x(d[1])).attr("cy",d=>y(Math.min(d[2],1.05))).attr("r",4).attr("fill","var(--s1)").attr("fill-opacity",.55).attr("stroke","var(--surface)").attr("stroke-width",1)
    .on("mousemove",(e,d)=>showTip(e,`${d[3]}<br>${d[0]} · ${d[1]}★ · ${(d[2]*100).toFixed(1)}% of max`)).on("mouseleave",hideTip);
  svg.append("text").attr("x",W-m.r).attr("y",m.t+10).attr("text-anchor","end").text("orange: this player · dashed: what pp predicts");
}
function renderPP(){
  const el=$("#ppchart"); if(!el) return; el.innerHTML="";
  const W=Math.min(1120,el.clientWidth||900),H=380,m={l:44,r:16,t:12,b:34};
  // pp axis follows the data: a little padding on a log scale, so the whole TR set fits however far down it goes
  const ppLo=d3.min(P,p=>p.pp)/1.04, ppHi=d3.max(P,p=>p.pp)*1.04;
  const x=d3.scaleLog().domain([ppLo,ppHi]).range([m.l,W-m.r]);
  const ppTicks=[3000,4000,5000,6000,7000,8000,10000,12000,14000,17000,20000,25000,30000].filter(v=>v>=ppLo&&v<=ppHi)
    .reduce((kept,v)=>{if(!kept.length||x(v)-x(kept[kept.length-1])>=62) kept.push(v); return kept},[]); // keep labels apart on narrow screens
  const y=d3.scaleLinear().domain([d3.min(P,p=>p.th)-.3,d3.max(P,p=>p.th)+.3]).range([H-m.b,m.t]);
  const svg=d3.select(el).append("svg").attr("viewBox",`0 0 ${W} ${H}`).attr("width","100%");
  svg.append("g").attr("class","grid").attr("transform",`translate(${m.l},0)`).call(d3.axisLeft(y).ticks(6).tickSize(-(W-m.l-m.r)).tickFormat("")).select(".domain").remove();
  svg.append("g").attr("class","axis").attr("transform",`translate(0,${H-m.b})`).call(d3.axisBottom(x).tickValues(ppTicks).tickFormat(d=>fmt(d)+"pp"))
    .selectAll(".tick text").filter(d=>x(d)>W-m.r-30).attr("text-anchor","end").attr("dx","0.6em"); // last label stays inside the frame
  svg.append("g").attr("class","axis").attr("transform",`translate(${m.l},0)`).call(d3.axisLeft(y).ticks(6));
  svg.append("text").attr("x",m.l+4).attr("y",m.t+10).text("skill");
  const xs=d3.range(ppLo,ppHi,(ppHi-ppLo)/200).concat(ppHi);
  svg.append("path").attr("d",d3.line().x(d=>x(d)).y(d=>y(thFromPP(d)))(xs)).attr("fill","none").attr("stroke","var(--ink-2)").attr("stroke-width",1.5).attr("stroke-dasharray","5 4");
  const est=P.filter(p=>!p.meas), mes=P.filter(p=>p.meas);
  svg.append("g").selectAll("circle").data(est).join("circle").attr("cx",p=>x(p.pp)).attr("cy",p=>y(p.th)).attr("r",est.length>400?3:4).attr("fill","none").attr("stroke","var(--pt-muted)").attr("stroke-opacity",est.length>400?.6:1).attr("stroke-width",est.length>400?1.25:1.5);
  const g=svg.append("g").selectAll("g").data(mes).join("g");
  g.append("line").attr("x1",p=>x(p.pp)).attr("x2",p=>x(p.pp)).attr("y1",p=>y(p.th-p.sd)).attr("y2",p=>y(p.th+p.sd)).attr("stroke","var(--s1)").attr("stroke-opacity",.35).attr("stroke-width",2);
  g.append("circle").attr("cx",p=>x(p.pp)).attr("cy",p=>y(p.th)).attr("r",5).attr("fill",p=>p.u===S.sel?"var(--s2)":"var(--s1)").attr("stroke","var(--surface)").attr("stroke-width",2);
  svg.append("g").selectAll("circle").data([...est,...mes]).join("circle").attr("cx",p=>x(p.pp)).attr("cy",p=>y(p.th)).attr("r",p=>p.meas?9:5).attr("fill","transparent")
    .style("cursor","pointer").on("mousemove",(e,p)=>showTip(e,`<b>${p.u}</b> · #${p.cr} TR<br>${fmt(p.pp)}pp · skill ${p.th.toFixed(2)} ± ${p.sd.toFixed(2)}<br>${p.meas?p.n+" scores":"estimated from pp"}`)).on("mouseleave",hideTip)
    .on("click",(e,p)=>{S.sel=p.u;renderTable();renderDetail();renderPP();$("#detail").scrollIntoView({block:"nearest"})});
  const lab=[...mes].sort((a,b)=>Math.abs(b.th-b.prior)-Math.abs(a.th-a.prior)).slice(0,6).concat(mes.filter(p=>p.cr===1));
  // labels: right of the dot, or left of it near the right edge; try nudging up/down, drop the label if it still collides
  const placed=[], cw=6.2;
  const labG=svg.append("g");
  [...new Set(lab)].sort((a,b)=>a.cr-b.cr).forEach(p=>{
    const w=p.u.length*cw, px=x(p.pp), py=y(p.th), left=px+8+w>W-m.r;
    for(const dy of [0,-13,13]){
      const bx=left?px-8-w:px+8, by=py+4+dy;
      if(placed.some(b=>bx<b.x+b.w+4&&bx+w+4>b.x&&Math.abs(by-b.y)<12)) continue;
      placed.push({x:bx,y:by,w});
      labG.append("text").attr("x",left?px-8:px+8).attr("y",by).attr("text-anchor",left?"end":"start").text(p.u).style("fill","var(--ink)");
      break;
    }
  });
  svg.append("text").attr("x",W-m.r).attr("y",H-m.b-8).attr("text-anchor","end").text("dashed: what pp predicts");
}
function renderMap(){
  const el=$("#mapchart"); if(!el) return; el.innerHTML="";
  const W=Math.min(1120,el.clientWidth||900),H=300,m={l:44,r:110,t:12,b:34};
  const top=stars[0];
  const series=[{name:top.u,th:top.th,c:"var(--s2)"},{name:"TR top-300 average",th:0,c:"var(--s1)"},{name:"Typical #150,000",th:thTyp(150000),c:"var(--pt-muted)"}];
  $("#mapLegend").innerHTML=series.map(s=>`<span><i class="sw" style="background:${s.c}"></i>${s.name}</span>`).join("")+`<span class="muted">shaded: the pool band (±0.6★)</span>`;
  const x=d3.scaleLinear().domain([4,8.5]).range([m.l,W-m.r]), y=d3.scaleLinear().domain([0,1]).range([H-m.b,m.t]);
  const svg=d3.select(el).append("svg").attr("viewBox",`0 0 ${W} ${H}`).attr("width","100%");
  svg.append("rect").attr("x",x(S.pool-.6)).attr("width",x(S.pool+.6)-x(S.pool-.6)).attr("y",m.t).attr("height",H-m.b-m.t).attr("fill","var(--surface-2)");
  svg.append("g").attr("class","grid").attr("transform",`translate(${m.l},0)`).call(d3.axisLeft(y).ticks(5).tickSize(-(W-m.l-m.r)).tickFormat("")).select(".domain").remove();
  svg.append("g").attr("class","axis").attr("transform",`translate(0,${H-m.b})`).call(d3.axisBottom(x).ticks(9).tickFormat(d=>d+"★"));
  svg.append("g").attr("class","axis").attr("transform",`translate(${m.l},0)`).call(d3.axisLeft(y).ticks(5).tickFormat(d3.format(".0%")));
  const xs=d3.range(4,8.51,.05);
  series.forEach(s=>{svg.append("path").attr("d",d3.line().x(d=>x(d)).y(d=>y(shareAt(s.th,d)))(xs)).attr("fill","none").attr("stroke",s.c).attr("stroke-width",2);
    svg.append("text").attr("x",x(8.5)+6).attr("y",y(shareAt(s.th,8.5))+4).text(s.name.length>16?s.name.slice(0,15)+"…":s.name).style("fill","var(--ink-2)")});
  const hl=svg.append("line").attr("stroke","var(--line)").attr("y1",m.t).attr("y2",H-m.b);
  svg.append("rect").attr("x",m.l).attr("y",m.t).attr("width",W-m.l-m.r).attr("height",H-m.b-m.t).attr("fill","transparent")
    .on("mousemove",e=>{const sr=x.invert(d3.pointer(e)[0]);hl.attr("x1",x(sr)).attr("x2",x(sr));showTip(e,`<b>${sr.toFixed(2)}★</b><br>`+series.map(s=>`${s.name}: ${(shareAt(s.th,sr)*100).toFixed(0)}%`).join("<br>"))})
    .on("mouseleave",()=>{hideTip();hl.attr("x1",-9).attr("x2",-9)});
}
function renderTrust(){
  const cv=D.cv, pct=v=>(v[0]*100).toFixed(1)+"%";
  $("#cvBox").innerHTML=`<h3>Predicting games it hasn’t seen</h3>
  <p class="small ink2">The matches are split into 5 groups. The model is fit without one group, then predicts which side won each game in that group. Repeated for all five, that gives ${fmt(cv.model[1])} games.</p>
  <dl class="kv"><dt>This model</dt><dd>${pct(cv.model)}</dd>${cv.no_skills?`<dt>Same, without skill profiles</dt><dd>${pct(cv.no_skills)}</dd>`:""}${cv.logit_link?`<dt>Same, logit score scale</dt><dd>${pct(cv.logit_link)}</dd>`:""}${cv.no_trend?`<dt>Same, no form trend</dt><dd>${pct(cv.no_trend)}</dd>`:""}
  <dt>o!TR rating before the match</dt><dd>${pct(cv.otr_before)}</dd></dl>
  <p class="small muted">Single maps are noisy, so even a perfect rating can’t call much more than about two in three. The model matches o!TR’s pre-match rating without using Turkish players’ o!TR ratings at all, and unlike o!TR it gives an expected score on a specific map, which the cap formulas need.</p>`;
  const nm=new Map(P.map(p=>[p.u,p]));
  let agree=0,tot=0; const rows=D.h2h.map(([a,b,w,n])=>{const A=nm.get(a),B=nm.get(b); const fav=A.th>=B.th?a:b; const favWins=A.th>=B.th?w:n-w; agree+=favWins; tot+=n; return {a,b,w,n,fav,favWins}}).sort((x,y)=>y.n-x.n);
  $("#h2hBox").innerHTML=`<h3>Turkish players on the same maps</h3>
  <p class="small ink2">Pairs of TR top-${P.length} players who played at least 5 of the same games. The higher-rated player outscored the other on <b class="mono">${tot?(agree/tot*100).toFixed(0):"–"}%</b> of ${fmt(tot)} shared games. That’s in-sample, so it checks consistency, not prediction.</p>
  <div class="tablebox" style="max-height:260px"><table><thead><tr><th>Pair</th><th class="n">Shared</th><th class="n">Higher-rated won</th></tr></thead><tbody>${rows.slice(0,40).map(r=>`<tr><td>${r.fav} <span class="muted">vs</span> ${r.fav===r.a?r.b:r.a}</td><td class="n">${r.n}</td><td class="n">${r.favWins} / ${r.n}</td></tr>`).join("")}</tbody></table></div>`;
}

// ---------- map predictor (needs serve.py; keys stay on the server)
const SRC={played:["m","from fetched matches"],samples:["s","from o!TR scores"],sr_only:["warn","star rating only"]};
const savePool=()=>store.set("pool",POOL);
async function lookup(id,mods){
  const r=await fetch(`/api/map?id=${encodeURIComponent(id)}&mods=${encodeURIComponent(mods)}&data=${DS}`);
  const d=await r.json(); if(!r.ok||d.error) throw new Error(d.error||"Lookup failed"); return d;
}
async function addMaps(list){
  const btns=$$("#addMap button"); btns.forEach(b=>b.disabled=true);
  let done=0, errs=[];
  for(const {id,mods} of list){
    $("#poolMsg").textContent=`Looking up ${done+1} of ${list.length}… (about 4 s per new map, to stay inside the API rate limits)`;
    try{const d=await lookup(id,mods); POOL=POOL.filter(m=>!(m.id===d.id&&m.mods===d.mods)); POOL.push(d);}
    catch(e){errs.push(`${id} ${mods}: ${e.message}`)}
    done++; savePool(); renderPool();
  }
  btns.forEach(b=>b.disabled=false);
  $("#poolMsg").textContent=errs.length?errs.join(" · "):`${POOL.length} maps in the pool.`;
  $("#poolMsg").style.color=errs.length?"var(--bad)":"";
}
function renderPool(){
  if(!$("#poolTbl")) return;
  if(!POOL.length && S.poolMode==="maps") S.poolMode="level";
  syncPoolMode();
  const best=[...P].sort((a,b)=>b.th-a.th)[0];
  const mexp=(th,m)=>Math.round(1e6*shareM(th,m)*m.mult);
  const pexp=(p,m)=>Math.round(1e6*shareP(p,m)*m.mult);
  const tagCell=m=>m.tags?(m.tags.length?m.tags.map(t=>`<span class="chip">${t}</span>`).join(" "):"<span class='muted small'>balanced</span>"):"<span class='muted small' title='Added before skill profiles existed. Remove and add again to profile it.'>–</span>";
  $("#poolTbl tbody").innerHTML=POOL.length?POOL.map((m,i)=>{const [c,t]=SRC[m.status];
    return `<tr title="${m.label}"><td class="mono">${m.mods}${m.freemod?" <span class='muted small'>as HD</span>":""}</td><td style="white-space:normal;min-width:220px"><a href="https://osu.ppy.sh/b/${m.id}" target="_blank" rel="noopener">${m.title}</a></td><td class="n">${m.sr.toFixed(2)}</td>
    <td><span class="chip ${c}">${t}</span>${m.status==="sr_only"?`<div class="small" style="color:var(--warn);white-space:normal;max-width:240px">${m.label}</div>`:""}</td>
    <td style="white-space:normal;min-width:150px">${tagCell(m)}</td>
    <td class="n">${fmt(mexp(0,m))}</td><td class="n">${fmt(pexp(best,m))}</td><td><button class="xbtn" data-i="${i}" aria-label="Remove map">×</button></td></tr>`}).join("")
    :`<tr><td colspan="8" class="muted" style="white-space:normal">No maps yet. Add one above, or load the OTR26 finals pool as an example.</td></tr>`;
  $$("#poolTbl .xbtn").forEach(b=>b.onclick=()=>{POOL.splice(+b.dataset.i,1);savePool();renderPool();update()});
  const miss=POOL.filter(m=>m.status==="sr_only");
  $("#poolWarn").innerHTML=miss.length?`<div class="banner"><b>${miss.length} of ${POOL.length} maps</b> ${miss.length===1?"is":"are"} not on o!TR (or ${miss.length===1?"has":"have"} no o!TR scores with these mods) and ${miss.length===1?"was":"were"} estimated from star rating only: ${miss.map(m=>`${m.title.split(" [")[0]} (${m.mods})`).join(", ")}. Expect bigger misses on ${miss.length===1?"it":"those"}.</div>`:"";
  renderPoolPlayers();
}
function renderPoolPlayers(){
  const q=($("#pq").value||"").toLowerCase();
  let rows=[...P].sort((a,b)=>b.th-a.th); rows=q?rows.filter(p=>p.u.toLowerCase().includes(q)):rows.slice(0,40);
  if(!POOL.length){$("#ppool thead").innerHTML="";$("#ppool tbody").innerHTML=`<tr><td class="muted">Add maps to see expected scores.</td></tr>`;return;}
  const ex=(p,m)=>Math.round(1e6*shareP(p,m)*m.mult);
  const top=POOL.map(m=>Math.max(...rows.map(p=>ex(p,m))));
  $("#ppool thead").innerHTML=`<tr><th>Player</th><th class="n">Pool avg</th>${POOL.map(m=>`<th class="n" title="${m.title}">${m.mods}${m.status==="sr_only"?" ⚠":""}<br><span class="muted" style="text-transform:none;letter-spacing:0">${m.sr.toFixed(2)}★</span></th>`).join("")}</tr>`;
  $("#ppool tbody").innerHTML=rows.map(p=>{const v=POOL.map(m=>ex(p,m));
    return `<tr><td>${p.u} <span class="muted small">${p.meas?"":"est."}</span></td><td class="n">${fmt(d3.mean(v))}</td>${v.map((x,i)=>`<td class="n ${x===top[i]?"best":""}">${fmt(x)}</td>`).join("")}</tr>`}).join("");
}
function initPredictor(){
  $("#addMap").onsubmit=e=>{e.preventDefault();const id=$("#mapId").value.trim();if(!id)return;addMaps([{id,mods:$("#mapMods").value}]).then(()=>{$("#mapId").value="";update()})};
  $("#exBtn").onclick=async()=>{const ex=await (await fetch("/api/example")).json(); await addMaps(ex.map(m=>({id:String(m.id),mods:m.mods}))); update()};
  $("#clrBtn").onclick=()=>{POOL=[];savePool();renderPool();update()};
  $("#pq").oninput=renderPoolPlayers;
}

// ---------- rate any player (needs serve.py); values for rated players show on each formula page
function renderRated(){
  if(!$("#rated")) return;
  $("#rated tbody").innerHTML=RATED.length?RATED.map((p,i)=>{
    const chip=p.measured?`<span class="chip m">${p.n} scores · ${p.m} matches</span>`:`<span class="chip x">${p.on_otr?"no recent matches":"not on o!TR"} · from pp</span>`;
    return `<tr title="${(p.label||"")+(p.warn&&p.warn.length?" "+p.warn.join(" "):"")}"><td><a href="https://osu.ppy.sh/users/${p.id}" target="_blank" rel="noopener">${p.u}</a> <span class="muted small">${p.country||""}</span>${p.warn&&p.warn.length?` <span style="color:var(--warn)" title="${p.warn.join(" ")}">⚠</span>`:""}</td>
    <td class="n">${p.gr?fmt(p.gr):"–"}</td><td class="n">${fmt(p.pp)}</td><td class="n">${p.th.toFixed(2)} <span class="muted">± ${p.sd.toFixed(2)}</span></td><td>${chip}</td>
    <td class="n">${fmt(Math.round(1e6*share(p.th)))}</td><td><button class="xbtn" data-i="${i}" aria-label="Remove player">×</button></td></tr>`}).join("")
    :`<tr><td colspan="7" class="muted">No players rated yet.</td></tr>`;
  $$("#rated .xbtn").forEach(b=>b.onclick=()=>{RATED.splice(+b.dataset.i,1);store.set("rated",RATED);renderRated()});
}
function initRate(){
  $("#rateForm").onsubmit=async e=>{e.preventDefault();const who=$("#rateU").value.trim();if(!who)return;
    $("#rateBtn").disabled=true;$("#rateMsg").style.color="";$("#rateMsg").textContent=`Rating ${who}… a new player takes up to a minute (one request per match, inside the API rate limits).`;
    try{const r=await fetch(`/api/player?u=${encodeURIComponent(who)}&data=${DS}`);const d=await r.json();if(!r.ok||d.error)throw new Error(d.error||"Lookup failed");
      d.meas=d.measured; RATED=RATED.filter(p=>p.id!==d.id); RATED.unshift(d); store.set("rated",RATED);
      $("#rateMsg").textContent=d.label+(d.warn.length?" "+d.warn.join(" "):"")+" Their value under each formula is on that formula’s page."; $("#rateU").value=""; renderRated();
    }catch(err){$("#rateMsg").style.color="var(--bad)";$("#rateMsg").textContent=err.message}
    $("#rateBtn").disabled=false;};
}

// =====================================================================  formula pages
function renderEq(){
  if(!$("#eqO")) return;
  const re=rankFor(S.cap/2), pp=ppAt(re), th=thTyp(re);
  $("#eqO").textContent=`2 × #${fmt(re)} · ${fmt(pp)}pp`;
  $("#eqS").textContent=`${fmt(S.cap/2)} each · ${fmt(Math.round(2e6*share(th)/1000))}k per map on ${poolActive()?"the pool":S.pool.toFixed(2)+"★"}`;
}
function renderVerdict(){
  const d=fairness(FORM,S.K), r1=stars[0], t=starTest(r1), re=rankFor(S.cap/2);
  const cls=isNaN(d.dev)?"no":d.dev<=.03?"ok":d.dev<=.08?"mid":"no";
  const kTxt=FORM==="skillpp"?"":`, K = ${fmt(S.K)}`;
  const tests=stars.slice(1).map(p=>({p,t:starTest(p)})).filter(x=>x.t.ok); // the top star has its own box
  const worst=tests.length?tests.reduce((a,b)=>Math.abs(b.t.win-.5)>Math.abs(a.t.win-.5)?b:a):null;
  const note={skill:'Fair by construction inside the model. In practice it is only as fair as the ratings are accurate.',
    skillpp:`Includes a ceiling of ${fmt(sppCeiling())} so the strongest player can still register.`,
    rank:'Uses global rank only. Players who outplay their rank are not seen.',
    hybrid:`Rank value plus ${S.lam.toFixed(2)} × the measured form bonus.`}[FORM];
  $("#verdict").innerHTML=`<div class="card vbox"><span class="small muted">Average drift of the top 20 stars’ best teams</span>
    <div class="big">±${isNaN(d.dev)?"–":(d.dev*100).toFixed(1)}<small>% from 50%</small></div>
    <span><span class="pill ${cls}">${cls==="ok"?"fair":cls==="mid"?"close":"uneven"}</span> <span class="small muted">${d.blocked?d.blocked+" of 20 stars cannot register":"all 20 stars can register"}</span></span>
    <span class="small muted">${note}</span></div>
   <div class="card vbox"><span class="small muted">${r1.u} at the cap</span>
    <div class="big">${t.ok?(t.win*100).toFixed(0)+"<small>% of maps</small>":"<small>cannot register</small>"}</div>
    <span class="small ink2">${t.ok?`Best partner #${fmt(t.rp)} (${fmt(ppAt(t.rp))}pp) vs two players ranked #${fmt(re)}`:`Would need a partner ranked #${fmt(t.need)}`}${kTxt?` (${kTxt.slice(2)})`:""}.</span>
    ${FORM==="skillpp"&&t.ok&&t.win>.52?(S.c<0?`<span class="small muted">Edge bend c = ${S.c.toFixed(2)} gives him a stronger partner than the fairest setting. At c = 0 or above he is held at the #${fmt(S.limit)} limit, the smallest edge this cap allows.</span>`:`<span class="small muted">At this cap no formula can do better while letting ${r1.u} in. A higher cap, or a ×${raikoHandicap().toFixed(3)} multiplier on his match scores, evens it.</span>`):""}</div>
   <div class="card vbox"><span class="small muted">Furthest from fair, other stars</span>
    <div class="big">${worst?(worst.t.win*100).toFixed(0)+"<small>% of maps</small>":"<small>–</small>"}</div>
    <span class="small ink2">${worst?`${worst.p.u} with a #${fmt(worst.t.rp)} partner`:"No star can register at these settings."}</span></div>`;
}
function renderStars(){
  $("#stars tbody").innerHTML=stars.map(p=>{const t=starTest(p);
    const w=t.ok?t.win:null; const cls=w==null?"no":Math.abs(w-.5)<=.03?"ok":Math.abs(w-.5)<=.08?"mid":"no";
    return `<tr><td>${p.u} <span class="muted small">#${fmt(p.gr)}</span></td><td class="n">${fmt(t.vs)}</td><td class="n">${t.ok?"#"+fmt(t.rp):"<span class='muted'>needs #"+fmt(t.need)+"</span>"}</td><td class="n"><span class="pill ${cls}">${w==null?"can’t register":(w*100).toFixed(0)+"%"}</span></td></tr>`}).join("");
}
function renderK(){
  const el=$("#kchart"); if(!el) return; el.innerHTML="";
  const W=Math.min(560,el.clientWidth||520),H=260,m={l:44,r:12,t:12,b:34};
  const fs=FORM==="hybrid"?["rank","hybrid"]:["rank"];
  const ser=fs.map(f=>({f,pts:Kgrid.map(K=>({K,...fairness(f,K)}))}));
  const main=ser[ser.length-1];
  const x=d3.scaleLog().domain([1,30001]).range([m.l,W-m.r]);
  const ymax=Math.max(.05,d3.max(ser.flatMap(s=>s.pts),d=>isNaN(d.dev)?0:d.dev))*1.1;
  const y=d3.scaleLinear().domain([0,ymax]).range([H-m.b,m.t]);
  const svg=d3.select(el).append("svg").attr("viewBox",`0 0 ${W} ${H}`).attr("width","100%");
  svg.append("g").attr("class","grid").attr("transform",`translate(${m.l},0)`).call(d3.axisLeft(y).ticks(5).tickSize(-(W-m.l-m.r)).tickFormat("")).select(".domain").remove();
  svg.append("g").attr("class","axis").attr("transform",`translate(0,${H-m.b})`).call(d3.axisBottom(x).tickValues([1,11,101,1001,10001]).tickFormat(d=>fmt(d-1)));
  svg.append("g").attr("class","axis").attr("transform",`translate(${m.l},0)`).call(d3.axisLeft(y).ticks(5).tickFormat(d=>"±"+(d*100).toFixed(0)+"%"));
  svg.append("text").attr("x",(m.l+W-m.r)/2).attr("y",H-4).attr("text-anchor","middle").text("K");
  const xm=i=>x(Kgrid[i]+1);
  main.pts.forEach((d,i)=>{if(d.blocked>0){const l=i>0?(xm(i-1)+xm(i))/2:xm(i), r=i<Kgrid.length-1?(xm(i)+xm(i+1))/2:xm(i);
    svg.append("rect").attr("x",l).attr("width",Math.max(1,r-l)).attr("y",m.t).attr("height",H-m.b-m.t).attr("fill","var(--surface-2)")}});
  const line=d3.line().defined(d=>!isNaN(d.dev)).x(d=>x(d.K+1)).y(d=>y(d.dev));
  const col={rank:FORM==="hybrid"?"var(--pt-muted)":"var(--s1)",hybrid:"var(--s1)"};
  ser.forEach(s=>svg.append("path").attr("d",line(s.pts)).attr("fill","none").attr("stroke",col[s.f]).attr("stroke-width",s===main?2:1.5).attr("stroke-dasharray",s===main?null:"4 3"));
  svg.append("line").attr("x1",x(S.K+1)).attr("x2",x(S.K+1)).attr("y1",m.t).attr("y2",H-m.b).attr("stroke","var(--accent)").attr("stroke-width",1.5);
  svg.append("text").attr("x",x(S.K+1)+5).attr("y",m.t+10).text("K = "+fmt(S.K)).style("fill","var(--ink)");
  const pts=ser.flatMap(s=>s.pts.map(d=>({...d,f:s.f}))).filter(d=>!isNaN(d.dev));
  svg.append("g").selectAll("circle").data(pts).join("circle").attr("cx",d=>x(d.K+1)).attr("cy",d=>y(d.dev)).attr("r",8).attr("fill","transparent")
    .on("mousemove",(e,d)=>showTip(e,`${NAME[d.f]}, K = ${fmt(d.K)}<br>average drift ±${(d.dev*100).toFixed(1)}% from 50%${d.blocked?`<br>${d.blocked} star(s) cannot register`:""}`)).on("mouseleave",hideTip);
  const b=bestK(main.f);
  $("#kNote").innerHTML=`Grey bands: at that K some star needs a partner worse than #${fmt(S.limit)}. Fairest K at this cap: <b class="mono">${b?fmt(b.K):"none"}</b>${b?` (±${(b.dev*100).toFixed(1)}%)`:""}.`;
}
function parseEntry(s){
  s=(s||"").trim();
  const mp=s.match(/^([\d,.]+)\s*pp$/i);
  if(mp){const pp=+mp[1].replace(/[,]/g,""); return {u:fmt(pp)+"pp",gr:rankFromPP(pp),ppIn:pp,th:null,typ:true}}
  const m=s.match(/^#?\s*([\d,.]+)$/);
  if(m){const r=+m[1].replace(/[,.]/g,""); const hit=P.find(p=>p.gr===r); return hit?hit:{u:"#"+fmt(r),gr:r,th:null,typ:true}}
  return P.find(p=>p.u.toLowerCase()===s.toLowerCase())||RATED.find(p=>p.u.toLowerCase()===s.toLowerCase())||null;
}
function renderTeam(){
  const a=parseEntry($("#t1").value), b=parseEntry($("#t2").value), out=$("#teamOut");
  if(!a||!b){out.innerHTML=`<p class="small" style="color:var(--bad)">Type a TR top-${P.length} name from the list, a player rated on the overview page, a global rank like #45000, or pp like 9500pp.</p>`;return;}
  const th=p=>p.th!=null?p.th:(p.ppIn?thFromPP(p.ppIn):thTyp(p.gr));
  const re=rankFor(S.cap/2), eq=[thTyp(re),thTyp(re)];
  const va=valueOf(a,FORM), vb=valueOf(b,FORM), sum=va+vb, legal=sum<=S.cap;
  const win=mapWin([th(a),th(b)],eq);
  const exp=Math.round(1e6*(share(th(a))+share(th(b))));
  out.innerHTML=`<dl class="kv"><dt>${a.u}</dt><dd>${fmt(va)}</dd><dt>${b.u}</dt><dd>${fmt(vb)}</dd>
  <dt>Team</dt><dd>${fmt(sum)} <span class="pill ${isNaN(sum)?"mid":legal?"ok":"no"}">${isNaN(sum)?"needs a global rank":legal?"legal at cap "+fmt(S.cap):"over cap by "+fmt(sum-S.cap)}</span></dd>
  <dt>Expected team score</dt><dd>${fmt(exp)} per map on ${poolLabel()}</dd>
  <dt>Map win vs two cap players</dt><dd>${(win*100).toFixed(0)}% (two players ranked #${fmt(re)} each)</dd>
  <dt>Skill used</dt><dd>${a.u}: ${th(a).toFixed(2)}${a.typ||!isMeas(a)?" (typical / estimated)":""} · ${b.u}: ${th(b).toFixed(2)}${b.typ||!isMeas(b)?" (typical / estimated)":""}</dd></dl>
  ${[a,b].some(p=>p.gr>maxDataRank)?`<p class="small muted" style="margin-top:.5rem">Ranks beyond #${fmt(maxDataRank)} are outside the data. Their skill is extrapolated from the pp-vs-rank trend.</p>`:""}`;
}

// ---------- wiring
// The skill-pp explainer's figures, worked out for the loaded dataset at fixed reference settings
// (20,000 cap, this dataset's typical pool level, c = 0, pp floor on), so they never go stale.
function renderSppRef(){
  if(FORM!=="skillpp"||!$("#refCeil")) return;
  const keep={cap:S.cap,pool:S.pool,poolMode:S.poolMode,c:S.c,ppFloor:S.ppFloor};
  const lvl=+D.pool.median.toFixed(2), pct=x=>(x*100).toFixed(1)+"%", W=["no","one","two","three","four","five","six","seven","eight","nine","ten"];
  const names=a=>a.length<2?a.join(""):a.slice(0,-1).join(", ")+" and "+a[a.length-1];
  try{
    Object.assign(S,{cap:20000,pool:lvl,poolMode:"level",c:0,ppFloor:true});
    const meas=P.filter(isMeas).sort((x,y)=>y.th-x.th), r1=meas[0], ceil=sppCeiling();
    const bindPP=ppEq()+(ceil-S.cap/2)/SPP.a;           // c = 0: value is straight in skill-pp
    const binders=meas.filter(p=>vPP(sppOf(p))>ceil);
    const wins=binders.map(p=>starTest(p)).map(x=>x.ok?x.win:null);
    const ex=meas.slice(1,10).filter(p=>p.pp).sort((x,y)=>skillPP(y.th)/y.pp-skillPP(x.th)/x.pp)[0];
    const uncap=Math.ceil((SPP.a*skillPP(r1.th)+SPP.b+SPP.a*ppAt(S.limit)+SPP.b)/500)*500;
    const tag=`In the ${(D.dataset||{}).label||"current"} data`;
    $("#refPlays").textContent=`${tag}, ${r1.u} plays like a ${fmt(Math.round(skillPP(r1.th)/100)*100)}pp player`+
      (ex?`, and ${ex.u} like ${fmt(Math.round(skillPP(ex.th)/100)*100)}pp instead of their ${fmt(Math.round(ex.pp/50)*50)}pp.`:".");
    const others=wins.slice(1).filter(w=>w!=null);
    $("#refCeil").textContent=`At a 20,000 cap it binds above about ${fmt(Math.round(bindPP/100)*100)} skill-pp, which today is ${W[binders.length]||binders.length} player${binders.length===1?"":"s"}: ${names(binders.map(p=>p.u))}. `+
      (binders.length?`Even with the weakest allowed partner, their skill exceeds two cap-level players, so no formula can make their teams even. ${r1.u}’s team still wins about ${Math.round((wins[0]||0)*100)}% of maps on a ${lvl.toFixed(2)}★ pool`+
      (others.length?(()=>{const lo=Math.round(Math.min(...others)*100), hi=Math.round(Math.max(...others)*100);
        return others.length===1?`; the other one lands at ${lo}%. `:`; the other ${W[others.length]||others.length} land at ${lo===hi?`about ${lo}`:`${lo}–${hi}`}%. `;})():". "):"")+
      `From a cap of about ${fmt(uncap)} ${r1.u} fits without the ceiling.`;
    const below=meas.filter(p=>p.pp&&skillPP(p.th)<p.pp).length;
    const dOn=fairness("skillpp",0).dev; S.ppFloor=false; const dOff=fairness("skillpp",0).dev; S.ppFloor=true;
    $("#refFloor").textContent=`${tag}, ${below} of the ${meas.length} measured players score below what their pp predicts, and they are counted at their pp. The cost is fairness for their teams, which come out weaker than their value says. On a ${lvl.toFixed(2)}★ pool at a 20,000 cap the stars’ average drift goes from ±${pct(dOff)} with the floor off to ±${pct(dOn)} with it on.`;
    const bend=[0,-0.5,-1].map(c=>{S.c=c; return fairness("skillpp",0).dev});
    $("#refBend").textContent=`On a ${lvl.toFixed(2)}★ pool at a 20,000 cap the stars’ average drift is ±${pct(bend[0])} at c = 0, ±${pct(bend[1])} at c = −0.5 and ±${pct(bend[2])} at c = −1 (${(D.dataset||{}).label||"current"} data).`;
  } finally { Object.assign(S,keep); }
}
function update(){
  AF=affine(S.K); save(); syncOut(); rowsComputed(); renderTable();
  if(FORM){renderEq(); renderVerdict(); renderStars(); renderK(); renderTeam();}
  else {renderRated(); renderMap(); if(S.sel) renderDetail();}
}
buildHead();
if(FORM){
  renderSppRef();
  $("#plist").innerHTML=P.concat(RATED).map(p=>`<option value="${p.u}">`).join("");
  $("#t1").oninput=renderTeam; $("#t2").oninput=renderTeam;
} else {
  renderFacts(); initPredictor(); initRate(); renderPool(); renderPP(); renderTrust();
  fetch("/api/health").then(r=>r.ok?r.json():null).catch(()=>null).then(h=>{if(h&&h.ok) return;
    $$("#addMap button, #addMap input, #addMap select").forEach(x=>x.disabled=true);
    $("#poolMsg").textContent="Map lookups need the dashboard server (python serve.py, or the hosted copy). This copy is read-only.";
    $("#rateBtn").disabled=true;$("#rateU").disabled=true;$("#rateMsg").textContent="Rating players needs the dashboard server (python serve.py, or the hosted copy).";});
}
update();
addEventListener("resize",()=>{clearTimeout(window.__rz);window.__rz=setTimeout(()=>{renderPP();renderK();renderMap();if(S.sel)renderDetail()},200)});
})();
