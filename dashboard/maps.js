// Map library (maps.html): searches the map catalog through /api/maps. Filter state lives in the URL,
// so a filtered list can be shared or bookmarked.
(function(){
const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const MODS = ["NM","HD","HR","DT","HDHR","HDDT","EZ","FL"];
const PAGE = 50;
const S = {q:"", skills:[], tags:[], mods:[], srMin:"", srMax:"", sort:"n", dir:"desc"};
let SK = null, rows = [], total = 0, open = null, seq = 0;

// ---------------------------------------------------------------- URL state
(function fromURL(){
  const p = new URLSearchParams(location.search), l = k => (p.get(k)||"").split(",").filter(Boolean);
  S.q = p.get("q")||""; S.skills = l("skills"); S.tags = l("tags"); S.mods = l("mods").map(m=>m.toUpperCase());
  S.srMin = p.get("sr_min")||""; S.srMax = p.get("sr_max")||"";
  S.sort = p.get("sort")||"n"; S.dir = p.get("dir")==="asc"?"asc":"desc";
})();
function params(offset){
  const p = new URLSearchParams();
  if(S.q) p.set("q",S.q);
  if(S.skills.length) p.set("skills",S.skills.join(","));
  if(S.tags.length) p.set("tags",S.tags.join(","));
  if(S.mods.length) p.set("mods",S.mods.join(","));
  if(S.srMin!=="") p.set("sr_min",S.srMin);
  if(S.srMax!=="") p.set("sr_max",S.srMax);
  if(S.sort!=="n"||S.dir!=="desc"){ p.set("sort",S.sort); p.set("dir",S.dir); }
  if(offset!=null){ p.set("offset",offset); p.set("limit",PAGE); }
  return p;
}
const filtered = () => !!(S.q||S.skills.length||S.tags.length||S.mods.length||S.srMin!==""||S.srMax!=="");

// ---------------------------------------------------------------- fetch
async function load(append){
  const my = ++seq, tb = $("#tbl tbody");
  if(!append){
    const u = params().toString(); history.replaceState(null,"",u?`?${u}`:location.pathname);
    tb.setAttribute("aria-busy","true");
  }
  $("#more").disabled = true;
  let r;
  try{
    const res = await fetch(`/api/maps?${params(append?rows.length:0)}`);
    if(!res.ok) throw new Error(`the server answered ${res.status}`);
    r = await res.json();
  }catch(e){
    if(my!==seq) return;
    tb.removeAttribute("aria-busy");
    tb.innerHTML = `<tr><td colspan="8" class="state"><b>The map list could not be loaded</b> (${esc(e.message)}). Check that <span class="mono">python serve.py</span> is running, then reload the page.</td></tr>`;
    $("#count").textContent = ""; $("#more").hidden = true;
    return;
  }
  if(my!==seq) return;          // a newer search replaced this one
  if(!SK){ SK = r.skills; facts(r); }
  total = r.total;
  rows = append ? rows.concat(r.maps) : r.maps;
  if(!append) open = null;
  if(SK.names.includes(S.sort) && !S.skills.includes(S.sort)){ S.sort="n"; S.dir="desc"; }
  renderFacets(r.facets); renderRows(); renderActive();
  tb.removeAttribute("aria-busy");
}
let tmr;
const later = () => { clearTimeout(tmr); tmr = setTimeout(()=>load(false), 220); };

// ---------------------------------------------------------------- render
const skLabel = k => SK ? SK.labels[SK.names.indexOf(k)] || k : k;
function facts(r){
  if(!filtered()) $("#facts").innerHTML = `<span><b>${r.total.toLocaleString("en-US")}</b> map versions</span><span><b>${SK.names.length}</b> skill labels</span><span>Click a map to see its full profile</span>`;
}
function renderFacets(f){
  $("#skills").innerHTML = SK.names.map(k=>{
    const on = S.skills.includes(k), n = f.skills[k]||0;
    return `<button type="button" class="skchip" data-k="${k}" aria-pressed="${on}" ${!on&&!n?"disabled":""}>${esc(skLabel(k))}<span class="ct">${n.toLocaleString("en-US")}</span></button>`;
  }).join("");
  const present = new Set([...MODS, ...Object.keys(f.mods).filter(m=>f.mods[m]>=5)]);
  const list = [...present].filter(m=>MODS.includes(m)||f.mods[m]).slice(0,10);
  $("#mods").innerHTML = list.map(m=>`<button type="button" data-m="${m}" aria-pressed="${S.mods.includes(m)}">${m}</button>`).join("");
  $("#tagList").innerHTML = f.tags.map(([t,n])=>`<option value="${esc(t)}">${n} maps</option>`).join("");
}
function renderActive(){
  const pills = [
    ...S.tags.map(t=>`<button type="button" class="apill" data-tag="${esc(t)}" aria-label="Remove tag ${esc(t)}">tag: ${esc(t)}<span aria-hidden="true">×</span></button>`),
  ];
  $("#active").innerHTML = pills.join("");
  $("#reset").hidden = !filtered();
  $("#count").textContent = total ? `${total.toLocaleString("en-US")} map version${total===1?"":"s"}${rows.length<total?`, showing ${rows.length}`:""}` : "";
  const left = total - rows.length;
  $("#more").hidden = left<=0; $("#more").disabled = false;
  $("#more").textContent = `Show ${Math.min(PAGE,left)} more`;
  document.querySelectorAll("#tbl thead th").forEach(th=>{
    th.removeAttribute("aria-sort");
    const k = th.dataset.k==="skill" ? S.skills[0] : th.dataset.k;
    th.classList.toggle("nosort", !k);
    if(k && k===S.sort) th.setAttribute("aria-sort",S.dir==="desc"?"descending":"ascending");
  });
}
const srTxt = sr => sr ? sr.toFixed(2) : "–";
function skillChips(m){
  if(!m.x) return `<span class="muted small">No .osu file</span>`;
  if(!m.skills.length) return `<span class="muted small">Balanced</span>`;
  return m.skills.slice(0,3).map(k=>`<span class="tchip${S.skills.includes(k)?" on":""}">${esc(skLabel(k))}</span>`).join("")
    + (m.skills.length>3?`<span class="muted small">+${m.skills.length-3}</span>`:"");
}
function renderRows(){
  const tb = $("#tbl tbody");
  if(!rows.length){
    tb.innerHTML = `<tr><td colspan="8" class="state"><b>No maps match these filters.</b> Remove a skill or tag, widen the star range or pick more mods.</td></tr>`;
    return;
  }
  tb.innerHTML = rows.map((m,i)=>{
    const key = `${m.id}:${m.mods}`, isOpen = open===key;
    return `<tr data-i="${i}" class="${isOpen?"sel":""}" tabindex="0" aria-expanded="${isOpen}">
      <td class="title">${m.title?esc(m.title):`<span class="muted">Unknown map</span>`}<span class="bid mono">#${m.id}</span></td>
      <td><span class="mod mono">${m.mods}</span></td>
      <td class="n">${srTxt(m.sr)}</td>
      <td class="tests">${skillChips(m)}</td>
      <td class="otags small">${m.tags.slice(0,2).map(t=>esc(t)).join(", ")||`<span class="muted">–</span>`}</td>
      <td class="n">${m.n}</td><td class="n">${m.players}</td><td class="mono small">${m.last||"–"}</td></tr>`
      + (isOpen?`<tr class="detail"><td colspan="8">${detail(m)}</td></tr>`:"");
  }).join("");
}
function detail(m){
  const pos = v => 50 + Math.max(-3,Math.min(3,v))/3*50;
  const prof = m.x ? `<div class="skills"><div class="sk-row sk-head" aria-hidden="true"><span>Skill</span><span>Vs. a typical tournament map</span><span>sd</span><span></span></div>${
    SK.names.map((k,j)=>({k,v:m.x[j]})).sort((a,b)=>b.v-a.v).map(({k,v})=>`<div class="sk-row${v>=SK.map_x?"":v>=0?" lean":" faint"}">
      <span class="sk-l">${esc(skLabel(k))}</span>
      <span class="sk-bar"><i class="sk-zero"></i><i class="sk-th" style="left:${pos(SK.map_x)}%"></i><i class="sk-v ${v>=0?"up":"dn"}" style="left:${Math.min(pos(0),pos(v))}%;width:${Math.abs(pos(v)-pos(0))}%"></i></span>
      <span class="sk-n mono">${v>0?"+":""}${v.toFixed(2)}</span><span></span></div>`).join("")}</div>
    <p class="small muted">The tick marks the labelling threshold (+${SK.map_x} sd). Bars are clipped at ±3.</p>`
    : `<p class="ink2">No .osu file was downloaded for this map, so it has no skill profile.</p>`;
  const d = m.diag||{}, pat = m.pattern;
  const facts = [["Star rating",`${srTxt(m.sr)}★ with ${m.mods}`],["Length",m.len?`${Math.floor(m.len/60)}:${String(m.len%60).padStart(2,"0")}`:"–"],["BPM",m.bpm||"–"],
    ["AR · CS", d.ar!=null?`${d.ar} · ${d.cs}`:"–"],["Longest run",d.longest_run!=null?`${d.longest_run} notes`:"–"],
    ["Bursts · long streams",d.bursts!=null?`${d.bursts} · ${d.long_streams}`:"–"],["Stream spacing",d.stream_ms?`${d.stream_ms} ms`:"–"]];
  return `<div class="mdetail">
    <div>${prof}</div>
    <div class="mside">
      <dl class="kv">${facts.map(([k,v])=>`<dt>${k}</dt><dd>${esc(v)}</dd>`).join("")}</dl>
      ${pat?`<div><h3>Pattern mix</h3><div class="mix" role="img" aria-label="${Object.entries(pat).map(([k,v])=>`${k.replace("_"," ")} ${Math.round(v*100)}%`).join(", ")}">${
        Object.entries(pat).sort((a,b)=>b[1]-a[1]).map(([k,v])=>`<div class="mix-r"><span>${k.replace("_"," ")}</span><span class="mix-b"><i style="width:${Math.round(v*100)}%"></i></span><span class="mono">${Math.round(v*100)}%</span></div>`).join("")}</div></div>`:""}
      ${m.tags.length?`<div><h3>osu! community tags</h3><div class="taglist">${m.tags.map(t=>`<button type="button" class="tagb" data-addtag="${esc(t)}" title="Filter by this tag">${esc(t)}</button>`).join("")}</div></div>`:""}
      <div><h3>Played in</h3><p class="small ink2">${m.tours.map(esc).join(" · ")}</p></div>
      <a class="btn ghost" href="https://osu.ppy.sh/b/${m.id}" target="_blank" rel="noopener">Open on osu!</a>
    </div></div>`;
}

// ---------------------------------------------------------------- inputs
$("#q").value = S.q; $("#srMin").value = S.srMin; $("#srMax").value = S.srMax;
$("#q").addEventListener("input", e=>{ S.q = e.target.value.trim(); later(); });
["srMin","srMax"].forEach(id=>$("#"+id).addEventListener("input", e=>{ S[id] = e.target.value; later(); }));
function addTag(t){ t = (t||"").trim(); if(t && !S.tags.includes(t)){ S.tags.push(t); load(false); } }
$("#tagAdd").onclick = ()=>{ addTag($("#tagIn").value); $("#tagIn").value=""; };
$("#tagIn").addEventListener("keydown", e=>{ if(e.key==="Enter"){ e.preventDefault(); $("#tagAdd").click(); } });
$("#tagIn").addEventListener("change", e=>{   // picking a datalist suggestion adds it straight away
  const v = e.target.value; if([...$("#tagList").options].some(o=>o.value===v)){ addTag(v); e.target.value=""; } });
$("#mods").onclick = e=>{ const b = e.target.closest("button"); if(!b) return;
  const m = b.dataset.m; S.mods = S.mods.includes(m) ? S.mods.filter(x=>x!==m) : S.mods.concat(m); load(false); };
$("#skills").onclick = e=>{ const b = e.target.closest("button"); if(!b) return;
  const k = b.dataset.k; S.skills = S.skills.includes(k) ? S.skills.filter(x=>x!==k) : S.skills.concat(k); load(false); };
$("#active").onclick = e=>{ const b = e.target.closest("[data-tag]"); if(!b) return;
  S.tags = S.tags.filter(t=>t!==b.dataset.tag); load(false); };
$("#reset").onclick = ()=>{ Object.assign(S,{q:"",skills:[],tags:[],mods:[],srMin:"",srMax:""});
  $("#q").value=""; $("#srMin").value=""; $("#srMax").value=""; load(false); };
$("#more").onclick = ()=>load(true);
document.querySelector("#tbl thead").onclick = e=>{ const th = e.target.closest("th"); if(!th||!th.dataset.k) return;
  // "Tests" sorts by how strongly a map tests the first selected skill
  const k = th.dataset.k==="skill" ? S.skills[0] : th.dataset.k; if(!k) return;
  if(S.sort===k) S.dir = S.dir==="desc"?"asc":"desc"; else { S.sort = k; S.dir = k==="title"?"asc":"desc"; }
  load(false); };
const toggle = tr => { const m = rows[+tr.dataset.i], key = `${m.id}:${m.mods}`; open = open===key?null:key; renderRows();
  const again = document.querySelector(`#tbl tbody tr[data-i="${tr.dataset.i}"]`); again && again.focus(); };
$("#tbl tbody").addEventListener("click", e=>{
  const t = e.target.closest("[data-addtag]"); if(t){ addTag(t.dataset.addtag); return; }
  if(e.target.closest("a")) return;
  const tr = e.target.closest("tr[data-i]"); if(tr) toggle(tr); });
$("#tbl tbody").addEventListener("keydown", e=>{ const tr = e.target.closest("tr[data-i]");
  if(tr && (e.key==="Enter"||e.key===" ")){ e.preventDefault(); toggle(tr); } });
load(false);
})();
