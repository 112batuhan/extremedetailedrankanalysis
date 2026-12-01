// Shared by every dashboard page. <body data-page="overview|skillpp|ppcurve|rank|hybrid|skill"> picks what renders.
// Overview: formula-independent ratings, map predictor, rate any player, charts, validation, method.
// Formula pages: that formula's fairness, values, team checker and only the settings it depends on.
(async function(){
const PAGE = document.body.dataset.page || "overview";
// draft3.html: drafted 3v3 teams, no cap and no value formula
const DRAFT = PAGE==="draft";
// ppbws.html: the pp curve formula on BWS pp (badge-weighted). It runs as the pp curve formula everywhere,
// with its own saved settings (keyed by PAGE) and BWS pp in place of own pp.
const BWS = PAGE==="ppbws";
const FORM = PAGE==="overview"||DRAFT ? null : BWS ? "ppcurve" : PAGE;
// Team size: 2 (the formula pages) or 3 (their "3" siblings, e.g. skillpp3.html). The value formulas are the
// same; the cap, the equal cap team (cap/N each) and the skill-pp ceiling scale with N.
const N = (FORM && document.body.dataset.size==="3") || DRAFT ? 3 : 2;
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
(function sizeSwitch(){
  // Team size sits next to the data switch on formula pages: each formula has a 2-player and a 3-player page.
  const ds=document.querySelector(".bar .dsw"); if(!FORM||!ds) return;
  const box=document.createElement("div"); box.className="ctl";
  const href=n=>`${PAGE}${n===3?"3":""}.html${location.search}`;
  box.innerHTML=`<label>Team size</label><div class="seg" role="group" aria-label="Players per team">${[2,3].map(n=>
    `<a href="${href(n)}"${n===N?' aria-current="page"':""}>${n} players</a>`).join("")}</div>`;
  ds.after(box);
})();
const store = {
  get(k,d){try{const v=JSON.parse(localStorage.getItem(k)); return v==null?d:v}catch(e){return d}},
  set(k,v){try{localStorage.setItem(k,JSON.stringify(v))}catch(e){}}
};
// cap, pool and the floor rank are shared across pages so formulas compare at the same settings; K, λ, c, pp floor are per formula
// Floor rank: the weakest global rank a team may register. It sets the skill-pp ceiling, which partners are legal
// and the "weakest teammate" in the 3-player shapes. Stops are log-spaced; #150,000 is the tournament's rule.
const FLOORS = [20000,30000,40000,50000,60000,75000,100000,125000,150000,200000,250000,300000,400000,500000];
// a team of three keeps its own cap (default 30,000 = the same 10,000 per player) and its own per-formula settings
const SH = store.get("tsi.shared",{}), LO = store.get("tsi."+PAGE+(N===3?"3":""),{});
const S = {cap:(N===3?SH.cap3||30000:SH.cap||20000), K:0, pool:SH.pool||+D.pool.median.toFixed(2), poolMode:SH.poolMode||"level",
  lam:LO.lam==null?1:LO.lam, c:LO.c||0, ppFloor:LO.ppFloor==null?true:LO.ppFloor, // pp curve defaults (2 players) fitted on 2026-12-01 to: 10,000pp worth exactly 10,000; Raikouhou's partner #60–80k (gets ~#69k);
  // spray-'s partner #40–60k (gets ~#50k). Shinkiro's #40–60k target can't be met from pp alone (gets ~#19k).
  pcT:LO.pcT>0?LO.pcT:(N===3?11000:13550), pcW:LO.pcT>0&&LO.pcW>0?LO.pcW:500, pcM:LO.pcT>0&&LO.pcM>=0?LO.pcM:(N===3?0.81:0.08),
  f:FORM||"skillpp", A:26911, B:1890, limit:FLOORS.includes(SH.floor)?SH.floor:150000, sel:null, sort:FORM?"v":"th", dir:-1, src:"all", q:""};
function save(){store.set("tsi.shared",Object.assign(store.get("tsi.shared",{}),{[N===3?"cap3":"cap"]:S.cap,pool:S.pool,poolMode:S.poolMode},FORM==="ppcurve"?{}:{floor:S.limit}));
  if(FORM) store.set("tsi."+PAGE+(N===3?"3":""),{K:S.K,lam:S.lam,c:S.c,ppFloor:S.ppFloor,pcT:S.pcT,pcW:S.pcW,pcM:S.pcM});}
const NAME = {rank:"Rank formula",hybrid:"Hybrid formula",skill:"Skill formula",skillpp:"Skill-pp formula",ppcurve:BWS?"BWS formula":"pp curve formula"};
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

// straight-line fit of the rank formula to typical skill (for the Skill formula and β), always over ranks #50 to #150,000:
// it sets the formula's scale, so it stays put when the floor rank moves
const AFF_LIMIT = 150000;
function affine(K){
  const xs=[],ys=[];
  for(let i=0;i<=60;i++){const r=Math.exp(Math.log(50)+i/60*(Math.log(AFF_LIMIT)-Math.log(50)));xs.push(share(thTyp(r)));ys.push(vRank(r,K));}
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
// Bend coefficient c, anchored at the equal cap team (pp_eq): with e = 1 + c, value = cap/N + (0.75·pp_eq/e)·((pp/pp_eq)^e − 1).
// c = 0 is the straight formula; c = −1 is the old log form. The equal cap team is cap/N each for every c, so only the edges move.
const ppEq = () => (S.cap/N-SPP.b)/SPP.a;
const vPP = pp => {const e=1+(S.c||0), q=ppEq(), s=SPP.a*q; // e = 1 is the straight formula
  return Math.abs(e)<1e-9 ? S.cap/N + s*Math.log(pp/q) : S.cap/N + (s/e)*(Math.pow(pp/q,e)-1)};
// the most a player may be worth: what is left after N−1 teammates at the #limit floor
const sppCeiling = () => S.cap - (N-1)*vPP(ppAt(S.limit));
// With the floor on, a measured player who scores below what their pp predicts is counted at their own pp,
// and players without match data use their pp.
const ownPP = p => p.pp || p.ppIn || ppAt(p.gr);
const isMeas = p => !!(p.meas || p.measured);
// BWS (badge-weighted seeding): seed = global rank ^ (0.9937 ^ (badges²)). Badge counts come from
// fetch_badges.py, which reads only the top 150 profiles by pp; everyone below counts as 0 badges.
// BWS pp = own pp plus what moving from global rank to the BWS rank is worth on the BWS rank↔pp curve:
// own pp + bwsAt(BWS rank) − bwsAt(rank); exactly own pp without badges.
// bwsAt is model.bws_pp (fetch_badges.py): a cubic in ln rank fitted on the TR snapshot plus the global top 50,
// so it holds up to #1, where the dashboard's straight pp_rank line runs thousands of pp low.
// Without it (older data files) the pp_rank line is used.
const BWSC = M.bws_pp && M.bws_pp.c;
const bwsAt = r => { const x=Math.log(r); return BWSC ? BWSC[0]+x*(BWSC[1]+x*(BWSC[2]+x*BWSC[3])) : M.pp_rank[0]+M.pp_rank[1]*x; };
const badgesOf = p => p.bd||0;
const bwsRank = p => p.gr ? Math.pow(p.gr, Math.pow(0.9937, badgesOf(p)**2)) : NaN;
const bwsPP = p => { const own=ownPP(p); return badgesOf(p)&&p.gr ? own + bwsAt(bwsRank(p)) - bwsAt(p.gr) : own; };
// the pp a value formula on the pp curve pages is fed: BWS pp on the BWS page, own pp otherwise
const costPP = p => BWS ? bwsPP(p) : ownPP(p);
if(BWS){ const c=M.bws_pp||{};
  $$("[data-bws=n]").forEach(x=>x.textContent=fmt(D.players.filter(p=>p.bd>0).length));
  $$("[data-bws=rmse]").forEach(x=>x.textContent=fmt(c.rmse));
  $$("[data-bws=pts]").forEach(x=>x.textContent=fmt(c.n)); }
function sppOf(p){
  const own = ownPP(p);
  if(isMeas(p)){const s=skillPP(p.th); return S.ppFloor? Math.max(s,own) : s;}
  return (!S.ppFloor && p.th!=null) ? skillPP(p.th) : own;
}
// pp curve formula, from own pp only, one smooth formula (no knee, no pieces). Three numbers set on the page:
//   t  the turn: the pp where the bend is at its middle
//   w  the turn width, an exponential scale in pp: below the turn the discount grows like exp((pp − t)/w),
//      so a small w keeps value ≈ pp until just before t and then turns sharply
//   m  the slope after the turn: what each extra pp is worth well above t (0 to 1)
// value = pp − (1 − m) · w · ln(1 + exp((pp − t)/w))
// Its slope is 1 − (1 − m)/(1 + exp(−(pp − t)/w)): about 1 well below t, m well above, smooth in between,
// and never below m, so more pp never costs less.
const PC_TOP = (()=>{ let t=0; for(const p of D.players){ const v=costPP(p); if(v>t) t=v; } return t; })();
const softplus = z => z>30 ? z : Math.log1p(Math.exp(z));
const vPow = pp => pp - (1-S.pcM)*S.pcW*softplus((pp-S.pcT)/S.pcW);
// where the turn visibly starts: the slope is down 10% of the way to m (σ = 0.1 → pp = t − w·ln 9)
const PC_START = Math.log(9);
// the slope after the turn that makes the top-pp player worth v (clamped to 0–1)
const pcMfor = v => clamp(1-(PC_TOP-v)/(S.pcW*softplus((PC_TOP-S.pcT)/S.pcW)), 0, 1);
// what is left for each teammate of the top-pp player, and the typical rank worth that
const pcLeft = () => (S.cap-vPow(PC_TOP))/(N-1);
const pcFloor = () => { const v=pcLeft(); return v>0 ? rankFor(v,"ppcurve") : 5e7; };
if(FORM==="ppcurve") Object.defineProperty(S,"limit",{get:pcFloor, set(){}, enumerable:true});
function valueTyp(r,f=S.f,K=S.K,af=AF){return f==="skillpp"? vPP(ppAt(r)) : f==="ppcurve"? vPow(ppAt(r)) : f==="skill"? af.alpha+af.beta*share(thTyp(r)) : vRank(r,K)}
function valueOf(p,f=S.f,K=S.K,af=AF,lam=S.lam){ // p: {gr, th?, ppIn?}
  if(f==="skillpp") return Math.min(vPP(sppOf(p)), sppCeiling());
  if(f==="ppcurve") return vPow(costPP(p));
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
const FAIR = (f,K) => N===3 ? fairness3(f,K) : fairness(f,K);
function bestK(f){let best=null;for(const K of Kgrid){const r=FAIR(f,K);if(r.blocked===0&&(!best||r.dev<best.dev))best={K,...r};}return best;}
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
// pp curve: drift of the stars' best teams for each slope-after-the-turn m at the current turn and width
const MGRID = d3.range(0, 1.001, 0.05).map(x=>+x.toFixed(2));
function mScan(){ const keep=S.pcM; try{ return MGRID.map(v=>{S.pcM=v; return {m:v,...FAIR("ppcurve",0)};}); } finally { S.pcM=keep; } }
function bestM(){ let b=null; for(const r of mScan()) if(r.blocked===0&&(!b||r.dev<b.dev)) b=r; return b; }
// typed numbers: only positive values are taken, so a half-typed field never breaks the page
[["pcT",0,Infinity],["pcW",0,Infinity],["pcM",1,1]].forEach(([key,zeroOk,max])=>{ const el=$("#"+key); if(!el) return; el.value=S[key];
  el.oninput=e=>{ const v=parseFloat(e.target.value); if(isFinite(v)&&v<=max&&(v>0||(zeroOk&&v===0))){ S[key]=v; update(); } }; });
if($("#Mbest")) $("#Mbest").onclick=()=>{const b=bestM(); if(b){S.pcM=b.m; $("#pcM").value=b.m; update()}};
const bind=(id,key,ev="oninput",read=e=>+e.target.value)=>{const el=$("#"+id); if(!el) return;
  if(el.type==="checkbox") el.checked=S[key]; else el.value=S[key]; el[ev]=e=>{S[key]=read(e);update()};};
(function floorControl(){
  const cap=$("#cap"); if(!FORM||FORM==="ppcurve"||!cap) return;
  const box=document.createElement("div"); box.className="ctl";
  box.innerHTML=`<label for="floor">Floor rank</label><div class="row"><input id="floor" type="range" min="0" max="${FLOORS.length-1}" step="1"><output id="floorO" class="floor-o"></output></div>`;
  cap.closest(".ctl").after(box);
  const el=box.querySelector("input"); el.value=FLOORS.indexOf(S.limit);
  el.oninput=e=>{S.limit=FLOORS[+e.target.value]; update()};
})();
bind("cap","cap"); bind("pool","pool"); bind("lam","lam"); bind("bend","c");
bind("ppFloor","ppFloor","onchange",e=>e.target.checked);
function syncOut(){
  const set=(id,t)=>{const el=$("#"+id); if(el) el.textContent=t;};
  set("capO",fmt(S.cap)); set("KO",fmt(S.K));
  // floor readout: rank and its pp on one line, so the control keeps the bar's row height; its value is in the tooltip
  if($("#floorO")){ $("#floorO").innerHTML=`#${fmt(S.limit)} <span class="muted">· ${fmt(ppAt(S.limit))}pp</span>`;
    $("#floorO").title=`The weakest rank a team may register: a typical #${fmt(S.limit)} player has ${fmt(ppAt(S.limit))}pp and is worth ${fmt(valueTyp(S.limit))} here`;
    $("#floor").setAttribute("aria-valuetext",`#${fmt(S.limit)}, ${fmt(ppAt(S.limit))}pp`); }
  // every "#150,000" in the page copy follows the setting
  $$("[data-floor]").forEach(e=>e.textContent="#"+fmt(S.limit)); set("lamO",S.lam.toFixed(2)); set("bendO",(S.c>0?"+":"")+(S.c||0).toFixed(2));
  if($("#Kbest")){const b=bestK(kForm); $("#Kbest").disabled=!b||b.K===S.K; $("#Kbest").textContent=b&&b.K===S.K?"At fairest K":"Use fairest K"+(b?` (${fmt(b.K)})`:"");}
  if(FORM==="ppcurve"){
    const lim=S.limit, left=pcLeft();
    if($("#pcFloorO")) $("#pcFloorO").innerHTML=left>0?`#${fmt(lim)} <span class="muted">· ${fmt(ppAt(lim))}pp</span>`:`<span style="color:var(--bad)">none fits</span>`;
    // live constants wherever the page prints them
    $$("[data-pc=t]").forEach(x=>x.textContent=fmt(S.pcT)); $$("[data-pc=w]").forEach(x=>x.textContent=fmt(S.pcW));
    $$("[data-pc=start]").forEach(x=>x.textContent=fmt(S.pcT-PC_START*S.pcW)); $$("[data-pc=v10]").forEach(x=>x.textContent=fmt(vPow(S.cap/N))); $$("[data-pc=half]").forEach(x=>x.textContent=fmt(S.cap/N));
    $$("[data-pc=m]").forEach(x=>x.textContent=+S.pcM.toFixed(3));
    $$("[data-pc=T]").forEach(x=>x.textContent=fmt(PC_TOP)); $$("[data-pc=vT]").forEach(x=>x.textContent=fmt(vPow(PC_TOP)));
    $$("[data-pc=cap]").forEach(x=>x.textContent=fmt(S.cap)); $$("[data-pc=floor]").forEach(x=>x.textContent=left>0?"#"+fmt(lim):"no one");
    if($("#Mbest")){const b=bestM(), at=b&&Math.abs(b.m-S.pcM)<1e-9; $("#Mbest").disabled=!b||at; $("#Mbest").textContent=at?"At fairest m":"Use fairest m"+(b?` (${b.m.toFixed(2)})`:"");}
  }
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
  v:{h:"Value",n:1,c:p=>`<b>${fmt(p.v)}</b>`+(p.capped?` <span class="pill mid" title="Held at the ceiling: cap − ${N===3?"2 × ":""}value of #${fmt(S.limit)}">ceiling</span>`:"")},
};
const COLS = {
  overview:["srank","u","cr","gr","pp","th","range","tr","exp","style","n","src"],
  skillpp:["srank","u","cr","pp","th","spp","v","src"],
  rank:["srank","u","cr","gr","th","v","src"],
  hybrid:["srank","u","cr","gr","th","vr","bonus","v","src"],
  skill:["srank","u","cr","gr","th","exp","v","src"],
  ppcurve:["srank","u","cr","gr","pp","th","v","pcd","src"],
  ppbws:["srank","u","cr","gr","pp","bd","bws","bwspp","th","v","pcd","src"],
}[PAGE];
COL.pcd={h:"vs own pp",n:1,c:p=>isNaN(p.pcd)?"–":signed(p.pcd)};
COL.bd={h:"Badges",n:1,c:p=>p.bd?p.bd:"<span class='muted'>0</span>"};
COL.bws={h:"BWS rank",n:1,c:p=>isNaN(p.bws)?"–":p.bd?"#"+fmt(p.bws):`<span class='muted'>#${fmt(p.bws)}</span>`};
COL.bwspp={h:"BWS pp",n:1,c:p=>p.bd?fmt(p.bwspp):`<span class='muted'>${fmt(p.bwspp)}</span>`};
const ROWS = FORM ? P.concat(RATED.map(p=>Object.assign(p,{rated:true,srcKey:"r"}))) : P;
function rowsComputed(){
  [...P].sort((a,b)=>b.th-a.th).forEach((p,i)=>p.srank=i+1);
  ROWS.forEach(p=>{p.exp=Math.round(1e6*shareOf(p));
    if(!FORM) return;
    p.vr=p.gr?vRank(p.gr):NaN; p.v=valueOf(p,FORM);
    if(FORM==="hybrid") p.bonus=p.v-p.vr;
    if(FORM==="ppcurve") p.pcd=p.v-ownPP(p);
    if(BWS){p.bd=p.bd||0; p.bws=bwsRank(p); p.bwspp=bwsPP(p);}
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
  const re=rankFor(S.cap/N), pp=ppAt(re), th=thTyp(re);
  $("#eqO").textContent=`${N} × #${fmt(re)} · ${fmt(pp)}pp`;
  $("#eqS").textContent=`${fmt(S.cap/N)} each · ${fmt(Math.round(N*1e6*share(th)/1000))}k per map on ${poolActive()?"the pool":S.pool.toFixed(2)+"★"}`;
}
function renderVerdict(){
  const d=fairness(FORM,S.K), r1=stars[0], t=starTest(r1), re=rankFor(S.cap/2);
  const cls=isNaN(d.dev)?"no":d.dev<=.03?"ok":d.dev<=.08?"mid":"no";
  const kTxt=FORM==="skillpp"||FORM==="ppcurve"?"":`, K = ${fmt(S.K)}`;
  const tests=stars.slice(1).map(p=>({p,t:starTest(p)})).filter(x=>x.t.ok); // the top star has its own box
  const worst=tests.length?tests.reduce((a,b)=>Math.abs(b.t.win-.5)>Math.abs(a.t.win-.5)?b:a):null;
  const note={skill:'Fair by construction inside the model. In practice it is only as fair as the ratings are accurate.',
    skillpp:`Includes a ceiling of ${fmt(sppCeiling())} so the strongest player can still register.`,
    rank:'Uses global rank only. Players who outplay their rank are not seen.',
    ppcurve:'Uses own pp only. Players who outplay their pp are not seen.',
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
  const tests=stars.map(p=>({p,t:starTest(p)}));
  // pages with #starGrid show each star as a compact two-line cell, wrapping across the width (a few rows tall)
  const grid=$("#starGrid");
  if(grid){
    const k=r=>`#${fmt(r/1000,r<10000?1:0)}k`;
    grid.innerHTML=tests.map(({p,t})=>{ const w=t.ok?t.win:null;
      const bn=BWS&&p.bd?`, ${p.bd} badge${p.bd>1?"s":""}, BWS #${fmt(bwsRank(p))}`:"";
      const tip=t.ok?`${p.u} (#${fmt(p.gr)}${bn}): worth ${fmt(t.vs)}, best partner #${fmt(t.rp)} (${fmt(ppAt(t.rp))}pp), wins ${(w*100).toFixed(1)}% of maps against two equal cap players`
        :`${p.u} (#${fmt(p.gr)}${bn}): worth ${fmt(t.vs)}, can’t register: ${t.need>=4.9e7?"no partner is cheap enough":"needs a partner ranked #"+fmt(t.need)}`;
      return `<div class="sg-cell" role="listitem" title="${tip}"><div class="sg-top"><b>${p.u}</b><span class="pill ${winCls(w)}">${w==null?"out":(w*100).toFixed(0)+"%"}</span></div>
        <div class="sg-sub mono">${fmt(t.vs)} · ${t.ok?"+ "+k(t.rp):(t.need>=4.9e7?"no partner":"needs "+k(t.need))}</div></div>`; }).join("");
    return;
  }
  $("#stars tbody").innerHTML=tests.map(({p,t})=>{
    const w=t.ok?t.win:null; const cls=w==null?"no":Math.abs(w-.5)<=.03?"ok":Math.abs(w-.5)<=.08?"mid":"no";
    return `<tr><td>${p.u} <span class="muted small">#${fmt(p.gr)}</span></td><td class="n">${fmt(t.vs)}</td><td class="n">${t.ok?"#"+fmt(t.rp):"<span class='muted'>"+(t.need>=4.9e7?"no partner cheap enough":"needs #"+fmt(t.need))+"</span>"}</td><td class="n"><span class="pill ${cls}">${w==null?"can’t register":(w*100).toFixed(0)+"%"}</span></td></tr>`}).join("");
}
// Crosshair for a row-vs-column table: pointing at a cell lights its row and column and dims the rest, so one team
// can be followed across the matrix. Pointing at a row name lights the row, at a column number the column.
// Attached once per table; the table body is re-rendered freely underneath it.
function h2hCrosshair(table){
  if(table.dataset.crosshair) return; table.dataset.crosshair="1";
  const clear=()=>{ table.classList.remove("hl"); table.querySelectorAll(".hl-row,.hl-col").forEach(e=>e.classList.remove("hl-row","hl-col")); };
  table.addEventListener("mouseover",ev=>{
    const c=ev.target.closest("td,th"); if(!c||!table.contains(c)) return;
    const tr=c.parentElement, inHead=!!c.closest("thead"), ci=c.cellIndex, nCols=table.tHead.rows[0].cells.length;
    clear(); table.classList.add("hl");
    if(!inHead) tr.classList.add("hl-row");
    if(ci>0 && ci<nCols-1) for(const row of table.rows){ const cell=row.cells[ci]; if(row.cells.length===nCols && cell) cell.classList.add("hl-col"); }
  });
  table.addEventListener("mouseleave",clear);
}
// Star teams against each other (2-player formula pages with #starH2H): each top-20 star registers with the strongest
// partner the cap allows (a typical player at that rank); a cell is the row team's map win against the column team.
// Rows are sorted by the average against the other registered star teams, so a fair cap reads as a pale, flat table.
function renderStarH2H(){
  const el=$("#starH2H"); if(!el) return;
  const teams=stars.map(p=>{ const t=starTest(p); return {p, t, side:t.ok?[p.th,thTyp(t.rp)]:null}; });
  const ok=teams.filter(x=>x.side), out=teams.filter(x=>!x.side);
  const W=ok.map(a=>ok.map(b=>a===b?null:mapWin(a.side,b.side)));
  ok.forEach((a,i)=>{ const ws=W[i].filter(w=>w!=null); a.field=ws.length?d3.mean(ws):null; a.row=W[i]; a.idx=i; });
  ok.sort((a,b)=>b.field-a.field);
  const k=r=>`#${fmt(r/1000,r<10000?1:0)}k`;
  const name=x=>`${x.p.u} + ${x.side?"#"+fmt(x.t.rp):"no partner"}`;
  const cell=(a,b)=>{ if(a===b) return `<td class="n diag">–</td>`; const w=a.row[b.idx];
    return h2hCell(w,`${name(a)} wins ${(w*100).toFixed(1)}% of maps against ${name(b)}`,""); };
  el.innerHTML=`<thead><tr><th scope="col">Row team vs</th>${ok.map((b,j)=>`<th scope="col" class="n" title="${name(b)}">${j+1}</th>`).join("")}<th scope="col" class="n field" title="Average map win against the other star teams">vs field</th></tr></thead>
    <tbody>${ok.map((a,i)=>`<tr><th scope="row" title="${name(a)}"><span class="muted mono">${i+1}</span> ${a.p.u} <span class="muted small mono">+ ${k(a.t.rp)}</span></th>${ok.map(b=>cell(a,b)).join("")}<td class="n field"><span class="pill ${winCls(a.field)}">${a.field==null?"–":(a.field*100).toFixed(0)+"%"}</span></td></tr>`).join("")}
    ${out.map(x=>`<tr><th scope="row"><span class="muted mono">–</span> ${x.p.u}</th><td class="n muted" colspan="${ok.length+1}" style="text-align:left">can’t register at this cap: ${x.t.need>=4.9e7?"no partner is cheap enough":"needs a partner ranked #"+fmt(x.t.need)}</td></tr>`).join("")}</tbody>`;
  h2hCrosshair(el);
  const note=$("#starH2HNote"); if(!note) return;
  if(ok.length<2){ note.textContent="Fewer than two star teams can register at these settings."; return; }
  const all=W.flat().filter(w=>w!=null), fair=all.filter(w=>Math.abs(w-.5)<=.03).length/all.length;
  const hi=ok[0], lo=ok[ok.length-1];
  note.innerHTML=`On ${poolLabel()} the strongest star team is <b>${hi.p.u}</b> with a ${k(hi.t.rp)} partner, winning ${(hi.field*100).toFixed(0)}% of maps against the other star teams; the weakest is <b>${lo.p.u}</b> with a ${k(lo.t.rp)} partner at ${(lo.field*100).toFixed(0)}%. ${(fair*100).toFixed(0)}% of pairings are within 3 points of even.`;
}
function renderK(){
  const el=$("#kchart"); if(!el) return; el.innerHTML="";
  const W=Math.min(560,el.clientWidth||520),H=260,m={l:44,r:12,t:12,b:34};
  const fs=FORM==="hybrid"?["rank","hybrid"]:["rank"];
  const ser=fs.map(f=>({f,pts:Kgrid.map(K=>({K,...FAIR(f,K)}))}));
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
  $("#kNote").innerHTML=`Grey bands: at that K some star needs a partner worse than #${fmt(S.limit)}${N===3?", or a third of the cap is worth more than the #1 player (the cap does not bind)":""}. Fairest K at this cap: <b class="mono">${b?fmt(b.K):"none"}</b>${b?` (±${(b.dev*100).toFixed(1)}%)`:""}.`;
}
// pp curve page: drift by final slope m, and the curve itself against own pp
function renderPC(){
  if(FORM!=="ppcurve") return;
  const fr=$("#mchart");
  if(fr){ fr.innerHTML="";
    const W=Math.min(560,fr.clientWidth||520),H=240,m={l:44,r:12,t:12,b:34}, pts=mScan();
    const x=d3.scaleLinear().domain([MGRID[0],MGRID[MGRID.length-1]]).range([m.l,W-m.r]);
    const y=d3.scaleLinear().domain([0,Math.max(.05,d3.max(pts,d=>isNaN(d.dev)?0:d.dev))*1.1]).range([H-m.b,m.t]);
    const svg=d3.select(fr).append("svg").attr("viewBox",`0 0 ${W} ${H}`).attr("width","100%");
    svg.append("g").attr("class","grid").attr("transform",`translate(${m.l},0)`).call(d3.axisLeft(y).ticks(5).tickSize(-(W-m.l-m.r)).tickFormat("")).select(".domain").remove();
    svg.append("g").attr("class","axis").attr("transform",`translate(0,${H-m.b})`).call(d3.axisBottom(x).ticks(6).tickFormat(d3.format(".1f")));
    svg.append("g").attr("class","axis").attr("transform",`translate(${m.l},0)`).call(d3.axisLeft(y).ticks(5).tickFormat(d=>"±"+(d*100).toFixed(0)+"%"));
    svg.append("text").attr("x",(m.l+W-m.r)/2).attr("y",H-4).attr("text-anchor","middle").text(`m, the slope after the turn (turn ${fmt(S.pcT)}pp, width ${fmt(S.pcW)})`);
    const step=(x(MGRID[1])-x(MGRID[0]))/2;
    pts.forEach(d=>{if(d.blocked>0) svg.append("rect").attr("x",x(d.m)-step).attr("width",2*step).attr("y",m.t).attr("height",H-m.b-m.t).attr("fill","var(--surface-2)")});
    svg.append("path").attr("d",d3.line().defined(d=>!isNaN(d.dev)).x(d=>x(d.m)).y(d=>y(d.dev))(pts)).attr("fill","none").attr("stroke","var(--s1)").attr("stroke-width",2);
    const xe=x(clamp(S.pcM,MGRID[0],MGRID[MGRID.length-1]));
    svg.append("line").attr("x1",xe).attr("x2",xe).attr("y1",m.t).attr("y2",H-m.b).attr("stroke","var(--accent)").attr("stroke-width",1.5);
    svg.append("text").attr("x",xe+5).attr("y",m.t+10).text("m = "+(+S.pcM.toFixed(3))).style("fill","var(--ink)");
    svg.append("g").selectAll("circle").data(pts.filter(d=>!isNaN(d.dev))).join("circle").attr("cx",d=>x(d.m)).attr("cy",d=>y(d.dev)).attr("r",8).attr("fill","transparent")
      .on("mousemove",(e,d)=>showTip(e,`m = ${d.m.toFixed(2)}<br>average drift ±${(d.dev*100).toFixed(1)}% from 50%${d.blocked?`<br>${d.blocked} star(s) cannot register`:""}`)).on("mouseleave",hideTip);
    const bb=bestM();
    $("#mNote").innerHTML=`Grey bands: at that m the top-pp player is worth more than the cap leaves room for, so they cannot register. Fairest m at this turn, width and cap: <b class="mono">${bb?bb.m.toFixed(2):"none"}</b>${bb?` (±${(bb.dev*100).toFixed(1)}%)`:""}.`;
  }
  renderCurve();
}
// The big curve on the pp curve pages. Three handles set the numbers by dragging:
//   turn start (left/right) → width w, turn (left/right) → t, top player (up/down) → m.
// While dragging only this chart and the number fields move; the rest of the page catches up on release.
function renderCurve(){
  const fc=$("#pccurve"); if(!fc) return; fc.innerHTML="";
  const W=Math.max(320,fc.clientWidth||900), H=Math.round(clamp(W*0.48,320,520)), m={l:56,r:24,t:18,b:46};
  const lo=3000, hi=Math.ceil((PC_TOP+1500)/1000)*1000, xs=d3.range(lo,hi+1,50);
  const x=d3.scaleLinear().domain([lo,hi]).range([m.l,W-m.r]), y=d3.scaleLinear().domain([lo,hi]).range([H-m.b,m.t]);
  const svg=d3.select(fc).append("svg").attr("viewBox",`0 0 ${W} ${H}`).attr("width","100%").style("touch-action","none");
  svg.append("g").attr("class","grid").attr("transform",`translate(${m.l},0)`).call(d3.axisLeft(y).ticks(8).tickSize(-(W-m.l-m.r)).tickFormat("")).select(".domain").remove();
  svg.append("g").attr("class","axis").attr("transform",`translate(0,${H-m.b})`).call(d3.axisBottom(x).ticks(Math.min(12,Math.floor(W/70))).tickFormat(d=>fmt(d/1000)+"k"));
  svg.append("g").attr("class","axis").attr("transform",`translate(${m.l},0)`).call(d3.axisLeft(y).ticks(8).tickFormat(d=>fmt(d/1000)+"k"));
  svg.append("text").attr("x",(m.l+W-m.r)/2).attr("y",H-8).attr("text-anchor","middle").text(BWS?"BWS pp":"Own pp");
  svg.append("text").attr("transform",`translate(14,${(m.t+H-m.b)/2}) rotate(-90)`).attr("text-anchor","middle").text("Value");
  svg.append("path").attr("d",d3.line().x(d=>x(d)).y(d=>y(d))([lo,hi])).attr("fill","none").attr("stroke","var(--pt-muted)").attr("stroke-width",1.5).attr("stroke-dasharray","4 3");
  svg.append("text").attr("x",x(hi)-4).attr("y",y(hi)+14).attr("text-anchor","end").attr("class","small").text("value = pp").style("fill","var(--ink-2)");
  const turnBand=svg.append("rect").attr("y",m.t).attr("height",H-m.b-m.t).attr("fill","var(--surface-2)").style("pointer-events","none");
  const curve=svg.append("path").style("pointer-events","none").attr("fill","none").attr("stroke","var(--s1)").attr("stroke-width",2.5);
  // reference points (not draggable): the top player's partner and the equal cap team
  const ref=svg.append("g").style("pointer-events","none");
  const handles=[
    {k:"start", label:()=>`turn starts ${fmt(S.pcT-PC_START*S.pcW)}pp`, px:()=>S.pcT-PC_START*S.pcW, axis:"x",
     set:(pp)=>{ S.pcW=Math.round(clamp((S.pcT-pp)/PC_START,20,S.pcT/PC_START)/10)*10; }},
    {k:"turn", label:()=>`turn ${fmt(S.pcT)}pp`, px:()=>S.pcT, axis:"x",
     set:(pp)=>{ S.pcT=Math.round(clamp(pp,lo+PC_START*S.pcW,hi)/50)*50; }},
    {k:"top", label:()=>`top ${fmt(PC_TOP)}${BWS?" BWS ":""}pp → ${fmt(vPow(PC_TOP))}`, px:()=>PC_TOP, axis:"y",
     set:(_,v)=>{ S.pcM=Math.round(pcMfor(v)*100)/100; }},
  ];
  // hover targets along the curve sit under the handles, so they never catch a drag
  const hover=svg.append("g");
  const hg=svg.append("g").selectAll("g").data(handles).join("g").attr("class","pc-handle").style("cursor",d=>d.axis==="x"?"ew-resize":"ns-resize");
  hg.append("circle").attr("r",18).attr("fill","transparent");
  hg.append("circle").attr("r",7).attr("fill","var(--accent)").attr("stroke","var(--bg)").attr("stroke-width",2);
  hg.append("text").attr("class","small").style("fill","var(--ink)").style("pointer-events","none");
  function draw(){
    curve.attr("d",d3.line().x(d=>x(d)).y(d=>y(vPow(d)))(xs));
    const a0=clamp(S.pcT-PC_START*S.pcW,lo,hi), a1=clamp(S.pcT+PC_START*S.pcW,lo,hi);
    turnBand.attr("x",x(a0)).attr("width",Math.max(0,x(a1)-x(a0)));
    hg.attr("transform",d=>{const pp=clamp(d.px(),lo,hi); return `translate(${x(pp)},${y(clamp(vPow(pp),lo,hi))})`;});
    // labels: turn start above-left, turn below-right, top below-left, so the three never collide
    hg.select("text").attr("x",d=>d.k==="turn"?12:-12).attr("y",d=>d.k==="start"?-14:22)
      .attr("text-anchor",d=>d.k==="turn"?"start":"end").text(d=>d.label());
    ref.selectAll("*").remove();
    const vT=vPow(PC_TOP), left=(S.cap-vT)/(N-1), eqV=S.cap/N;
    const ppFor=v=>{ let a=1,b=hi*3; for(let i=0;i<60;i++){const c=(a+b)/2; if(vPow(c)<v) a=c; else b=c;} return (a+b)/2; };
    [[left>0?ppFor(left):null, left>0?`partner ${fmt(ppFor(left))}pp · #${fmt(rankFromPP(ppFor(left)))}`:"no partner fits", 1],
     [ppFor(eqV), `${N} × ${fmt(ppFor(eqV))}pp fill the cap`, -1]].forEach(([pp,t,side])=>{
      if(pp==null||pp<lo||pp>hi) return; const cx=x(pp), cy=y(vPow(pp));
      ref.append("circle").attr("cx",cx).attr("cy",cy).attr("r",5).attr("fill","var(--bg)").attr("stroke","var(--ink-2)").attr("stroke-width",1.5);
      ref.append("text").attr("x",cx+(side>0?-10:10)).attr("y",cy+(side>0?-10:38)).attr("text-anchor",side>0?"end":"start").attr("class","small").text(t).style("fill","var(--ink-2)");});
  }
  const syncFields=()=>{ [["pcT",S.pcT],["pcW",S.pcW],["pcM",S.pcM]].forEach(([id,v])=>{const el=$("#"+id); if(el) el.value=v;});
    $$("[data-pc=t]").forEach(e=>e.textContent=fmt(S.pcT)); $$("[data-pc=w]").forEach(e=>e.textContent=fmt(S.pcW)); $$("[data-pc=m]").forEach(e=>e.textContent=+S.pcM.toFixed(3)); };
  hg.call(d3.drag().subject(ev=>({x:ev.x,y:ev.y}))
    .on("start",function(){ d3.select(this).raise(); hideTip(); })
    .on("drag",(ev,d)=>{ d.set(x.invert(ev.x), y.invert(ev.y)); syncFields(); draw(); })
    .on("end",()=>update()));
  draw();
  hover.selectAll("circle").data(xs.filter((d,i)=>i%10===0)).join("circle").attr("cx",d=>x(d)).attr("cy",d=>y(clamp(vPow(d),lo,hi))).attr("r",6).attr("fill","transparent")
    .on("mousemove",(e,d)=>showTip(e,`${fmt(d)}pp (typical #${fmt(rankFromPP(d))})<br>value ${fmt(vPow(d))} (${signed(vPow(d)-d)})`)).on("mouseleave",hideTip);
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
  ${BWS?`<dt>BWS</dt><dd>${[a,b].map(p=>p.gr?`${p.u}: ${badgesOf(p)} badge${badgesOf(p)===1?"":"s"}, #${fmt(bwsRank(p))}, ${fmt(bwsPP(p))} BWS pp`:`${p.u}: own pp`).join(" · ")}</dd>`:""}
  <dt>Skill used</dt><dd>${a.u}: ${th(a).toFixed(2)}${a.typ||!isMeas(a)?" (typical / estimated)":""} · ${b.u}: ${th(b).toFixed(2)}${b.typ||!isMeas(b)?" (typical / estimated)":""}</dd></dl>
  ${[a,b].some(p=>p.gr>maxDataRank)?`<p class="small muted" style="margin-top:.5rem">Ranks beyond #${fmt(maxDataRank)} are outside the data. Their skill is extrapolated from the pp-vs-rank trend.</p>`:""}`;
}

// =====================================================================  teams of three (skillpp3, rank3, hybrid3, skill3)
// A team of three under one cap. Each shape below is a way to spend the cap; every shape meets three equal
// players worth cap/3 each. Teammates other than the star are typical players for their global rank.
// All three play every map; a map is won by the higher sum of three scores.
// The helpers fairness3 needs are function declarations: the K controls call it while the page is still loading.
function sideSum(team,m){ let t=0; for(const p of team) t+=shareP(p,m); return t; }
function winT(A,B){ const ms=poolMaps(), k=A.length; let s=0;
  for(const m of ms) s+=Phi((sideSum(A,m)-sideSum(B,m))/(Math.sqrt(2*k)*M.sigma)); return s/ms.length; }
function tm(r,f,K,af){ return {typ:true, gr:r, th:thTyp(r), v:valueTyp(r,f,K,af)}; }
// a typical teammate worth value v (rank 1 at most), or null when v is below the #limit floor
function mateFor(v,f,K,af){ return v < valueTyp(S.limit,f,K,af)-1e-6 ? null : tm(rankFor(v,f,K,af),f,K,af); }
function starM(p,f,K,af){ return {star:true, u:p.u, gr:p.gr, pp:p.pp, th:p.th, sk:p.sk, v:valueOf(p,f,K,af)}; }
// tones: how each member is drawn in the cap bar (star, high, mid, low, floor)
const SHAPES=[
  {k:"even", star:true, tones:["star","mid","mid"], name:s=>`${s} + 2 equal`,
    desc:"The cap left after the star, split evenly between two teammates."},
  {k:"split", star:true, tones:["star","high","floor"], name:s=>`${s} + high + low`,
    desc:"One weakest teammate, so the other can be as strong as the cap allows."},
  {k:"equal", tones:["mid","mid","mid"], name:()=>"3 equal",
    desc:"A third of the cap each. Every shape is measured against this team."},
  {k:"pair", tones:["high","high","floor"], name:()=>"2 equal high + 1 low",
    desc:"Two equal strong players and the weakest teammate allowed."},
  {k:"ladder", tones:["high","mid","low"], name:()=>"High, mid, low",
    desc:"Even value steps: a third of the cap in the middle, the low player halfway down to the floor, the high one as far above."},
];
const SHAPE = Object.fromEntries(SHAPES.map(x=>[x.k,x]));
function build(k,p,f=S.f,K=S.K,cap=S.cap,af=AF,eq=null){
  const vF=valueTyp(S.limit,f,K,af), F=()=>tm(S.limit,f,K,af), s=p?starM(p,f,K,af):null;
  let team=null, need=null;
  const two=v=>{const x=mateFor(v,f,K,af); return x?[x,{...x}]:null};
  if(k==="even"){ const x=two((cap-s.v)/2); if(x) team=[s,...x]; else need=rankFor((cap-s.v)/2,f,K,af); }
  else if(k==="split"){ const h=mateFor(cap-s.v-vF,f,K,af); if(h) team=[s,h,F()]; else need=rankFor((cap-s.v)/2,f,K,af); }
  else if(k==="equal"){ const x=mateFor(cap/3,f,K,af); if(x) team=[x,{...x},{...x}]; }
  else if(k==="pair"){ const x=two((cap-vF)/2); if(x) team=[...x,F()]; }
  else if(k==="ladder"){ const lo=mateFor((cap/3+vF)/2,f,K,af), mid=mateFor(cap/3,f,K,af), hi=lo&&mid?mateFor(2*cap/3-lo.v,f,K,af):null; if(hi) team=[hi,mid,lo]; }
  const total=team?team.reduce((t,m)=>t+m.v,0):(s?s.v+2*vF:NaN);
  const legal=!!team && total<=cap+1e-6;
  if(!eq) eq=k==="equal"?team:build("equal",null,f,K,cap,af).team;
  return {k, team, need, total, legal: legal && !!eq, star:s, win: legal && eq ? (k==="equal"?.5:winT(team,eq)) : null};
}
// Fairness for teams of three: how far the cap-filling shapes drift from 50% against three equal players.
// Star shapes are averaged over the top 20 measured stars; each shape counts once.
function fairness3(f,K,cap=S.cap){
  const af=affine(K), eq=build("equal",null,f,K,cap,af).team;
  // the floor rank is worth more than a third of the cap: not even three equal players can register
  if(!eq) return {dev:NaN, blocked:stars.length, floorHigh:true, parts:{even:NaN,split:NaN,pair:NaN,ladder:NaN}};
  // a third of the cap worth more than the #1 player: the cap does not bind and every shape looks even, so it can't be scored
  if(eq[0].v*3 < cap-1) return {dev:NaN, blocked:stars.length, slack:true, parts:{even:NaN,split:NaN,pair:NaN,ladder:NaN}};
  const agg=k=>{let d=0,n=0,bl=0; for(const p of stars){const r=build(k,p,f,K,cap,af,eq); if(!r.legal){bl++;continue;} d+=Math.abs(r.win-.5); n++;} return {dev:n?d/n:NaN,blocked:bl}};
  const ev=agg("even"), sp=agg("split"), one=k=>{const r=build(k,null,f,K,cap,af,eq); return r.legal?Math.abs(r.win-.5):NaN};
  const parts={even:ev.dev,split:sp.dev,pair:one("pair"),ladder:one("ladder")}, ok=Object.values(parts).filter(x=>!isNaN(x));
  return {dev:ok.length?d3.mean(ok):NaN, blocked:ev.blocked, parts};
}
const winCls = w => w==null?"no":Math.abs(w-.5)<=.03?"ok":Math.abs(w-.5)<=.08?"mid":"no";
const winWord = w => w==null?"can’t register":winCls(w)==="ok"?"fair":winCls(w)==="mid"?"close":"uneven";
const winTxt = w => w==null?"can’t register":(w*100).toFixed(0)+"%";
const who = m => m.star ? m.u : `#${fmt(m.gr)}`;
const isFloor = m => !m.star && m.gr>=S.limit*0.999;
const whoLong = m => m.star ? `${m.u} <span class="muted">#${fmt(m.gr)}</span>` : `#${fmt(m.gr)} <span class="muted">${fmt(ppAt(m.gr))}pp${isFloor(m)?" · floor":""}</span>`;
const toneOf = (m,t) => isFloor(m) ? "floor" : t;
let STAR3 = null; // the star in the star shapes (picked in the shapes section or the stars table)
function pickStar(p){ STAR3=p||stars[0]; store.set("tsi.star3",STAR3.u); if($("#star3")) $("#star3").value=STAR3.u; render3(); }
function init3(){
  const saved=store.get("tsi.star3",null);
  STAR3 = stars.find(p=>p.u===saved) || stars[0];
  const sel=$("#star3");
  if(sel){ sel.innerHTML=stars.map(p=>`<option value="${p.u}"${p===STAR3?" selected":""}>${p.u}</option>`).join("");
    sel.onchange=e=>pickStar(stars.find(p=>p.u===e.target.value)); }
  initSupply();
}
function render3(){
  if(!STAR3) STAR3=stars[0];
  const eq=build("equal").team, all=SHAPES.map(x=>build(x.k,x.star?STAR3:null,S.f,S.K,S.cap,AF,eq));
  scheduleSupply();
  if(!eq){ renderVerdict3(eq); $("#shapes").innerHTML=""; $("#h2h").innerHTML=""; $("#stars3 tbody").innerHTML=""; renderTeam3(); return; }
  renderVerdict3(eq); renderShapes(all,eq); renderH2H(all); renderStars3(eq); renderTeam3();
}
function renderVerdict3(eq){
  const d=fairness3(FORM,S.K), r1=stars[0];
  if(!eq){ $("#verdict").innerHTML=`<div class="card vbox"><span class="small muted">Average drift of the cap-filling shapes</span><div class="big"><small>no team can register</small></div><span><span class="pill no">floor too high</span></span><span class="small muted">A #${fmt(S.limit)} player is worth ${fmt(valueTyp(S.limit))}, more than a third of the cap (${fmt(S.cap/3)}). Lower the floor rank or raise the cap.</span></div>`; return; }
  const e=build("even",r1,S.f,S.K,S.cap,AF,eq);
  const cls=isNaN(d.dev)?"no":d.dev<=.03?"ok":d.dev<=.08?"mid":"no";
  // furthest from fair, leaving out the top star (he has his own box)
  let worst=null; const consider=r=>{if(r.legal&&(!worst||Math.abs(r.win-.5)>Math.abs(worst.win-.5))) worst=r};
  for(const p of stars.slice(1)) for(const k of ["even","split"]) consider(build(k,p,S.f,S.K,S.cap,AF,eq));
  for(const k of ["pair","ladder"]) consider(build(k,null,S.f,S.K,S.cap,AF,eq));
  const pc=x=>isNaN(x)?"–":"±"+(x*100).toFixed(1)+"%";
  $("#verdict").innerHTML=`<div class="card vbox"><span class="small muted">Average drift of the cap-filling shapes</span>
    <div class="big">±${isNaN(d.dev)?"–":(d.dev*100).toFixed(1)}<small>% from 50%</small></div>
    ${d.floorHigh?`<span><span class="pill no">floor too high</span></span><span class="small muted">A #${fmt(S.limit)} player is worth ${fmt(valueTyp(S.limit))}, more than a third of the cap (${fmt(S.cap/3)}), so no team of three can register. Lower the floor rank or raise the cap.</span>`:
    d.slack?`<span><span class="pill no">cap does not bind</span></span><span class="small muted">A third of the cap (${fmt(S.cap/3)}) is worth more than the #1 player at these settings, so any three players fit and the cap can’t be judged. Lower K or the cap.</span>`:
    `<span><span class="pill ${cls}">${cls==="ok"?"fair":cls==="mid"?"close":"uneven"}</span> <span class="small muted">${d.blocked?d.blocked+" of 20 stars cannot register":"all 20 stars can register"}</span></span>
    <span class="small muted">Star + 2 equal ${pc(d.parts.even)}, star + high + low ${pc(d.parts.split)}, 2 high + low ${pc(d.parts.pair)}, ladder ${pc(d.parts.ladder)}.</span>`}</div>
   <div class="card vbox"><span class="small muted">${r1.u} + 2 equal teammates</span>
    <div class="big">${e.legal?(e.win*100).toFixed(0)+"<small>% of maps</small>":"<small>cannot register</small>"}</div>
    <span class="small ink2">${e.legal?`Two #${fmt(e.team[1].gr)} teammates (${fmt(ppAt(e.team[1].gr))}pp) vs three players ranked #${fmt(eq[0].gr)}.`
      :`Would need two teammates ranked #${fmt(e.need)}, below the #${fmt(S.limit)} floor.`}</span>
    ${e.legal&&isFloor(e.team[1])?`<span class="small muted">Both teammates are at the floor: the cap can’t hold ${r1.u} back any further. Only a higher cap, or a weaker floor (a bigger rank number), brings this team closer to 50%.</span>`:""}</div>
   <div class="card vbox"><span class="small muted">Furthest from fair, other teams</span>
    <div class="big">${worst?(worst.win*100).toFixed(0)+"<small>% of maps</small>":"<small>–</small>"}</div>
    <span class="small ink2">${worst?`${SHAPE[worst.k].name(worst.star?worst.star.u:"")}: ${worst.team.map(who).join(", ")}`:"No team can register at these settings."}</span></div>`;
}
// One cap bar per shape: each member's value as a share of the cap, unused cap dashed, overflow past the cap line.
function capBar(r,tones){
  if(!r.team) return `<div class="capbar empty"><span>${r.need?`Needs teammates ranked #${fmt(r.need)}, below the #${fmt(S.limit)} floor`:"Cannot register"}</span></div>`;
  const span=Math.max(S.cap,r.total), pc=v=>(v/span*100).toFixed(2)+"%", over=r.total>S.cap+1;
  const segs=r.team.map((m,i)=>`<i class="seg-${toneOf(m,tones[i])}" style="width:${pc(m.v)}" title="${who(m)}: ${fmt(m.v)}"></i>`).join("");
  const free=r.total<S.cap-1?`<i class="seg-free" style="width:${pc(S.cap-r.total)}" title="Unused: ${fmt(S.cap-r.total)}"></i>`:"";
  return `<div class="capbar${over?" over":""}" role="img" aria-label="${r.team.map(m=>`${who(m)} ${fmt(m.v)}`).join(", ")}, of a ${fmt(S.cap)} cap">${segs}${free}${over?`<b class="capline" style="left:${pc(S.cap)}"></b>`:""}</div>`;
}
function renderShapes(all,eq){
  const el=$("#shapes"); if(!el) return;
  const spread=k=>{const w=stars.map(p=>build(k,p,S.f,S.K,S.cap,AF,eq).win).filter(x=>x!=null); return w.length>1?[Math.min(...w),Math.max(...w),w.length]:null};
  el.innerHTML=all.map(r=>{const sh=SHAPE[r.k], sp=sh.star?spread(r.k):null, ref=r.k==="equal";
    return `<article class="shape${ref?" ref":""}">
      <header><h3>${sh.name(STAR3.u)}</h3><div class="win"><b class="mono">${ref?"50%":r.legal?(r.win*100).toFixed(0)+"%":"–"}</b><span class="pill ${ref?"ok":winCls(r.win)}">${ref?"reference":winWord(r.win)}</span></div></header>
      ${capBar(r,sh.tones)}
      ${r.team?`<ul class="mates">${r.team.map((m,i)=>`<li><i class="dot seg-${toneOf(m,sh.tones[i])}"></i><span class="nm">${whoLong(m)}</span><span class="mono">${fmt(m.v)}</span></li>`).join("")}</ul>`:""}
      <p class="small muted">${sh.desc}${sp?(()=>{const lo=(sp[0]*100).toFixed(0), hi=(sp[1]*100).toFixed(0), who=sp[2]===stars.length?`the top ${sp[2]} stars`:`the ${sp[2]} top-${stars.length} stars who can register`;
        return lo===hi?` About ${lo}% of maps for each of ${who}.`:` Across ${who}: ${lo}–${hi}% of maps.`})():""}</p>
    </article>`}).join("");
}
// a cell of a row-vs-column map-win table: blue favours the row team, orange the column team
const h2hCell = (w, tip, unit="%") => `<td class="n" style="background:color-mix(in srgb,var(${w>=.5?"--s1":"--s2"}) ${(Math.min(1,Math.abs(w-.5)/.3)*40).toFixed(0)}%,transparent)" title="${tip}">${(w*100).toFixed(0)}${unit}</td>`;
function renderH2H(all){
  const el=$("#h2h"); if(!el) return;
  const nm=r=>SHAPE[r.k].name(STAR3.u);
  const cell=(a,b)=>{ if(a===b) return `<td class="n diag">–</td>`; if(!a.legal||!b.legal) return `<td class="n muted">–</td>`;
    const w=winT(a.team,b.team); return h2hCell(w,`${nm(a)} wins ${(w*100).toFixed(1)}% of maps against ${nm(b)}`); };
  el.innerHTML=`<thead><tr><th scope="col">Row team vs</th>${all.map(r=>`<th scope="col" class="n">${nm(r)}</th>`).join("")}</tr></thead>
    <tbody>${all.map(a=>`<tr><th scope="row">${nm(a)}</th>${all.map(b=>cell(a,b)).join("")}</tr>`).join("")}</tbody>`;
}
function renderStars3(eq){
  const tb=$("#stars3 tbody"); if(!tb) return;
  const pill=r=>`<span class="pill ${winCls(r.win)}">${winTxt(r.win)}</span>`;
  tb.innerHTML=stars.map(p=>{const e=build("even",p,S.f,S.K,S.cap,AF,eq), s=build("split",p,S.f,S.K,S.cap,AF,eq);
    return `<tr data-u="${p.u}" class="${p===STAR3?"sel":""}"><td>${p.u} <span class="muted small">#${fmt(p.gr)}</span></td><td class="n">${fmt(e.star.v)}</td>
      <td class="n">${e.legal?"2 × #"+fmt(e.team[1].gr):`<span class="muted">needs #${fmt(e.need)}</span>`}</td><td class="n">${pill(e)}</td>
      <td class="n">${s.legal?"#"+fmt(s.team[1].gr):"<span class='muted'>–</span>"}</td><td class="n">${pill(s)}</td></tr>`}).join("");
  $$("#stars3 tbody tr").forEach(tr=>tr.onclick=()=>pickStar(stars.find(p=>p.u===tr.dataset.u)));
}
function renderTeam3(){
  const out=$("#teamOut"); if(!out) return;
  const ins=["#t1","#t2","#t3"].map(id=>parseEntry($(id).value));
  if(ins.some(x=>!x)){out.innerHTML=`<p class="small" style="color:var(--bad)">Type a TR top-${P.length} name from the list, a player rated on the overview page, a global rank like #45000, or pp like 9500pp.</p>`;return;}
  const thOf=p=>p.th!=null?p.th:(p.ppIn?thFromPP(p.ppIn):thTyp(p.gr));
  const team=ins.map(p=>({u:p.u, gr:p.gr, th:thOf(p), sk:isMeas(p)?p.sk:null, v:valueOf(p,FORM), est:p.typ||!isMeas(p)}));
  const eq=build("equal").team, sum=team.reduce((t,m)=>t+m.v,0), legal=sum<=S.cap, win=eq?winT(team,eq):NaN;
  const exp=Math.round(1e6*d3.mean(poolMaps(),m=>sideSum(team,m)));
  out.innerHTML=`<dl class="kv">${team.map((m,i)=>`<dt>${m.u}</dt><dd>${fmt(m.v)}</dd>`).join("")}
  <dt>Team</dt><dd>${fmt(sum)} <span class="pill ${isNaN(sum)?"mid":legal?"ok":"no"}">${isNaN(sum)?"needs a global rank":legal?"legal at cap "+fmt(S.cap):"over cap by "+fmt(sum-S.cap)}</span></dd>
  <dt>Expected team score</dt><dd>${fmt(exp)} per map on ${poolLabel()} (all three play)</dd>
  <dt>Map win vs three cap players</dt><dd>${eq?`${(win*100).toFixed(0)}% (three players ranked #${fmt(eq[0].gr)} each)`:"– (the floor is above a third of the cap)"}</dd>
  <dt>Skill used</dt><dd>${team.map(m=>`${m.u}: ${m.th.toFixed(2)}${m.est?" (typical / estimated)":""}`).join(" · ")}</dd></dl>
  ${ins.some(p=>p.gr>maxDataRank)?`<p class="small muted" style="margin-top:.5rem">Ranks beyond #${fmt(maxDataRank)} are outside the data. Their skill is extrapolated from the pp-vs-rank trend.</p>`:""}`;
}

// ---------- player supply: can the Turkish pool fill the bracket with teams near the cap?
// Two questions, each player on one team:
// 1. How many teams can land near the cap, in [cap·(1 − tolerance), cap]? Draft: the strongest player left takes the
//    cheapest teammate(s) that bring the team into that window, again and again. Cheapest partners keep strong
//    players for other teams, so this is close to the most an organiser could build. Works for teams of 2 and 3.
// 2. Keeping only the teams wanted, how close to the cap can they get? The leftover players are swapped in, weakest
//    team first, to lift each team as close to the cap as possible without going over.
const SUP_KEY = N===3 ? "tsi.supply" : "tsi.supply2";
const SUP = Object.assign({target:16, tol:5, pool:"m", n:N===3?80:50}, store.get(SUP_KEY,{}));
const SUP_SIMS = 200, SUP_CURVE_SIMS = 60;
function rng(seed){ return ()=>{ seed=seed+0x6D2B79F5|0; let t=Math.imul(seed^seed>>>15,1|seed); t=t+Math.imul(t^t>>>7,61|t)^t; return ((t^t>>>14)>>>0)/4294967296; }; }
const tsum = t => t.reduce((s,m)=>s+m.v,0);
function draftTeams(list, lo, cap){ // list: [{p, v}] → [[a, b(, c)], …], teams of N
  let rest=[...list].sort((a,b)=>b.v-a.v); const teams=[];
  while(rest.length>=N){
    const a=rest[0], asc=rest.slice(1).reverse(), need=lo-a.v, room=cap-a.v;
    if(N===2){ // the cheapest single teammate that reaches `need`
      const b=asc.find(x=>x.v>=need);
      if(!b) break;                            // even the strongest left can't lift the strongest left: no more teams
      if(b.v>room){ rest.shift(); continue; }  // nobody lands the pair inside the window: this player sits out
      teams.push([a,b]); rest=rest.filter(x=>x!==a&&x!==b); continue;
    }
    // the cheapest pair that reaches `need` (two pointers over the ascending rest)
    let i=0, j=asc.length-1, best=null;
    while(i<j){ const s=asc[i].v+asc[j].v; if(s>=need){ if(!best||s<best.s) best={s,i,j}; j--; } else i++; }
    if(!best) break;                         // even the two strongest left can't lift the strongest left: no more teams
    if(best.s>room){ rest.shift(); continue; } // no pair lands the team inside the window: this player sits out
    const b=asc[best.j], c=asc[best.i]; teams.push([a,b,c]);
    rest=rest.filter(x=>x!==a&&x!==b&&x!==c);
  }
  return teams;
}
// lift teams toward the cap with the players nobody took: weakest team first, the swap that gains the most
function liftTeams(teams, free, cap){
  for(let pass=0; pass<8; pass++){ let moved=false;
    teams.sort((a,b)=>tsum(a)-tsum(b));
    for(const t of teams){ const s=tsum(t); let best=null;
      for(let k=0;k<t.length;k++) for(let f=0;f<free.length;f++){ const ns=s-t[k].v+free[f].v; if(ns<=cap&&ns>s+1&&(!best||ns>best.ns)) best={k,f,ns}; }
      if(best){ const out=t[best.k]; t[best.k]=free[best.f]; free[best.f]=out; moved=true; } }
    if(!moved) break; }
  return teams;
}
function bestTeams(list, lo, cap, T){
  const teams=draftTeams(list,lo,cap), keep=teams.slice(0,T).map(t=>[...t]), used=new Set(keep.flat());
  liftTeams(keep, list.filter(x=>!used.has(x)), cap);
  keep.sort((a,b)=>tsum(b)-tsum(a));
  return {count:teams.length, keep, weakest: keep.length>=T ? tsum(keep[keep.length-1]) : null};
}
const supPool = () => SUP.pool==="m" ? P.filter(isMeas) : P;
// When more players sign up than the active pool holds, estimated players (TR top 1000 without o!TR matches, skill
// interpolated from pp) top the list up. The TR top 1000 pool already holds them, so it never needs a top-up.
const supExtra = () => SUP.pool==="m" ? P.filter(p=>!isMeas(p)) : [];
const supMax = () => supPool().length + supExtra().length;
// n sign-ups as indices into pool.concat(extra): from the pool alone while it is big enough; past that, the whole
// pool plus random estimated players
function drawSignups(n, rand, nPool, nExtra){
  const pick=(len,k,off)=>{ const idx=Array.from({length:len},(_,i)=>i);
    for(let i=0;i<k;i++){ const j=i+Math.floor(rand()*(len-i)); [idx[i],idx[j]]=[idx[j],idx[i]]; } return idx.slice(0,k).map(i=>i+off); };
  return n<=nPool ? pick(nPool,n,0) : pick(nPool,nPool,0).concat(pick(nExtra,Math.min(n-nPool,nExtra),nPool));
}
// every pool player's value at another cap (skill-pp values move with the cap; the others don't)
function valuesAt(cap, pool){ const keep=S.cap; S.cap=cap; try{ return pool.map(p=>({p, v:valueOf(p,FORM)})); } finally { S.cap=keep; } }
function driftAt(cap){ const keep=S.cap; S.cap=cap; try{ return (N===3?fairness3(FORM,S.K,cap):fairness(FORM,S.K,cap)).dev; } finally { S.cap=keep; } }
// the reference team: N equal typical players worth cap/N each (null when the floor is above that)
function eqSide(){ if(N===3) return build("equal").team; const t={th:thTyp(rankFor(S.cap/2))}; return [t,t]; }
// map win of N typical players worth v in all against N equal players at the cap
function winAtValue(v){ const eq=eqSide(); if(!eq||!(v>0)) return null; const t={th:thTyp(rankFor(v/N))}; return winT(Array(N).fill(t),eq); }
const qtl = (a,q) => a.length ? a[Math.min(a.length-1, Math.floor(q*(a.length-1)+.5))] : NaN;
function supplyRun(){
  const pool=supPool(), extra=supExtra(), n=Math.min(SUP.n, pool.length+extra.length), T=SUP.target, tol=SUP.tol/100, R=rng(20261130), draws=[];
  const both=n>pool.length?pool.concat(extra):pool; // estimated players are only valued when they are needed
  for(let d=0; d<SUP_SIMS; d++) draws.push(drawSignups(n,R,pool.length,extra.length));
  const at=(cap,sims)=>{ const vals=valuesAt(cap,both), lo=cap*(1-tol), whole=bestTeams(vals.slice(0,pool.length),lo,cap,T);
    const runs=draws.slice(0,sims).map(ix=>Object.assign(bestTeams(ix.map(i=>vals[i]),lo,cap,T),{ix}));
    const counts=runs.map(x=>x.count).sort((a,b)=>a-b), weak=runs.filter(x=>x.weakest!=null).map(x=>x.weakest).sort((a,b)=>a-b);
    return {cap, lo, vals, whole, all:whole.count, runs, counts, med:qtl(counts,.5), p10:qtl(counts,.1), p90:qtl(counts,.9),
      hit:runs.filter(x=>x.count>=T).length/runs.length, weakMed:weak.length?qtl(weak,.5):null}; };
  const now=at(S.cap,SUP_SIMS);
  const c0=$("#cap")?+$("#cap").min:21000, c1=$("#cap")?+$("#cap").max:39000;
  const curve=d3.range(c0, c1+1, 1000).map(c=>Object.assign(at(c,SUP_CURVE_SIMS),{drift:driftAt(c)}));
  return {pool, n, extra:Math.max(0,n-pool.length), now, curve};
}
let supTimer=null;
function scheduleSupply(){ clearTimeout(supTimer); supTimer=setTimeout(renderSupply,60); } // keeps slider drags smooth
function initSupply(){
  const box=$("#supplyCtl"); if(!box) return;
  const pm=P.filter(isMeas).length;
  $$("#sPool button").forEach(b=>{ b.querySelector(".ct").textContent=fmt(b.dataset.s==="m"?pm:P.length);
    b.onclick=()=>{ SUP.pool=b.dataset.s; syncSupplyCtl(); renderSupply(); }; });
  $("#sTarget").oninput=e=>{ const v=Math.round(+e.target.value); if(v>=2&&v<=64){ SUP.target=v; syncSupplyCtl(); renderSupply(); } };
  $("#sTol").oninput=e=>{ SUP.tol=+e.target.value; syncSupplyCtl(); scheduleSupply(); };
  $("#sN").oninput=e=>{ SUP.n=+e.target.value; syncSupplyCtl(); scheduleSupply(); };
  syncSupplyCtl(); initDraftCtl();
}
function syncSupplyCtl(){
  // SUP.n stays the visitor's choice; a smaller pool (a shorter data window) only caps what is used, so switching
  // back to a bigger pool restores it
  const M=supPool().length, max=supMax(), n=Math.min(Math.max(SUP.n,9),max), est=Math.max(0,n-M);
  $("#sTarget").value=SUP.target; $("#sTol").value=SUP.tol; $("#sN").max=max; $("#sN").value=n;
  $("#sTolO").textContent=`${SUP.tol}%`; $("#sNO").textContent=est?`${n} = ${M} + ${est} est.`:`${n} of ${M}`;
  const sub=$("#sN").closest(".ctl").querySelector(".small");
  if(sub) sub.textContent=est?`all ${M} with o!TR matches, plus ${est} random players estimated from pp; 200 lists`
    :SUP.pool==="m"?`drawn at random from that pool, 200 times; past ${M}, estimated players top it up`:"drawn at random from that pool, 200 times";
  // what "near" costs: a team at the bottom of the window against three equal cap players
  const lo=S.cap*(1-SUP.tol/100), w=winAtValue(lo);
  $("#sTolS").textContent=w==null?"":`a team at ${fmt(Math.ceil(lo))} wins about ${Math.round(w*100)}% of maps against a full-cap team`;
  $$("#sPool button").forEach(b=>b.setAttribute("aria-pressed",b.dataset.s===SUP.pool));
  store.set(SUP_KEY,SUP);
}
function renderSupply(){
  if(!$("#supply")) return;
  syncSupplyCtl();
  const r=supplyRun(), T=SUP.target, nw=r.now, poolName=SUP.pool==="m"?"players with o!TR matches":"TR top-1000 players";
  const pill=(k,ok)=>`<span class="pill ${ok?"ok":k>=T*.75?"mid":"no"}">${ok?"enough":`${T-k} short`}</span>`;
  // highest cap on the sweep that still gives the target, for the whole pool and for a typical sign-up list
  const top=key=>{ let c=null; r.curve.forEach(x=>{ if(x[key]>=T) c=x.cap; }); return c; };
  const capAll=top("all"), capMed=top("med"), atMed=r.curve.find(x=>x.cap===capMed), wh=nw.whole, dr=typicalDraft(nw);
  $("#supply").innerHTML=`<div class="card vbox"><span class="small muted">If all ${fmt(r.pool.length)} ${poolName} join</span>
    <div class="big">${wh.count}<small> teams near the cap</small></div>
    <span>${pill(wh.count,wh.count>=T)} <span class="small muted">worth ${fmt(Math.ceil(nw.lo))}–${fmt(S.cap)}</span></span>
    <span class="small muted">${wh.weakest!=null?`The best ${T} of them: the weakest is worth ${fmt(wh.weakest)}. `:""}A ceiling: not everyone signs up.</span></div>
   <div class="card vbox"><span class="small muted">${r.extra?`If ${r.n} sign up: all ${fmt(r.pool.length)}, plus ${r.extra} estimated from pp`:`If ${r.n} of them sign up`}</span>
    <div class="big">${Math.round(nw.hit*100)}%<small> of sign-up lists give ${T} teams</small></div>
    <span>${pill(nw.med,nw.med>=T)} <span class="small muted">${nw.med} near-cap teams typically, ${nw.p10}–${nw.p90} in the middle 80%</span></span>
    <span class="small muted">${nw.weakMed!=null?`Best ${T} from a typical list: the weakest is worth ${fmt(nw.weakMed)}.`:`No list of ${r.n} gives ${T} near-cap teams.`}${dr.field.length>1?` In that typical draft, teams win ${Math.round(d3.min(dr.field)*100)}–${Math.round(d3.max(dr.field)*100)}% of their maps against the rest of the field.`:""}</span></div>
   <div class="card vbox"><span class="small muted">Highest cap that still gives ${T} teams</span>
    <div class="big">${capMed?fmt(capMed):"–"}<small>${capMed?` with ${r.n} sign-ups`:` (not even at ${fmt(r.curve[0].cap)})`}</small></div>
    <span class="small ink2">${capAll?`With the whole pool: up to ${fmt(capAll)}.`:`The whole pool can’t give ${T} near-cap teams at any cap on the slider.`}</span>
    ${atMed&&!isNaN(atMed.drift)?`<span class="small muted">Average drift of ${N===3?"the cap-filling shapes":"the stars’ best teams"} there: ±${(atMed.drift*100).toFixed(1)}%.</span>`:""}</div>`;
  renderSupplyChart(r); renderDraft(r,dr);
}
// a typical sign-up list (median team count; among those, the weakest team closest to the typical one) and how its
// teams fare against each other: each team's average map win against every other team in the draft
function typicalDraft(nw){
  const pick=nw.runs.filter(x=>x.count===nw.med).sort((a,b)=>Math.abs((a.weakest??0)-(nw.weakMed??0))-Math.abs((b.weakest??0)-(nw.weakMed??0)))[0]||nw.runs[0];
  const ts=pick.keep, sides=ts.map(t=>t.map(m=>m.p));
  const field=sides.map((a,i)=>sides.length<2?NaN:d3.mean(sides.filter((_,j)=>j!==i),b=>winT(a,b)));
  return {pick, ts, field};
}
function renderSupplyChart(r){
  const el=$("#supplyChart"); if(!el) return; el.innerHTML="";
  const W=Math.min(1120,el.clientWidth||900), H=300, m={l:44,r:16,t:14,b:36}, T=SUP.target, cs=r.curve;
  const x=d3.scaleLinear().domain(d3.extent(cs,d=>d.cap)).range([m.l,W-m.r]);
  const y=d3.scaleLinear().domain([0,Math.max(T*1.25,d3.max(cs,d=>d.all))]).nice().range([H-m.b,m.t]);
  const svg=d3.select(el).append("svg").attr("viewBox",`0 0 ${W} ${H}`).attr("width","100%").attr("role","img")
    .attr("aria-label",`Teams near the cap by cap: whole pool and ${r.n} sign-ups, against a target of ${T}`);
  svg.append("g").attr("class","grid").attr("transform",`translate(${m.l},0)`).call(d3.axisLeft(y).ticks(5).tickSize(-(W-m.l-m.r)).tickFormat("")).select(".domain").remove();
  svg.append("g").attr("class","axis").attr("transform",`translate(0,${H-m.b})`).call(d3.axisBottom(x).ticks(Math.min(10,Math.floor(W/90))).tickFormat(d=>fmt(d/1000)+"k"));
  svg.append("g").attr("class","axis").attr("transform",`translate(${m.l},0)`).call(d3.axisLeft(y).ticks(5));
  svg.append("text").attr("x",(m.l+W-m.r)/2).attr("y",H-4).attr("text-anchor","middle").text("team cap");
  svg.append("text").attr("x",m.l+4).attr("y",m.t+10).text(`teams within ${SUP.tol}% of the cap`);
  svg.append("path").attr("d",d3.area().x(d=>x(d.cap)).y0(d=>y(d.p10)).y1(d=>y(d.p90)).curve(d3.curveMonotoneX)(cs)).attr("fill","var(--s2)").attr("fill-opacity",.16);
  svg.append("line").attr("x1",m.l).attr("x2",W-m.r).attr("y1",y(T)).attr("y2",y(T)).attr("stroke","var(--ink-2)").attr("stroke-dasharray","5 4");
  svg.append("text").attr("x",W-m.r-4).attr("y",y(T)-6).attr("text-anchor","end").text(`${T} teams wanted`).style("fill","var(--ink)");
  const line=k=>d3.line().x(d=>x(d.cap)).y(d=>y(d[k])).curve(d3.curveMonotoneX)(cs);
  svg.append("path").attr("d",line("all")).attr("fill","none").attr("stroke","var(--s1)").attr("stroke-width",2);
  svg.append("path").attr("d",line("med")).attr("fill","none").attr("stroke","var(--s2)").attr("stroke-width",2);
  svg.append("line").attr("x1",x(S.cap)).attr("x2",x(S.cap)).attr("y1",m.t).attr("y2",H-m.b).attr("stroke","var(--accent)").attr("stroke-width",1.5);
  svg.append("text").attr("x",x(S.cap)+(x(S.cap)>W-140?-5:5)).attr("y",H-m.b-8).attr("text-anchor",x(S.cap)>W-140?"end":"start").text("cap "+fmt(S.cap)).style("fill","var(--ink)");
  const hl=svg.append("line").attr("stroke","var(--line)").attr("y1",m.t).attr("y2",H-m.b);
  svg.append("rect").attr("x",m.l).attr("y",m.t).attr("width",W-m.l-m.r).attr("height",H-m.b-m.t).attr("fill","transparent")
    .on("mousemove",e=>{ const c=x.invert(d3.pointer(e)[0]), d=cs.reduce((a,b)=>Math.abs(b.cap-c)<Math.abs(a.cap-c)?b:a);
      hl.attr("x1",x(d.cap)).attr("x2",x(d.cap));
      showTip(e,`<b>Cap ${fmt(d.cap)}</b><br>Whole pool: ${d.all} teams<br>${r.n} sign-ups: ${d.med} typically (${d.p10}–${d.p90}), ${T}+ in ${Math.round(d.hit*100)}% of lists`+
        (d.weakMed!=null?`<br>Weakest of the best ${T}: ${fmt(d.weakMed)}`:"")+(isNaN(d.drift)?"":`<br>Average drift: ±${(d.drift*100).toFixed(1)}%`)); })
    .on("mouseleave",()=>{ hideTip(); hl.attr("x1",-9).attr("x2",-9); });
  $("#supplyLegend").innerHTML=`<span><i class="sw" style="background:var(--s1)"></i>All ${fmt(r.pool.length)} in the pool join</span><span><i class="sw" style="background:var(--s2)"></i>${r.n} sign-ups, typical list (band: middle 80%)</span><span><i class="sw" style="background:var(--accent)"></i>Current cap</span>`;
}
// Sign-up lists shown in the draft card: the typical one from the simulation, plus every random list the visitor
// drew with "New random list" (the last 20, per team size). A list is saved as the players who signed up, not as
// teams, so going back to one re-drafts it at the current cap, floor and formula.
const DRAFT_KEY = "tsi.drafts"+N, DRAFT_MAX = 20;
const DRAFTS = Object.assign({sel:"typical", next:1, items:[]}, store.get(DRAFT_KEY,{}));
if(!Array.isArray(DRAFTS.items)) DRAFTS.items=[];
const PBY = new Map(P.map(p=>[p.u,p]));
let LAST_SUP = null; // the latest simulation, so switching lists doesn't rerun it
let REROLLED = false, LAST_DRAFT_SIG = ""; // to say so when a new list drafts the very same teams
const saveDrafts = () => store.set(DRAFT_KEY, DRAFTS);
const hhmm = t => { const d=new Date(t); return String(d.getHours()).padStart(2,"0")+":"+String(d.getMinutes()).padStart(2,"0"); };
// draft one list of players at the current settings: the best teams wanted, and each team's average map win
// against every other team in the draft
function draftList(players, lo){
  const list=players.map(p=>({p, v:valueOf(p,FORM)})), b=bestTeams(list, lo, S.cap, SUP.target);
  const sides=b.keep.map(t=>t.map(m=>m.p));
  const field=sides.map((a,i)=>sides.length<2?NaN:d3.mean(sides.filter((_,j)=>j!==i),x=>winT(a,x)));
  return {list, count:b.count, ts:b.keep, field};
}
function newRandomList(){
  const pool=supPool(), extra=supExtra(), both=pool.concat(extra), n=Math.min(SUP.n,both.length);
  const it={id:DRAFTS.next++, t:Date.now(), pool:SUP.pool, names:drawSignups(n,Math.random,pool.length,extra.length).map(i=>both[i].u)};
  DRAFTS.items.unshift(it); DRAFTS.items=DRAFTS.items.slice(0,DRAFT_MAX); DRAFTS.sel=it.id; saveDrafts();
  REROLLED=true; if(LAST_SUP) renderDraft(LAST_SUP.r, LAST_SUP.dr); REROLLED=false;
}
function initDraftCtl(){
  if(!$("#draftNew")) return;
  $("#draftNew").onclick=newRandomList;
  // forget every drawn list; the typical list stays
  if($("#draftClear")) $("#draftClear").onclick=()=>{ DRAFTS.items=[]; DRAFTS.sel="typical"; DRAFTS.next=1; saveDrafts(); if(LAST_SUP) renderDraft(LAST_SUP.r, LAST_SUP.dr); };
  $("#draftPick").onchange=e=>{ DRAFTS.sel=e.target.value==="typical"?"typical":+e.target.value; saveDrafts(); if(LAST_SUP) renderDraft(LAST_SUP.r, LAST_SUP.dr); };
}
function renderDraft(r,dr){
  const tb=$("#draft tbody"); if(!tb) return;
  LAST_SUP={r,dr};
  const T=SUP.target, nw=r.now, eq=eqSide(), lo=S.cap*(1-SUP.tol/100);
  if(DRAFTS.sel!=="typical" && !DRAFTS.items.some(x=>x.id===DRAFTS.sel)) DRAFTS.sel="typical";
  const item=DRAFTS.items.find(x=>x.id===DRAFTS.sel);
  // the dropdown: typical list first, then saved lists newest first, each with its team count at today's settings
  const sel=$("#draftPick");
  if(sel){ const opt=(v,l)=>`<option value="${v}"${String(DRAFTS.sel)===String(v)?" selected":""}>${l}</option>`;
    sel.innerHTML=opt("typical",`Typical list · ${r.n} sign-ups · ${dr.pick.count} teams`)+
      DRAFTS.items.map(x=>{ const ps=x.names.map(u=>PBY.get(u)).filter(Boolean); const c=bestTeams(ps.map(p=>({p,v:valueOf(p,FORM)})),lo,S.cap,T).count;
        return opt(x.id,`List ${x.id} · ${ps.length} sign-ups · ${c} teams · ${hhmm(x.t)}`); }).join(""); }
  let list, count, ts, field, head;
  if(item){ const ps=item.names.map(u=>PBY.get(u)).filter(Boolean); ({list,count,ts,field}=draftList(ps,lo));
    const lost=item.names.length-ps.length, est=item.pool==="m"?ps.filter(p=>!isMeas(p)).length:0;
    head=`Random list ${item.id}, drawn at ${hhmm(item.t)} from the ${item.pool==="m"?"players with o!TR matches":"TR top 1000"}: ${ps.length} sign-ups${est?`, ${est} of them estimated from pp`:""}${lost?` (${lost} not in this dataset)`:""}, re-drafted at the current settings.`; }
  else { ({ts,field}=dr); count=dr.pick.count; list=dr.pick.ix.map(i=>nw.vals[i]);
    head=`One of the ${SUP_SIMS} random lists of ${r.n} sign-ups${r.extra?` (all ${fmt(r.pool.length)} with o!TR matches, plus ${r.extra} estimated from pp)`:""}, a typical one.`; }
  const used=new Set(ts.flat().map(m=>m.p));
  const pct=w=>w==null||isNaN(w)?"–":`<span class="pill ${winCls(w)}">${(w*100).toFixed(0)}%</span>`;
  tb.innerHTML=ts.length?ts.map((t,i)=>{ const sum=tsum(t), w=eq?winT(t.map(m=>m.p),eq):null;
    return `<tr><td class="n">${i+1}</td>${t.map(m=>`<td><span class="dm">${m.p.u}</span>${isMeas(m.p)?"":` <span class="est" title="No o!TR matches: skill estimated from pp">est.</span>`} <span class="muted small mono">${fmt(m.v)}</span></td>`).join("")}
      <td class="n"><b>${fmt(sum)}</b> <span class="muted small">${sum<S.cap-1?"−"+fmt(S.cap-sum):"at cap"}</span></td><td class="n">${pct(field[i])}</td><td class="n">${pct(w)}</td></tr>`; }).join("")
    :`<tr><td colspan="${N+4}" class="muted" style="white-space:normal">No team of ${N===3?"three":"two"} from this list lands within ${SUP.tol}% of the cap.</td></tr>`;
  // sign-ups worth so much that even the cheapest others on the list push the team over the cap
  const cheap=list.map(x=>x.v).sort((a,b)=>a-b), low=cheap.slice(0,N-1).reduce((a,b)=>a+b,0), out=list.filter(x=>x.v+low>S.cap).map(x=>x.p.u);
  const fw=field.filter(x=>!isNaN(x));
  // when everyone in the pool signs up, every random list is the whole pool and drafts the same teams
  const avail=supMax(), whole=r.n>=avail, btn=$("#draftNew");
  if(btn){ btn.disabled=whole; btn.title=whole?`All ${avail} players sign up, so every list would be the same. Lower Sign-ups to draw different lists.`:""; }
  if($("#draftClear")) $("#draftClear").disabled=!DRAFTS.items.length;
  renderDraftH2H(ts);
  const sig=ts.map(t=>t.map(m=>m.p.u).join("+")).join("|"), same=REROLLED&&sig===LAST_DRAFT_SIG; LAST_DRAFT_SIG=sig;
  $("#draftNote").textContent=(whole?`All ${avail} players sign up, so every list is the same: lower Sign-ups to draw different ones. `:"")+
    (same?`This new list drafts the same teams as the one before: the players who changed don’t make the best ${T}. `:"")+`${head} It makes ${count} near-cap team${count===1?"":"s"}; the best ${Math.min(T,ts.length)} are shown, lifted as close to the cap as the other sign-ups allow. ${fmt(list.length-used.size)} sign-ups are left without a team.`+
    (fw.length>1?` Teams win ${Math.round(d3.min(fw)*100)}–${Math.round(d3.max(fw)*100)}% of their maps against the rest of the field.`:"")+
    (out.length?` Too expensive for any ${N===3?"two others":"other player"} on the list, so they can’t play at this cap: ${out.join(", ")}.`:"");
}
// every team of the shown draft against every other, numbered as in the draft table
function renderDraftH2H(ts){
  const el=$("#draftH2H"), box=$("#draftH2HBox"); if(!el) return;
  if(box) box.hidden=ts.length<2; if(ts.length<2){ el.innerHTML=""; return; }
  const sides=ts.map(t=>t.map(m=>m.p)), who=i=>`team ${i+1} (${sides[i].map(p=>p.u).join(", ")})`;
  const lead=i=>sides[i].reduce((a,b)=>b.th>a.th?b:a); // the team's strongest player names its row
  const cell=(i,j)=>{ if(i===j) return `<td class="n diag">–</td>`; const w=winT(sides[i],sides[j]);
    return h2hCell(w,`${who(i)} wins ${(w*100).toFixed(1)}% of maps against ${who(j)}`); };
  const s=d3.range(ts.length);
  el.innerHTML=`<thead><tr><th scope="col">Row team vs</th>${s.map(j=>`<th scope="col" class="n" title="${who(j)}">${j+1}</th>`).join("")}</tr></thead>
    <tbody>${s.map(i=>`<tr><th scope="row" title="${who(i)}"><span class="muted mono">${i+1}</span> ${lead(i).u}</th>${s.map(j=>cell(i,j)).join("")}</tr>`).join("")}</tbody>`;
}

// =====================================================================  drafted teams, 3v3 (draft3.html)
// No cap and no value formula. 48 players qualify on an individual qualifier: seeds 1–16 are pot 1 and captain a
// team, 17–32 are pot 2, 33–48 pot 3. Captains draft in two snake rounds: 16 → 1 from pot 2, then 1 → 16 from pot 3.
// A team is three players and all three play every map (3v3).
// Two kinds of randomness, both set by the visitor:
//  · who signs up: n players drawn at random from the pool (by default everyone in it), as in the cap pages' supply check
//  · the qualifier: a sign-up's result is their expected score on the pool plus noise, luck × the model's score noise
//    averaged over Q_MAPS maps. At 0% the 48 strongest sign-ups qualify in order; more luck lets weaker players in.
// Captains take the strongest player left in the pot (expected score on the pool). Each setting runs DX_RUNS drafts,
// and the same sign-up lists again with a qualifier that ranks by skill alone, as a reference.
const DX_KEY="tsi.draftsim", DX_RUNS=200, Q_MAPS=6, QUAL=48, CAPS=16;
const DX=Object.assign({pool:"m", n:null, luck:100, floor:false}, store.get(DX_KEY,{}));
// Skill-pp floor: a measured player who scores below what their pp predicts is counted at the skill a typical player
// with their pp has (the cap pages' floor, on skill instead of value), in the qualifier, the picks and the map wins alike
const dxFloored = p => DX.floor && isMeas(p) && thFromPP(ownPP(p)) > p.th;
const dxTh = p => dxFloored(p) ? thFromPP(ownPP(p)) : p.th;
const dxFloorTag = p => dxFloored(p) ? ` <span class="pill mid" title="Scores like ${fmt(skillPP(p.th))}pp, counted at own ${fmt(ownPP(p))}pp">pp floor</span>` : "";
let DX_VIEW=null, DLAST=null, dxTimer=null; // DX_VIEW: the run shown in the draft table (null = the typical one)
const DXP={sort:"th", dir:-1};               // sort of the players table
const dxPool=()=>DX.pool==="m"?P.filter(isMeas):P;
const dxExtra=()=>DX.pool==="m"?P.filter(p=>!isMeas(p)):[];
const dxMax=()=>dxPool().length+dxExtra().length;
// n = null: everyone in the pool signs up (topped up with estimated players to at least QUAL)
const dxN=()=>clamp(DX.n==null?dxPool().length:DX.n, QUAL, dxMax());
const qSd=()=>DX.luck/100*M.sigma/Math.sqrt(Q_MAPS);
function gauss(R){ let u=0; while(!u) u=R(); return Math.sqrt(-2*Math.log(u))*Math.cos(2*Math.PI*R()); }
// one draft from one sign-up list. ix: sign-ups (indices into the candidates), e: expected score on the pool,
// sh: expected score per map, sd: qualifier noise
function dxOnce(ix, e, sh, k, sd, R){
  const seeds=ix.map(i=>({i, q:e[i]+(sd?sd*gauss(R):0)})).sort((a,b)=>b.q-a.q).slice(0,QUAL).map(x=>x.i);
  const byE=(a,b)=>e[b]-e[a], p2=seeds.slice(CAPS,2*CAPS).sort(byE), p3=seeds.slice(2*CAPS).sort(byE);
  const teams=seeds.slice(0,CAPS).map(c=>[c]);
  for(let c=CAPS-1;c>=0;c--) teams[c].push(p2.shift());
  for(let c=0;c<CAPS;c++) teams[c].push(p3.shift());
  // a team's side on a map: the sum of its three expected scores
  const side=teams.map(t=>{ const s=new Float64Array(k);
    for(let m=0;m<k;m++) s[m]=sh[t[0]][m]+sh[t[1]][m]+sh[t[2]][m]; return s; });
  const den=Math.sqrt(6)*M.sigma, w=teams.map(()=>new Float64Array(CAPS));
  for(let i=0;i<CAPS;i++) for(let j=i+1;j<CAPS;j++){ let s=0; for(let m=0;m<k;m++) s+=Phi((side[i][m]-side[j][m])/den); w[i][j]=s/k; w[j][i]=1-s/k; }
  const field=Array.from(w,r=>r.reduce((a,b)=>a+b,0)/(CAPS-1));
  return {seeds, teams, w, field, drift:d3.mean(field,x=>Math.abs(x-.5))};
}
function dxSim(){
  const pool=dxPool(), extra=dxExtra(), n=dxN(), cand=n>pool.length?pool.concat(extra):pool, whole=n>=cand.length;
  const ms=poolMaps(), k=ms.length;
  const sh=cand.map(p=>{ const th=dxTh(p); return Float64Array.from(ms,m=>shareM(th+skAdj(p,m),m)); }), e=sh.map(s=>s.reduce((a,b)=>a+b,0)/k);
  const R=rng(20261130), RQ=rng(7), sd=qSd(), all=cand.map((_,i)=>i), runs=[], base=[]; let b0=null;
  for(let r=0;r<DX_RUNS;r++){
    const ix=whole?all:drawSignups(n,R,pool.length,extra.length);
    runs.push(Object.assign(dxOnce(ix,e,sh,k,sd,RQ),{ix}));
    base.push(whole?(b0||(b0=dxOnce(ix,e,sh,k,0,null))):dxOnce(ix,e,sh,k,0,null));
  }
  // seed against seed: map win of row seed's team against column seed's, over the same runs
  const h2h=d3.range(CAPS).map(i=>d3.range(CAPS).map(j=>{ if(i===j) return null;
    const v=runs.map(x=>x.w[i][j]).sort(d3.ascending);
    return {mean:d3.mean(v), p10:qtl(v,.1), p90:qtl(v,.9), base:d3.mean(base,x=>x.w[i][j])}; }));
  const bySeed=d3.range(CAPS).map(c=>{ const v=runs.map(x=>x.field[c]).sort(d3.ascending);
    return {c, mean:d3.mean(v), p10:qtl(v,.1), p90:qtl(v,.9), base:d3.mean(base,x=>x.field[c])}; });
  // where qualifiers come from: strength rank within their sign-up list (0 = the strongest sign-up)
  const potAt=d3.range(n).map(()=>[0,0,0]), per=new Map(), weakest=[], ranges=[0,0,0,0], capRk=d3.range(CAPS).map(()=>0);
  let inTop=0;
  for(const run of runs){
    const rk=new Map([...run.ix].sort((a,b)=>e[b]-e[a]).map((i,j)=>[i,j])); run.rk=rk;
    for(const i of run.ix){ if(!per.has(i)) per.set(i,{p:cand[i], s:0, q:0, pot:[0,0,0], fw:0}); per.get(i).s++; }
    run.seeds.forEach((i,s)=>{ const pot=s<CAPS?0:s<2*CAPS?1:2, r=rk.get(i), o=per.get(i);
      potAt[r][pot]++; o.q++; o.pot[pot]++; if(r<QUAL) inTop++; ranges[r<QUAL?0:r<2*QUAL?1:r<4*QUAL?2:3]++; if(pot===0) capRk[s]+=r+1; });
    run.teams.forEach((t,c)=>t.forEach(i=>per.get(i).fw+=run.field[c]));
    weakest.push(d3.max(run.seeds,i=>rk.get(i))+1);
  }
  const med=qtl(runs.map(x=>x.drift).sort(d3.ascending),.5);
  const typical=runs.reduce((bi,x,i)=>Math.abs(x.drift-med)<Math.abs(runs[bi].drift-med)?i:bi,0);
  return {pool, extra:Math.max(0,n-pool.length), n, cand, sh, e, k, whole, runs, bySeed, h2h, potAt, per, typical,
    drift:d3.mean(runs,x=>x.drift), baseDrift:d3.mean(base,x=>x.drift),
    top16:d3.mean(runs,x=>x.w[0][CAPS-1]), inTop:inTop/DX_RUNS, weakMed:qtl(weakest.sort(d3.ascending),.5),
    ranges:ranges.map(x=>x/DX_RUNS), capRk:capRk.map(x=>x/DX_RUNS)};
}
function initDraftSim(){
  const pm=P.filter(isMeas).length;
  $$("#dxPool button").forEach(b=>{ b.querySelector(".ct").textContent=fmt(b.dataset.s==="m"?pm:P.length);
    b.onclick=()=>{ DX.pool=b.dataset.s; DX.n=null; DX_VIEW=null; syncDx(); scheduleDraftSim(); }; });
  $("#dxN").oninput=e=>{ const v=+e.target.value; DX.n=v===dxPool().length?null:v; DX_VIEW=null; syncDx(); scheduleDraftSim(); };
  $("#dxLuck").oninput=e=>{ DX.luck=+e.target.value; DX_VIEW=null; syncDx(); scheduleDraftSim(); };
  $("#dxFloor").onchange=e=>{ DX.floor=e.target.checked; DX_VIEW=null; syncDx(); scheduleDraftSim(); };
  $("#dxAnother").onclick=()=>{ if(!DLAST) return; let i; do i=Math.floor(Math.random()*DX_RUNS); while(i===(DX_VIEW??DLAST.typical)); DX_VIEW=i; renderDxTeams(DLAST); };
  $("#dxTypical").onclick=()=>{ DX_VIEW=null; if(DLAST) renderDxTeams(DLAST); };
  syncDx();
}
function syncDx(){
  const np=dxPool().length, n=dxN(), est=Math.max(0,n-np), el=$("#dxN");
  el.min=QUAL; el.max=dxMax(); el.value=n;
  $("#dxNO").textContent=est?`${n} = ${np} + ${est} est.`:n===np?`all ${n}`:`${n} of ${np}`;
  el.setAttribute("aria-valuetext",est?`${n} sign-ups, ${est} estimated from pp`:`${n} of ${np} sign up`);
  // readout: the setting and the swing it puts on a qualifier result, average score per map (1 sd)
  const sw=Math.round(qSd()*1e6/1000), lo=$("#dxLuckO");
  $("#dxLuck").value=DX.luck; lo.innerHTML=DX.luck?`${DX.luck}% <span class="muted">· ±${sw}k</span>`:`0% <span class="muted">· by skill</span>`;
  lo.title=DX.luck?`Each qualifier result swings by about ${sw}k per map (one standard deviation) on a ${Q_MAPS}-map qualifier`:"No luck: the strongest sign-ups qualify, in order";
  $("#dxLuck").setAttribute("aria-valuetext",DX.luck?`${DX.luck}%, a ${sw}k swing per map`:"0%, qualifier by skill alone");
  $$("#dxPool button").forEach(b=>b.setAttribute("aria-pressed",b.dataset.s===DX.pool));
  $("#dxFloor").checked=DX.floor;
  store.set(DX_KEY,DX);
}
function scheduleDraftSim(){ clearTimeout(dxTimer); dxTimer=setTimeout(renderDx,60); } // keeps slider drags smooth
function renderDx(){ syncDx(); const r=dxSim(); DLAST=r; renderDxVerdict(r); renderDxCharts(r); renderDxTeams(r); renderDxPlayers(r); }
const pct0 = x => Math.round(x*100)+"%";
function renderDxVerdict(r){
  const p1=x=>(x*100).toFixed(1), cls=r.drift<=.03?"ok":r.drift<=.08?"mid":"no", ty=r.runs[r.typical].field;
  const s1=r.bySeed[0], s16=r.bySeed[CAPS-1], f1=x=>x<.05?null:x.toFixed(1);
  const rg=[[`${QUAL+1}–${2*QUAL}`,r.ranges[1]],[`${2*QUAL+1}–${4*QUAL}`,r.ranges[2]],[`${4*QUAL+1} and below`,r.ranges[3]]].filter(x=>f1(x[1]));
  $("#dxVerdict").innerHTML=`<div class="card vbox"><span class="small muted">How far a team sits from 50% against the field</span>
    <div class="big">±${p1(r.drift)}<small>% on average</small></div>
    <span><span class="pill ${cls}">${cls==="ok"?"even":cls==="mid"?"close":"uneven"}</span> <span class="small muted">${DX.luck?`±${p1(r.baseDrift)}% if the qualifier ranked by skill alone`:"qualifier ranks by skill alone"}</span></span>
    <span class="small muted">Each team’s average map win against the other 15, over ${DX_RUNS} drafts. In a typical draft the best team wins ${pct0(d3.max(ty))} and the weakest ${pct0(d3.min(ty))}.</span></div>
   <div class="card vbox"><span class="small muted">Seed 1’s team against seed 16’s</span>
    <div class="big">${Math.round(r.top16*100)}<small>% of maps</small></div>
    <span class="small ink2">Against the field, seed 1 wins ${pct0(s1.mean)} and seed 16 ${pct0(s16.mean)}.</span>
    <span class="small muted">Seed 16 has the weakest captain but the first pick from pot 2. Seed 1 has the strongest captain and the first pick from pot 3.</span></div>
   <div class="card vbox"><span class="small muted">Who qualifies</span>
    <div class="big">${Math.round(r.inTop)}<small> of the ${QUAL} strongest sign-ups</small></div>
    <span class="small ink2">The weakest qualifier is typically the #${r.weakMed} strongest of ${r.n} sign-ups.</span>
    <span class="small muted">${rg.length?`Per draft, qualifiers from lower down the sign-up list: ${rg.map(([a,b])=>`${f1(b)} from #${a}`).join(", ")}.`:`Practically everyone who qualifies is among the ${QUAL} strongest sign-ups.`}</span></div>`;
}
function renderDxCharts(r){ dxSeedChart(r); dxH2H(r); dxQualChart(r); }
function dxH2H(r){ // the cap pages' "every shape against every other", by captain seed
  const el=$("#dxH2H"); if(!el) return;
  const cell=(i,j)=>{ const c=r.h2h[i][j]; if(!c) return `<td class="n diag">–</td>`;
    const w=c.mean, tip=`Seed ${i+1}’s team wins ${(w*100).toFixed(1)}% of maps against seed ${j+1}’s, averaged over ${DX_RUNS} drafts. Middle 80% of drafts: ${pct0(c.p10)}–${pct0(c.p90)}.`+
      (DX.luck?` Qualifier by skill alone: ${pct0(c.base)}.`:"");
    return h2hCell(w,tip); };
  const s=d3.range(CAPS);
  el.innerHTML=`<thead><tr><th scope="col">Row seed vs</th>${s.map(j=>`<th scope="col" class="n">${j+1}</th>`).join("")}</tr></thead>
    <tbody>${s.map(i=>`<tr><th scope="row">Seed ${i+1}</th>${s.map(j=>cell(i,j)).join("")}</tr>`).join("")}</tbody>`;
}
function dxSeedChart(r){
  const el=$("#dxSeed"); if(!el) return; el.innerHTML="";
  const W=clamp(el.clientWidth||900,320,1120), H=300, m={l:44,r:16,t:16,b:36}, d=r.bySeed;
  const x=d3.scaleBand().domain(d.map(v=>v.c)).range([m.l,W-m.r]).padding(.3);
  const lo=Math.min(.5,d3.min(d,v=>Math.min(v.p10,v.base))), hi=Math.max(.5,d3.max(d,v=>Math.max(v.p90,v.base)));
  const y=d3.scaleLinear().domain([lo-.03,hi+.03]).nice().range([H-m.b,m.t]), cx=c=>x(c)+x.bandwidth()/2;
  const svg=d3.select(el).append("svg").attr("viewBox",`0 0 ${W} ${H}`).attr("width","100%").attr("role","img")
    .attr("aria-label",`Average map win against the field by captain seed: seed 1 ${pct0(d[0].mean)}, seed 16 ${pct0(d[CAPS-1].mean)}`);
  svg.append("g").attr("class","grid").attr("transform",`translate(${m.l},0)`).call(d3.axisLeft(y).ticks(6).tickSize(-(W-m.l-m.r)).tickFormat("")).select(".domain").remove();
  svg.append("g").attr("class","axis").attr("transform",`translate(0,${H-m.b})`).call(d3.axisBottom(x).tickFormat(c=>c+1));
  svg.append("g").attr("class","axis").attr("transform",`translate(${m.l},0)`).call(d3.axisLeft(y).ticks(6).tickFormat(d3.format(".0%")));
  svg.append("text").attr("x",(m.l+W-m.r)/2).attr("y",H-4).attr("text-anchor","middle").text("captain seed");
  svg.append("line").attr("x1",m.l).attr("x2",W-m.r).attr("y1",y(.5)).attr("y2",y(.5)).attr("stroke","var(--ink-2)").attr("stroke-dasharray","5 4");
  svg.append("text").attr("x",W-m.r-4).attr("y",y(.5)-6).attr("text-anchor","end").text("50%: an even team").style("fill","var(--ink)");
  const bw=Math.min(x.bandwidth(),26);
  svg.append("g").selectAll("rect").data(d).join("rect").attr("x",v=>cx(v.c)-bw/2).attr("width",bw).attr("y",v=>y(v.p90)).attr("height",v=>Math.max(2,y(v.p10)-y(v.p90)))
    .attr("rx",3).attr("fill","var(--s1)").attr("fill-opacity",.2);
  if(DX.luck) svg.append("path").attr("d",d3.line().x(v=>cx(v.c)).y(v=>y(v.base))(d)).attr("fill","none").attr("stroke","var(--ink-2)").attr("stroke-width",1.5).attr("stroke-dasharray","4 3");
  svg.append("g").selectAll("circle").data(d).join("circle").attr("cx",v=>cx(v.c)).attr("cy",v=>y(v.mean)).attr("r",5).attr("fill","var(--s1)").attr("stroke","var(--surface)").attr("stroke-width",2);
  svg.append("g").selectAll("rect").data(d).join("rect").attr("x",v=>x(v.c)-x.step()*x.paddingInner()/2).attr("width",x.step()).attr("y",m.t).attr("height",H-m.b-m.t).attr("fill","transparent")
    .on("mousemove",(e,v)=>showTip(e,`<b>Seed ${v.c+1}</b><br>Against the field: ${pct0(v.mean)} of maps<br>Middle 80% of drafts: ${pct0(v.p10)}–${pct0(v.p90)}`+
      (DX.luck?`<br>Qualifier by skill alone: ${pct0(v.base)}`:"")+`<br>Captain: typically the #${Math.round(r.capRk[v.c])} strongest sign-up`)).on("mouseleave",hideTip);
  $("#dxSeedLegend").innerHTML=`<span><i class="sw" style="background:var(--s1)"></i>Average over ${DX_RUNS} drafts</span><span><i class="sw band"></i>Middle 80% of drafts</span>`+
    (DX.luck?`<span><i class="sw dash"></i>Same sign-ups, qualifier by skill alone</span>`:"");
}
function dxQualChart(r){
  const el=$("#dxQual"); if(!el) return; el.innerHTML="";
  // up to the weakest sign-up who still qualifies in at least 1% of drafts, plus a little room
  let last=QUAL; r.potAt.forEach((v,i)=>{ if(v[0]+v[1]+v[2]>=DX_RUNS*.01) last=Math.max(last,i+1); });
  const xmax=Math.min(r.n, Math.ceil(last*1.1)+2);
  const d=r.potAt.slice(0,xmax).map((v,i)=>({r:i+1, a:v[0]/DX_RUNS, b:v[1]/DX_RUNS, c:v[2]/DX_RUNS}));
  // drawn as a 5-rank running mean so 200 drafts read as a curve, not as noise; the tooltip gives each rank's own numbers
  const sm=d.map((v,i)=>{ const w=d.slice(Math.max(0,i-2),i+3); return {r:v.r, a:d3.mean(w,x=>x.a), b:d3.mean(w,x=>x.b), c:d3.mean(w,x=>x.c)}; });
  const W=clamp(el.clientWidth||900,320,1120), H=280, m={l:44,r:16,t:16,b:36};
  const x=d3.scaleLinear().domain([1,xmax]).range([m.l,W-m.r]), y=d3.scaleLinear().domain([0,1]).range([H-m.b,m.t]);
  const svg=d3.select(el).append("svg").attr("viewBox",`0 0 ${W} ${H}`).attr("width","100%").attr("role","img")
    .attr("aria-label",`Chance of each pot by strength rank among ${r.n} sign-ups`);
  svg.append("g").attr("class","grid").attr("transform",`translate(${m.l},0)`).call(d3.axisLeft(y).ticks(4).tickSize(-(W-m.l-m.r)).tickFormat("")).select(".domain").remove();
  const ar=(y0,y1)=>d3.area().x(v=>x(v.r)).y0(v=>y(y0(v))).y1(v=>y(y1(v))).curve(d3.curveMonotoneX)(sm);
  svg.append("path").attr("d",ar(()=>0,v=>v.a)).attr("class","pot-1");
  svg.append("path").attr("d",ar(v=>v.a,v=>v.a+v.b)).attr("class","pot-2");
  svg.append("path").attr("d",ar(v=>v.a+v.b,v=>v.a+v.b+v.c)).attr("class","pot-3");
  // where the pots would split with no qualifier luck
  let lastLab=-99; // labels drop out when they would touch the one before (narrow screens)
  [CAPS,2*CAPS,QUAL].filter(v=>v<xmax).forEach(v=>{ svg.append("line").attr("x1",x(v+.5)).attr("x2",x(v+.5)).attr("y1",m.t).attr("y2",H-m.b).attr("stroke","var(--ink)").attr("stroke-opacity",.45).attr("stroke-dasharray","3 3");
    if(x(v+.5)-lastLab<34) return; lastLab=x(v+.5);
    svg.append("text").attr("x",x(v+.5)+4).attr("y",m.t+10).text("#"+v).style("fill","var(--ink)"); });
  svg.append("g").attr("class","axis").attr("transform",`translate(0,${H-m.b})`).call(d3.axisBottom(x).ticks(Math.min(10,Math.floor(W/80))).tickFormat(v=>"#"+v));
  svg.append("g").attr("class","axis").attr("transform",`translate(${m.l},0)`).call(d3.axisLeft(y).ticks(4).tickFormat(d3.format(".0%")));
  svg.append("text").attr("x",(m.l+W-m.r)/2).attr("y",H-4).attr("text-anchor","middle").text(`strength rank among the ${r.n} sign-ups`);
  const hl=svg.append("line").attr("stroke","var(--ink-2)").attr("y1",m.t).attr("y2",H-m.b);
  svg.append("rect").attr("x",m.l).attr("y",m.t).attr("width",W-m.l-m.r).attr("height",H-m.b-m.t).attr("fill","transparent")
    .on("mousemove",e=>{ const v=d[clamp(Math.round(x.invert(d3.pointer(e)[0]))-1,0,d.length-1)]; hl.attr("x1",x(v.r)).attr("x2",x(v.r));
      showTip(e,`<b>#${v.r} strongest sign-up</b><br>Pot 1, captain: ${pct0(v.a)}<br>Pot 2: ${pct0(v.b)}<br>Pot 3: ${pct0(v.c)}<br>Does not qualify: ${pct0(Math.max(0,1-v.a-v.b-v.c))}`); })
    .on("mouseleave",()=>{ hideTip(); hl.attr("x1",-9).attr("x2",-9); });
}
function renderDxTeams(r){
  const tb=$("#dxTeams tbody"); if(!tb) return;
  const ix=DX_VIEW??r.typical, run=r.runs[ix], seedOf=new Map(run.seeds.map((x,s)=>[x,s]));
  const cell=ci=>{ const p=r.cand[ci], s=seedOf.get(ci), rk=run.rk.get(ci);
    return `<td><span class="muted small mono qs" title="Qualifier seed">Q${s+1}</span> <span class="dm">${p.u}</span>${isMeas(p)?"":` <span class="est" title="No o!TR matches: skill estimated from pp">est.</span>`}${dxFloorTag(p)}${rk>=QUAL?` <span class="luck" title="The #${rk+1} strongest of ${r.n} sign-ups, through as seed ${s+1} on qualifier luck">lucky</span>`:""}
      <span class="mono small str" title="Global rank and pp">#${fmt(p.gr)} · ${fmt(p.pp)}pp</span></td>`; };
  tb.innerHTML=run.teams.map((t,c)=>{
    return `<tr><td class="n">${c+1}</td>${t.map(cell).join("")}<td class="n"><span class="pill ${winCls(run.field[c])}">${pct0(run.field[c])}</span></td></tr>`; }).join("");
  const lucky=run.seeds.filter(i=>run.rk.get(i)>=QUAL).length;
  $("#dxTeamsNote").textContent=`Draft ${ix+1} of ${DX_RUNS}${DX_VIEW==null?", a typical one: its spread from 50% is the median":""}. `+
    `${r.whole?`Everyone in the pool signed up (${r.n})`:`${r.n} random sign-ups`}; ${lucky?`${lucky} qualified on luck from outside the ${QUAL} strongest`:`the ${QUAL} strongest qualified`}. `+
    `Teams win ${pct0(d3.min(run.field))}–${pct0(d3.max(run.field))} of their maps against the rest.`+
    (DX.floor?(n=>` ${n} of the ${QUAL} qualifiers ${n===1?"is":"are"} counted at the skill-pp floor.`)(run.seeds.filter(i=>dxFloored(r.cand[i])).length):"");
  $("#dxTypical").disabled=DX_VIEW==null;
  // everyone signs up and the qualifier has no luck: all drafts are the same one
  const same=r.whole&&!DX.luck, an=$("#dxAnother"); an.disabled=same;
  an.title=same?"With no qualifier luck and everyone signing up, every draft is the same. Add luck or lower Sign-ups.":"";
}
function renderDxPlayers(r){
  const tb=$("#dxPlayers tbody"); if(!tb) return;
  const cols=[["u","Player"],["th","Skill",1],...(r.whole?[]:[["s","Signs up",1]]),["q","Qualifies",1],["p1","Pot 1",1],["p2","Pot 2",1],["p3","Pot 3",1],["fw","Team vs field",1]];
  if(r.whole&&DXP.sort==="s") DXP.sort="th";
  const rows=[...r.per.values()].filter(o=>o.q>0).map(o=>({p:o.p, u:o.p.u, th:dxTh(o.p), s:o.s/DX_RUNS, q:o.q/o.s, p1:o.pot[0]/o.s, p2:o.pot[1]/o.s, p3:o.pot[2]/o.s, fw:o.fw/o.q}));
  const k=DXP.sort; rows.sort((a,b)=>(typeof a[k]==="string"?a[k].localeCompare(b[k]):a[k]-b[k])*DXP.dir);
  $("#dxPlayers thead tr").innerHTML=cols.map(([k2,h,n])=>`<th data-k="${k2}"${n?' class="n"':""}${k2===k?` aria-sort="${DXP.dir<0?"descending":"ascending"}"`:""}>${h}</th>`).join("");
  $$("#dxPlayers thead th").forEach(th=>th.onclick=()=>{ const k2=th.dataset.k; if(DXP.sort===k2) DXP.dir*=-1; else { DXP.sort=k2; DXP.dir=k2==="u"?1:-1; } renderDxPlayers(r); });
  const pc=x=>x<.005?`<span class="muted">–</span>`:pct0(x);
  tb.innerHTML=rows.map(o=>`<tr><td>${o.u}${isMeas(o.p)?"":` <span class="est" title="No o!TR matches: skill estimated from pp">est.</span>`}${dxFloorTag(o.p)}</td><td class="n">${o.th.toFixed(2)}</td>${r.whole?"":`<td class="n">${pct0(o.s)}</td>`}
    <td class="n">${pc(o.q)}</td><td class="n">${pc(o.p1)}</td><td class="n">${pc(o.p2)}</td><td class="n">${pc(o.p3)}</td><td class="n"><span class="pill ${winCls(o.fw)}">${pct0(o.fw)}</span></td></tr>`).join("");
  $("#dxPCount").textContent=`${rows.length} players qualify in at least one of the ${DX_RUNS} drafts`;
}

// ---------- wiring
// The skill-pp explainer's figures, worked out for the loaded dataset at fixed reference settings
// (20,000 cap, this dataset's typical pool level, c = 0, pp floor on), so they never go stale.
function renderSppRef(){
  if(FORM!=="skillpp"||!$("#refCeil")) return;
  const keep={cap:S.cap,pool:S.pool,poolMode:S.poolMode,c:S.c,ppFloor:S.ppFloor,limit:S.limit};
  const lvl=+D.pool.median.toFixed(2), pct=x=>(x*100).toFixed(1)+"%", W=["no","one","two","three","four","five","six","seven","eight","nine","ten"];
  const names=a=>a.length<2?a.join(""):a.slice(0,-1).join(", ")+" and "+a[a.length-1];
  try{
    Object.assign(S,{cap:20000,pool:lvl,poolMode:"level",c:0,ppFloor:true,limit:150000});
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
  if(FORM){renderEq(); if(N===3) render3(); else {renderVerdict(); renderStars(); renderStarH2H(); renderTeam(); scheduleSupply();} renderK(); renderPC();}
  else if(DRAFT) scheduleDraftSim();
  else {renderRated(); renderMap(); if(S.sel) renderDetail();}
}
buildHead();
if(FORM){
  renderSppRef();
  $("#plist").innerHTML=P.concat(RATED).map(p=>`<option value="${p.u}">`).join("");
  const rt=N===3?renderTeam3:renderTeam; ["#t1","#t2","#t3"].forEach(id=>{if($(id)) $(id).oninput=rt});
  if(N===3) init3(); else initSupply();
} else if(DRAFT){
  initDraftSim();
} else {
  renderFacts(); initPredictor(); initRate(); renderPool(); renderPP(); renderTrust();
  fetch("/api/health").then(r=>r.ok?r.json():null).catch(()=>null).then(h=>{if(h&&h.ok) return;
    $$("#addMap button, #addMap input, #addMap select").forEach(x=>x.disabled=true);
    $("#poolMsg").textContent="Map lookups need the dashboard server (python serve.py, or the hosted copy). This copy is read-only.";
    $("#rateBtn").disabled=true;$("#rateU").disabled=true;$("#rateMsg").textContent="Rating players needs the dashboard server (python serve.py, or the hosted copy).";});
}
update();
addEventListener("resize",()=>{clearTimeout(window.__rz);window.__rz=setTimeout(()=>{renderPP();renderK();renderPC();renderMap();if(S.sel)renderDetail();if(FORM)renderSupply();if(DRAFT&&DLAST)renderDxCharts(DLAST)},200)});
})();
