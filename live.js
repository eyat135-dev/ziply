/* ============================================================
   Ziply live recording: speech -> counts in 10 categories.
   The words live in dictionary.js. The recording engine (auto restart, saved audio) lives in index.html.
   Part 1 turns text into counted items. Part 2 keeps them in the bag draft. Part 3 is the screen.
   ============================================================ */
(() => {
'use strict';
const D = typeof ZIPLY_DICT==='undefined' ? null : ZIPLY_DICT;
const UNDO='[בטל]', FLAG='[לבדיקה]', LOW='[?]';            // marks written into the transcript by the buttons and by low confidence
const RULES = Object.assign({ minConfidence:.55, maxQty:30, chatDistance:3, silenceSeconds:25, targetPercent:10 }, D?.rules);

/* ================= Part 1: text -> events ================= */
const FIN = { 'ך':'כ','ם':'מ','ן':'נ','ף':'פ','ץ':'צ' };
const norm = w => w.replace(/[\u0591-\u05C7]/g,'').replace(/["'׳״`’‘”“]/g,'').replace(/[ךםןףץ]/g,c=>FIN[c]).replace(/יי+/g,'י').replace(/וו+/g,'ו').toLowerCase();
const stem = n => { const s=n.replace(/(ימ|ות|ה|ת|י)$/,''); return s.length>=3 ? s : n; };
const list = s => String(s||'').split(/[,\n]/).map(x=>x.trim()).filter(Boolean);
const FAMILY = { TOP:{long:'TOP_LONG',short:'TOP_SHORT'}, PANTS:{long:'PANTS_LONG',short:'PANTS_SHORT'} };
const famOf = ids => Object.keys(FAMILY).find(f=>ids.every(i=>Object.values(FAMILY[f]).includes(i))) || null;

const LEX = { stem:new Map(), norm:new Map() };             // first word -> phrases that start with it
const CATS10 = D ? D.categories : [], catName = id => CATS10.find(c=>c.id===id)?.name || '';
let DUAL=new Set(), IGNORE=new Set(), SOCKS=new Set(), SIZEW=new Set(), NOTCOUNT=new Set(), MATERIAL=new Set();
function add(kind, phrase, t, v){
  const w=phrase.split(/\s+/).map(norm).map(kind==='stem'?stem:x=>x); if(!LEX[kind].has(w[0])) LEX[kind].set(w[0],[]);
  LEX[kind].get(w[0]).push({ w, t, v, text:phrase });
}
if(D){
  D.categories.forEach(c=>list(c.words).forEach(p=>add('stem',p,'item',{cat:c.id})));
  D.unclear.forEach(u=>list(u.words).forEach(p=>add('stem',p,'item',{between:u.between})));
  list(D.long).forEach(p=>add('stem',p,'mod','long')); list(D.short).forEach(p=>add('stem',p,'mod','short'));
  for(const [n,s] of Object.entries(D.numbers)) list(s).forEach(p=>add('norm',p,'num',+n));
  for(const [k,s] of Object.entries(D.commands)) list(s).forEach(p=>add('norm',p.replace(/\s+ל$/,''),k));
  list(D.chat).forEach(p=>add('norm',p,'chat'));
  const set=(s,f)=>new Set(list(s).map(norm).map(f||(x=>x)));
  DUAL=set(D.dual,stem); IGNORE=set(D.ignore); SOCKS=set(D.socks.words,stem); SIZEW=set(D.sizeWords); NOTCOUNT=set(D.notCount); MATERIAL=set(D.materials,stem);
}
const PRIORITY = ['undo','change','check','less','item','mod','num','pair','set','more','no','about','some','chat'];
const starts = (n,ell) => [n, ...['ו','ה','וה',...(ell?['ל','לה']:[])].filter(p=>n.startsWith(p) && n.length-p.length>=2).map(p=>n.slice(p.length))];

function words(text){
  const t=text.replace(/[\u05BE–—]/g,'-').replace(/(^|[\s,.])([ולבכה])-(?=[\dא-ת])/g,'$1$2 ').replace(/(\d)([א-ת])/g,'$1 $2').replace(/([א-ת])(\d)/g,'$1 $2').replace(/([א-ת])-([א-ת])/g,'$1 $2');
  return (t.match(/\[בטל\]|\[לבדיקה\]|\[\?\]|[,.;:!?\n]+|[^\s,.;:!?\n\[\]]+/g)||[]).map(w=>/^\[/.test(w)?{w,mark:true,n:''}:/^[,.;:!?\n]/.test(w)?{w,brk:true,n:''}:{w,n:norm(w)});
}
function matches(W, i, ell){
  const out=[]; for(const kind of ['norm','stem']) for(const v of starts(W[i].n,ell)) for(const e of LEX[kind].get(kind==='stem'?stem(v):v)||[]){
    if(e.w.every((x,j)=>{ if(!j) return true; const y=W[i+j]; if(!y || !y.n) return false; const f=kind==='stem'?stem:z=>z; return f(y.n)===x || (y.n[0]==='ה' && f(y.n.slice(1))===x); })) out.push({...e, first:v, bare:v===W[i].n}); }
  return out.sort((a,b)=>b.w.length-a.w.length || PRIORITY.indexOf(a.t)-PRIORITY.indexOf(b.t) || b.bare-a.bare);
}
function symbols(W){
  const S=[]; let ell=false;
  const digits=i=>{ const w=W[i]; if(!w||!w.n) return null; const m=w.n.match(/^(\d{1,3})(?:-(\d{1,3}))?$/); return m?{v:+(m[2]||m[1]),range:!!m[2]}:null; };
  const numAt=i=>{ if(!W[i]?.n) return null; const d=digits(i); if(d) return {...d,n:1,digit:true}; const m=matches(W,i,true).find(x=>x.t==='num'); if(!m) return null;
    const nx=W[i+m.w.length]; if(m.v>=20 && nx?.n?.[0]==='ו'){ const u=(LEX.norm.get(nx.n.slice(1))||[]).find(x=>x.t==='num' && x.w.length===1 && x.v<10); if(u) return {v:m.v+u.v,n:m.w.length+1}; }
    return {v:m.v,n:m.w.length}; };
  for(let i=0;i<W.length;){
    const w=W[i], prev=S[S.length-1], push=(t,n,x={})=>{ S.push({t,i,j:i+n-1,...x}); i+=n; };
    if(w.brk){ push('brk',1); continue; }
    if(w.mark){ push(w.w===UNDO?'UNDO':w.w===FLAG?'check':'low',1); ell=false; continue; }
    if(w.n.length===1 && !/\d/.test(w.n)){ i++; continue; }                       // a stray ו / ל / כ
    if(SIZEW.has(w.n) && numAt(i+1)){ let n=1+numAt(i+1).n; if(W[i+n]?.n==='עד' && numAt(i+n+1)) n+=1+numAt(i+n+1).n; i+=n; continue; }   // "מידה 6", "בן 3 עד 4"
    if(NOTCOUNT.has(w.n) && prev && (prev.t==='num'||prev.t==='some') && prev.j===i-1){ push('not',1); continue; }
    const M=matches(W,i,ell), m=M[0], d=digits(i);
    if(d){ push('num',1,{v:d.v,range:d.range}); ell=false; continue; }
    if(!m){ push('x',1,{w:w.w,skip:IGNORE.has(w.n)}); continue; }
    if(m.t==='num'){ const q=numAt(i); push('num',q.n,{v:q.v,word:true}); ell=false; continue; }
    if(m.t==='item'){
      if(m.bare && prev?.t==='item' && prev.j===i-1 && m.w.length===1 && MATERIAL.has(m.w[0])){ push('x',1,{w:w.w,skip:true}); continue; }   // "חולצת ג'ינס": the cloth, not another garment
      const mod=M.find(x=>x.t==='mod' && x.w.length===m.w.length); push('item',m.w.length,{v:m.v,text:m.text,first:m.first,mod:mod?.v}); ell=false; continue;
    }
    push(m.t,m.w.length,{v:m.v,w:w.w,key:m.text}); if(m.t==='change'||m.t==='no') ell=true; else if(m.t==='mod') ell=false;
  }
  S.forEach((s,k)=>{ if(s.t==='less' && S.slice(k+1).find(z=>!(z.t==='x'&&z.skip))?.t!=='num') s.t='chat'; });     // "take off your shoes" is talk, "take off one" is a count
  return S;
}
function parse(text, opt={}){
  if(!D || !text) return [];
  const W=words(text), S=symbols(W), E=[], bySingle=(opt.socks||D.socks.countBy)==='single';
  const last=()=>{ for(let i=E.length-1;i>=0;i--) if(!E[i].dead) return E[i]; return null; };
  let pend=null, chg=null, open=null, more=false, less=false, about=false, some=false, undoKey=null, clauseFrom=0;
  const make=(i,j,x)=>{ const e={ i, j, cat:null, between:null, qty:null, est:false, name:'', flag:'', imp:false, ...x }; e.fam=famOf(e.cat?[e.cat]:e.between||['']); E.push(e); open=e; more=less=some=false; return e; };
  const setCat=(e,cat)=>{ e.cat=cat; e.between=null; e.fam=famOf([cat]); e.name=catName(cat); };
  const flip=(e,v,s)=>{ if(e?.fam){ setCat(e,FAMILY[e.fam][v]); e.j=Math.max(e.j,s.j); return true; } return false; };
  const orphan=tail=>{ const p=pend; pend=null; if(!p) return; const x=(p.x||[]).filter(y=>!y.skip); make(p.i, x.length?x[0].i:p.j, { qty:p.v, est:p.est, name:x[0]?.w||'', flag:x.length?'לא זיהיתי את הפריט':'מספר בלי פריט', tail }); open=null; };
  const clauses=[[]]; S.forEach(s=>{ if(s.t==='brk') clauses.push([]); else clauses[clauses.length-1].push(s); });
  const flat=S.filter(s=>s.t!=='brk');
  for(const C of clauses){
    if(!C.length) continue; clauseFrom=E.length; open=null; const carried=!!pend, chgWas=chg;
    const ni=C.filter(s=>s.t==='item'&&!(s.mod&&ni0(C,s))||s.t==='num'), after=!carried && !chg && ni.length>=2 && ni.length%2===0 && ni.every((s,k)=>s.t===(k%2?'num':'item')) && !C.some(s=>/^(more|less|change|no|undo|UNDO|pair|set)$/.test(s.t)) && !C.slice(C.indexOf(ni[ni.length-1])+1).some(s=>s.t==='mod'||(s.t==='x'&&!s.skip)||s.t==='not');
    if(carried && !['num','item','mod','pair','set','not','undo','UNDO','change','about','x'].includes(C[0].t)) orphan();
    for(let s of C){
      if(s.t==='item' && s.mod && open && !pend && open.fam) s={...s,t:'mod',v:s.mod};      // "חולצה כחולה, שרוול ארוך"
      switch(s.t){
        case 'UNDO': case 'undo':
          if(s.t==='undo'){ if(undoKey && undoKey!==s.key) break; undoKey=s.key; if(pend){ pend=null; break; } }     // "אופס, טעות" is one undo
          else pend=null;
          { const e=last(); if(e) e.dead=true; } open=null; chg=null; more=less=some=false; break;
        case 'check': { const e=last(); if(e) e.flag='סומן לבדיקה'; break; }
        case 'low': E.slice(clauseFrom).forEach(e=>{ if(!e.dead) e.flag=e.flag||'לא נשמע ברור'; }); if(pend) pend.low=true; break;
        case 'change': if(last()) chg={ e:last(), sure:true }; break;
        case 'no': { const nx=flat.slice(flat.findIndex(z=>z.i===s.i)+1).find(z=>!(z.t==='x'&&z.skip)); if(last() && nx && ['num','item','mod'].includes(nx.t)) chg={ e:last(), sure:nx.t==='num' }; break; }
        case 'more': more=true; break;
        case 'less': less=true; break;
        case 'about': about=true; break;
        case 'some': some=true; break;
        case 'not': pend=null; some=about=false; break;
        case 'num':
          undoKey=null;
          if(chg){ chg.e.qty=s.v; chg.e.imp=false; chg.e.est=about; chg.e.j=Math.max(chg.e.j,s.j); chg.n=true; open=chg.e; about=false; break; }
          if(after && open){ open.qty=s.v; open.imp=false; open.est=about; open.j=s.j; open.range=s.range; about=false; break; }
          if(!pend && s.v===1 && s.word && open && open.imp && !more && !less){ open.qty=1; open.imp=false; open.j=s.j; break; }   // "מכנס קצר אחד"
          if(pend){
            if(pend.run && s.v===pend.v+1){ pend.v=s.v; pend.j=s.j; break; }                  // counting out loud: "אחת, שתיים, שלוש"
            if(pend.x) orphan(); else if(open && open.imp){ open.qty=pend.v; open.imp=false; pend=null; }
          }
          pend={ v:s.v, i:pend?pend.i:s.i, j:s.j, est:about, run:s.v===1, range:s.range, two:!!pend, more:more||pend?.more, less:less||pend?.less }; about=false; break;
        case 'pair': case 'set':
          if(pend) { pend.unit=s.t; pend.j=s.j; } else if(/ות$|ימ$/.test(norm(s.w))) some=true; else pend={ v:1, i:s.i, j:s.j, est:false, unit:s.t, more, less }; break;
        case 'item': {
          undoKey=null; const v=s.v, p=pend;
          if(chg){ const e=chg.e; if(v.cat) setCat(e,v.cat); else { e.cat=null; e.between=v.between; e.fam=famOf(v.between); } if(v.cat==='OTHER') e.name=s.text; if(!chg.sure) e.flag='תיקון, כדאי לוודא'; e.j=Math.max(e.j,s.j); chg=null; open=e; break; }
          pend=null; let cat=v.cat||null, l=last(); const isMore=more||p?.more, isLess=less||p?.less;
          if(!cat && isMore && l?.cat && v.between.includes(l.cat)) cat=l.cat;                // "עוד חולצה" right after short-sleeved shirts
          const one=s.first, sock=v.cat==='UNDER_SOCKS' && SOCKS.has(stem(one)) , lone=sock && one===norm('גרב');
          const plural=/(ימ|ות|י)$/.test(one) && one!==stem(one) && !DUAL.has(stem(one));
          let qty=p?p.v:some||plural?null:1, flag='';
          if(some && !p) flag='כמות לא ברורה'; if(p?.two) flag='שני מספרים ברצף'; if(p?.range) flag='טווח, לא מספר'; if(p?.low) flag='לא נשמע ברור'; if((p?.x||[]).filter(x=>!x.skip).length>1) flag='לא בטוח שהמספר שייך לפריט';
          if(sock && qty!=null){
            if(bySingle){ if(p?.unit==='pair') qty*=2; else if(!p && !lone) qty=2; }
            else if(p?.unit!=='pair' && (lone || p?.unit==='set')) flag=flag||'גרב בודדת או זוג?';
          }
          make(p?p.i:s.i, s.j, { cat, between:cat?null:v.between, qty, est:!!p?.est, imp:!p && !some, name:cat==='OTHER'?s.text:catName(cat), flag, less:isLess, sock }); break; }
        case 'mod': {
          if(chg){ flip(chg.e,s.v,s); open=chg.e; chg=null; break; }
          const l=last();
          if(pend && !(pend.x||[]).some(x=>!x.skip) && l?.fam){                               // "5 חולצות, 3 ארוכות ושתיים קצרות"
            const par=l.par||l, p=pend; pend=null; if(!par.cat && !par.dead && par.qty!=null){ par.qty-=p.v; if(par.qty<=0) par.dead=true; }
            const e=make(p.i,s.j,{ cat:FAMILY[l.fam][s.v], qty:p.v, est:p.est, less:p.less, flag:p.two?'שני מספרים ברצף':'' }); e.name=catName(e.cat); if(!par.cat) e.par=par; break; }
          if(open && !pend){ flip(open,s.v,s); break; }
          if(!pend && l && !l.cat && l.fam){ flip(l,s.v,s); break; }                          // the answer to "short or long?"
          if(!pend && more && l?.fam){ const e=make(s.i,s.j,{ cat:FAMILY[l.fam][s.v], qty:1 }); e.name=catName(e.cat); } break; }
        case 'x': if(pend) (pend.x=pend.x||[]).push(s); else if(!s.skip) about=false; break;
      }
    }
    // end of an utterance: a number is still waiting
    if(pend){ const l=last();
      if((pend.x||[]).some(x=>!x.skip)) orphan();
      else if((pend.more||pend.less) && l){ const p=pend; pend=null; make(p.i,p.j,{ cat:l.cat, between:l.between, qty:p.v, est:p.est, name:l.name, less:p.less, flag:p.low?'לא נשמע ברור':'' }); }
      else if(l && l.imp && (open===l || l.qty==null)){ l.qty=pend.v; l.imp=false; l.est=pend.est; l.j=pend.j; pend=null; }
      else if(carried) orphan(); }
    if(chg && (chg.n || chg===chgWas)) chg=null; more=less=about=some=false;
    const talk=C.filter(s=>s.t==='chat'); if(talk.length) E.slice(clauseFrom).forEach(e=>{ if(!e.flag && talk.some(s=>Math.min(Math.abs(s.i-e.j),Math.abs(e.i-s.j))<=RULES.chatDistance)) e.flag='אולי שיחה ברקע'; });
  }
  orphan(true);
  return E.filter(e=>!e.dead).map(e=>({ k:'', i:e.i, cat:e.cat, between:e.between, qty:e.qty, est:e.est, less:!!e.less, name:e.name, tail:!!e.tail, raw:W.slice(e.i,e.j+1).filter(w=>!w.mark).map(w=>w.brk?',':w.w).join(' ').replace(/ ,/g,','),
    check:e.flag || (!e.cat?(e.fam?'קצר או ארוך?':'איזה סוג?'):e.qty==null?'כמה?':e.qty>RULES.maxQty?'כמות גבוהה':'') })).map(e=>({...e, k:e.i+':'+e.raw}));   // the words are part of the key, so a decision never slides onto another item after an edit
}
function ni0(C,s){ return C.slice(0,C.indexOf(s)).some(z=>z.t==='item'); }     // "שרוול ארוך" after a garment describes it
function count(E){
  const t=Object.fromEntries(CATS10.map(c=>[c.id,0])); E.forEach(e=>{ if(!e.check && e.cat) t[e.cat]+=e.less?-e.qty:e.qty; });
  for(const k in t) t[k]=Math.max(0,t[k]); return t;
}
const sum = t => Object.values(t).reduce((a,b)=>a+b,0);
/* against a manual count. The total can hide mistakes that cancel out, so the gap by category is reported too */
function variance(got, man){
  const m=sum(man), g=sum(got); if(!m) return null; const off=CATS10.reduce((s,c)=>s+Math.abs((got[c.id]||0)-(man[c.id]||0)),0);
  return { manual:m, counted:g, total:Math.round((g-m)/m*1000)/10, byCategory:Math.round(off/m*1000)/10, ok:Math.abs(g-m)/m*100<=RULES.targetPercent };
}
function selfTest(){
  return (D?.examples||[]).map(x=>{ const E=parse(x.say,{socks:'pair'}), t=count(E), chk=E.filter(e=>e.check).length; return { say:x.say, ok:CATS10.every(c=>t[c.id]===(x.get[c.id]||0)) && chk===(x.check||0), got:Object.fromEntries(Object.entries(t).filter(e=>e[1])), check:chk }; });
}

/* ================= Part 2: the bag draft ================= */
const sockMode = () => S.sockUnit || D?.socks.countBy || 'pair';
function init(d){                                          // speech saved with the bag earlier was already counted; only what comes next is
  if(d.live) return; d.transcripts.live=d.transcripts.live.trim(); const n=d.transcripts.live.length;
  d.live={ id:uid()+uid(), from:n, ms:0, fix:{}, put:{}, man:{} }; if(n) d.contents.forEach(c=>{ if(c.src==='auto') c.manual=true; });
}
const text = d => d.live ? d.transcripts.live.slice(d.live.from).trim() : d.transcripts.live;
let memo={};
function events(d){
  const t=text(d), m=sockMode(); if(memo.t!==t || memo.m!==m) memo={ t, m, E:parse(t,{socks:m}) };
  return memo.E.flatMap(e=>{ const f=d.live.fix[e.k]; return !f ? [e] : f.drop ? [] : [{...e, cat:f.cat, qty:f.qty, name:f.cat==='OTHER'?(e.cat==='OTHER'&&e.name||f.name||e.name||catName('OTHER')):catName(f.cat), check:'', fixed:true}]; });
}
const waiting = d => events(d).filter(e=>e.check);
/* adds only the difference since last time, so rows typed or corrected by hand are never overwritten */
function apply(d){
  if(!D) return; init(d); const want={}, put=d.live.put;
  events(d).forEach(e=>{ if(e.check) return; const name=e.cat==='OTHER'?e.name||catName('OTHER'):catName(e.cat), key=e.cat==='OTHER'?'OTHER:'+name:e.cat, w=want[key]=want[key]||{ name, cat:e.cat, qty:0, est:false }; w.qty+=e.less?-e.qty:e.qty; w.est=w.est||e.est; });
  for(const key of new Set([...Object.keys(want),...Object.keys(put)])){
    const w=want[key], p=put[key], was=p?.qty||0, now=Math.max(0,w?.qty||0), delta=now-was; if(!delta && !(w?.est && p && !p.est)) continue;
    let row=p && d.contents.find(c=>c.id===p.id);
    if(!row && delta>0){ const rk=rowKey(w.name); row=d.contents.find(c=>keysOf(c).includes(rk));
      if(!row){ row={ id:uid(), name:w.name, qty:null, est:false, src:'live', keys:[rk], heard:null, check:'', media:[], tags:[] }; if(CATS10.find(c=>c.id===w.cat)?.seasonHint===false) row.stay=true; d.contents.push(row); } }
    if(row){ row.qty=Math.max(0,(row.qty||0)+delta)||null; if(w?.est) row.est=true; if(!row.qty && row.src==='live' && !row.media.length && !row.tags.length) d.contents=d.contents.filter(c=>c!==row); }
    if(now) put[key]={ id:row?.id||p?.id, qty:now, est:!!w?.est }; else delete put[key];
  }
}
function finish(d){                                        // on save: what was not reviewed becomes a row marked for checking, nothing is lost
  if(!d.live) return; writeLog(d);
  waiting(d).forEach(e=>{ d.contents.push({ id:uid(), name:e.cat?(e.cat==='OTHER'?e.name:catName(e.cat)):(e.name||e.raw), qty:e.less?null:e.qty, est:e.est, src:'live', keys:['live:'+e.k], heard:null, check:`${e.check} נשמע: "${e.raw}"`, media:[], tags:[] }); d.live.fix[e.k]={ drop:true, moved:true }; });
}
/* results of one listening session -> text. Final parts are kept apart, unsure ones are marked, button presses stay where they happened */
function compose(R, results){
  R.last=results; R.marks=R.marks||[]; const seen=R.seen=R.seen||[], now=Date.now(), parts=[], phone=/Android/i.test(navigator.userAgent); let i=-1;
  for(const r of results){ i++; const t=r[0].transcript.trim(); if(!t) continue; const s=seen[i]=seen[i]||{ first:now, last:now, t }; if(s.t!==t){ s.t=t; s.last=now; }
    const c=r[0].confidence, x={ i, t, fin:!!r.isFinal, low:!!r.isFinal && c>0 && c<RULES.minConfidence }, p=parts[parts.length-1];
    if(phone && p && t.startsWith(p.t) && s.first-seen[p.i].last<1000) parts[parts.length-1]=x; else parts.push(x); }     // Android repeats earlier words right away; a real repeat comes later
  let n=0, out=[]; const marks=at=>R.marks.filter(m=>m.at===at).forEach(m=>out.push(m.tx)); marks(0);
  parts.forEach(p=>{ p.t.split(/\s+/).forEach(w=>{ out.push(w); marks(++n); }); if(p.low) out.push(LOW); if(p.fin) out.push(','); });
  R.words=n; R.marks.filter(m=>m.at>n).forEach(m=>out.push(m.tx)); return out.join(' ').replace(/ ,/g,',').replace(/,\s*$/,'');
}
function mark(tx){
  const R=REC; if(!R || R.zone!=='live') return;
  if(R.sess){ R.marks.push({ at:R.words||0, tx }); R.sess=compose(R,R.last); } else R.done=joinTxt(R.done||'',tx);
  applyText(R); drawRec();
}

/* ---- field-test log: heard -> parsed -> corrected. Off until switched on in settings, stays on this device ---- */
const LOG='ziply.livelog', readLog=()=>{ try{ return Object.assign({on:false,rows:[]},JSON.parse(localStorage.getItem(LOG)||'{}')); }catch(e){ return {on:false,rows:[]}; } };
const keepLog = l => { try{ localStorage.setItem(LOG,JSON.stringify(l)); }catch(e){} };
function writeLog(d){
  const l=readLog(), t=text(d); if(!l.on || !t || !D) return; const raw=parse(t,{socks:sockMode()}), got=count(events(d));
  const row={ id:d.live.id, at:new Date().toISOString(), bag:d.bag_id, seconds:Math.round(d.live.ms/1000), socks:sockMode(), transcript:t,
    parsed:raw.map(e=>({ heard:e.raw, category:e.cat, qty:e.less?-e.qty:e.qty, check:e.check||undefined })),
    corrected:raw.flatMap(e=>{ const f=d.live.fix[e.k]; return f ? [{ heard:e.raw, was:e.check, ...(f.moved?{left:'לא נבדק'}:f.drop?{removed:true}:{category:f.cat,qty:f.qty}) }] : e.check ? [{heard:e.raw,was:e.check,left:'לא נבדק'}] : []; }),
    totals:got, table:d.contents.map(c=>({name:c.name,qty:c.qty})), manual:sum(d.live.man)?d.live.man:undefined, variance:variance(got,d.live.man)||undefined };
  l.rows=[...l.rows.filter(r=>r.id!==row.id),row].slice(-50); keepLog(l);
}

/* ================= Part 3: the screen ================= */
let el=null, mode='', timer=null, busyStart=false, warn=null, snd=null, meter=null, tmp={}, hot='', prevT={}, hiddenAt=0;
const q = s => el && el.querySelector(s);
const recOn = () => typeof REC!=='undefined' && REC && REC.zone==='live' && REC.d===draft ? REC : null;
function beep(){
  try{ snd=snd||new (window.AudioContext||window.webkitAudioContext)(); snd.resume(); const t=snd.currentTime+.05;
    [880,660,880,660].forEach((f,i)=>{ const o=snd.createOscillator(), g=snd.createGain(); o.type='square'; o.frequency.value=f; g.gain.setValueAtTime(.0001,t+i*.25); g.gain.linearRampToValueAtTime(.4,t+i*.25+.02); g.gain.setValueAtTime(.4,t+i*.25+.18); g.gain.linearRampToValueAtTime(.0001,t+i*.25+.22); o.connect(g).connect(snd.destination); o.start(t+i*.25); o.stop(t+i*.25+.23); }); }catch(e){}
  try{ navigator.vibrate?.([400,150,400,150,400]); }catch(e){}
}
const WARN = {
  stop:'ההקלטה נעצרה. מה שנאמר עד עכשיו נשמר', silent:()=>`לא שומעים אותך כבר ${RULES.silenceSeconds} שניות`, cut:'המיקרופון נותק. מה שנאמר עד עכשיו נשמר',
  net:'אין חיבור לאינטרנט, ולכן הספירה עצרה', dead:'הספירה החיה לא עובדת כרגע. האודיו נשמר ואפשר לתמלל אחר כך', back:'הייתם מחוץ למסך, וייתכן שחלק לא נקלט'
};
function alarm(k){ if(warn && warn.k===k){ if(k!=='silent' || warn.n>=3 || Date.now()-warn.at<RULES.silenceSeconds*1000) return; warn.n++; warn.at=Date.now(); } else warn={ k, n:1, at:Date.now() }; beep(); drawWarn(); }
function calm(){ if(warn){ warn=null; drawWarn(); } }
function drawWarn(){ const e=q('#lvWarn'); if(!e) return; const m=warn && WARN[warn.k]; e.hidden=!warn; e.innerHTML=warn?`<b>⚠️ ${esc(typeof m==='function'?m():m)}</b><button type="button" class="btn big" data-a="resume">▶ המשך הקלטה</button>`:''; }
function hears(R){                                         // audio only: no words arrive, so the volume tells whether someone is speaking
  try{ if(meter?.s!==R.mr.stream){ snd=snd||new AudioContext(); const a=snd.createAnalyser(); a.fftSize=1024; snd.createMediaStreamSource(R.mr.stream).connect(a); meter={ s:R.mr.stream, a, b:new Float32Array(1024) }; }
    meter.a.getFloatTimeDomainData(meter.b); return Math.sqrt(meter.b.reduce((s,x)=>s+x*x,0)/1024)>.02; }catch(e){ return true; }
}
function tickNow(){
  if(!el || mode!=='rec') return; const R=recOn();
  q('#lvTime').textContent=mmss(((draft.live?.ms||0)+(R && !R.opening?recMs(R):0))/1000);
  q('#lvState').textContent=!R?(busyStart?'מפעיל מיקרופון…':'נעצר'):R.opening?'מפעיל מיקרופון…':R.paused?'⏸ מושהה':R.cut?'המיקרופון נותק':R.srDead?'🔴 אודיו בלבד':R.net?'אין חיבור':'🔴 מקשיב';
  const p=q('[data-a=pause]'), t=R?.paused?'▶ המשך':'⏸ השהה'; if(p.textContent!==t) p.textContent=t;
  if(busyStart || R?.opening) return;
  if(!R) return alarm('stop'); if(R.paused){ if(warn) calm(); return; }
  if(R.cut) return alarm('cut'); if(R.net && !navigator.onLine) return alarm('net');
  if(R.srDead){ if(R.mr && hears(R)) R.heard=Date.now(); if(!R.told){ R.told=true; return alarm('dead'); } }
  if(Date.now()-R.heard>RULES.silenceSeconds*1000) return alarm('silent');
  if(warn && !['back','dead'].includes(warn.k)) calm();
}
document.addEventListener('visibilitychange',()=>{ if(!el || mode!=='rec') return; if(document.hidden) hiddenAt=Date.now(); else if(hiddenAt && recOn() && !recOn().paused && Date.now()-hiddenAt>1500){ hiddenAt=0; recOn().heard=Date.now(); alarm('back'); } });

function mount(m){
  mode=m; warn=null; if(!el){ el=document.createElement('div'); el.id='lv'; el.setAttribute('role','dialog'); el.setAttribute('aria-modal','true'); el.setAttribute('aria-label','הקלטה חיה'); document.body.appendChild(el); document.body.style.overflow='hidden';
    el.addEventListener('click',e=>{ const b=e.target.closest('[data-a]'); if(b && !b.disabled) ACT[b.dataset.a](b); }); el.addEventListener('change',e=>{ const f=IN[e.target.dataset.in]; if(f) f(e.target); }); el.addEventListener('input',e=>{ if(e.target.id==='tx_live') IN.text(e.target); });
    el.addEventListener('keydown',e=>{ if(e.key==='Tab'){ const L=[...el.querySelectorAll('button:not(:disabled),input,select,textarea,summary')].filter(x=>x.getClientRects().length), i=L.indexOf(document.activeElement); if(L.length && (e.shiftKey?i<=0:i===L.length-1)){ e.preventDefault(); L[e.shiftKey?L.length-1:0].focus(); } } });
    timer=setInterval(tickNow,500); }
  if(m==='rec'){ prevT={}; hot='';
    el.innerHTML=`<div class="lvTop"><b>${esc(draft.bag_id)}</b><span id="lvState" role="status"></span><span class="timer" id="lvTime">0:00</span></div>
      <div id="lvWarn" role="alert" hidden></div>
      <div class="lvBody"><div class="lvTot"><b id="lvSum">0</b><span>פריטים</span><span id="lvChk"></span></div><div class="lvGrid" id="lvGrid">${CATS10.map(c=>`<div data-c="${c.id}"><span>${esc(c.name)}</span><b>0</b></div>`).join('')}</div>
        <div class="lvHeard" id="lvHeard" aria-live="polite"></div></div>
      <div class="lvBar"><button type="button" class="lvUndo" data-a="undo" disabled>↩ בטל אחרון</button><div class="row"><button type="button" class="btn soft" data-a="pause">⏸ השהה</button><button type="button" class="btn soft" data-a="flag">⚑ לבדיקה</button><button type="button" class="btn" data-a="done">סיום</button></div></div>`; drawRec(); tickNow(); }
  else drawSummary();
}
function drawRec(){
  if(!el || mode!=='rec' || !draft?.live) return; const E=events(draft), t=count(E), chk=E.filter(e=>e.check && !e.tail), l=memo.E[memo.E.length-1], gone=l && draft.live.fix[l.k]?.drop;
  CATS10.forEach(c=>{ if(t[c.id]!==prevT[c.id] && prevT[c.id]!=null) hot=c.id; const x=q(`[data-c="${c.id}"]`); x.lastChild.textContent=t[c.id]; x.classList.toggle('zero',!t[c.id]); }); CATS10.forEach(c=>q(`[data-c="${c.id}"]`).classList.toggle('hot',hot===c.id)); prevT=t;
  q('#lvSum').textContent=sum(t); q('#lvChk').textContent=chk.length?`⚑ ${chk.length} לבדיקה`:'';
  const ask=l && draft.live.fix[l.k] ? '' : l && l.check==='קצר או ארוך?' ? '<b>קצר או ארוך? אפשר פשוט לומר</b>' : l?.check ? `<b>${esc(l.check)}</b>` : '', tail=text(draft).replace(/\[[^\]]*\]/g,'').split(/\s+/).slice(-9).join(' ').replace(/^[\s,]+/,'').replace(/\s+,/g,',');
  q('#lvHeard').innerHTML=(tail?`<span>נשמע: ${esc(tail)}</span>`:'<span>אומרים מה נכנס, למשל: "3 חולצות קצרות", "עוד שתיים", "אופס"</span>')+ask;
  const u=q('[data-a=undo]'); u.disabled=!l||!!gone; u.innerHTML=`↩ בטל אחרון${l&&!gone?`<small>${esc(l.raw)}</small>`:''}`;
}
function rowReview(e){
  const v=tmp[e.k]=tmp[e.k]||{ cat:e.cat||'', qty:e.qty }, two=!e.cat && e.between;
  return `<div class="lvRev"><div><b>"${esc(e.raw)}"</b> <small>${esc(e.check)}${e.less?' (להוריד)':''}</small></div><div class="row"><span class="qty"><button type="button" data-a="rq" data-k="${esc(e.k)}" data-d="-1" aria-label="פחות">−</button><b class="num">${v.qty??'?'}</b><button type="button" data-a="rq" data-k="${esc(e.k)}" data-d="1" aria-label="עוד">+</button></span>
    ${two?e.between.map(c=>`<button type="button" class="pill ${v.cat===c?'on':''}" data-a="rc" data-k="${esc(e.k)}" data-c="${c}">${esc(catName(c))}</button>`).join(''):`<select data-in="cat" data-k="${esc(e.k)}" aria-label="קטגוריה"><option value="">בחרו סוג…</option>${CATS10.map(c=>`<option value="${c.id}" ${v.cat===c.id?'selected':''}>${esc(c.name)}</option>`).join('')}</select>`}
    <span class="row lvEnd">${two && e.qty?'':`<button type="button" class="btn sm" data-a="ok" data-k="${esc(e.k)}" ${v.cat&&v.qty?'':'disabled'} aria-label="אשר">✓</button>`}<button type="button" class="btn ghost sm" data-a="drop" data-k="${esc(e.k)}" aria-label="לא פריט, התעלם">✕</button></span></div></div>`;
}
function compareHtml(){
  const v=variance(count(events(draft)),draft.live.man); if(!v) return `<span class="muted">היעד: סטייה של עד ±${RULES.targetPercent}%</span>`; const s=x=>`<span dir="ltr">${x>0?'+':''}${x}%</span>`;
  return `<div class="sum ${v.ok?'ok':'warn'}"><span><b>${v.ok?'בתוך היעד':'מחוץ ליעד'}</b> · הפרש כולל ${s(v.total)} (${v.counted} מול ${v.manual}) · יעד <span dir="ltr">±${RULES.targetPercent}%</span></span></div><span class="muted">לפי קטגוריות: ${s(v.byCategory).replace('+','')} טעויות. המספר הזה תופס גם טעויות שמתקזזות בסך הכול.</span>`;
}
function drawSummary(){
  const d=draft, E=events(d), W=E.filter(e=>e.check), t=count(E), man=q('#lvMan')?.open, tx=q('#lvTx')?.open, top=q('.lvBody')?.scrollTop||0;
  el.innerHTML=`<div class="lvTop"><b>${esc(d.bag_id)}</b><span>סיכום הקלטה</span><span class="timer">${mmss((d.live.ms||0)/1000)}</span></div>
    <div class="lvBody stack">
      ${W.length?`<section class="stack"><h3>⚠️ ${W.length} לבדיקה</h3><span class="muted">עוד לא נספרו. ✓ מוסיף לספירה, ✕ מתעלם.</span>${W.map(rowReview).join('')}</section>`:`<div class="sum ok"><span>✓ אין מה לבדוק</span></div>`}
      <section><div class="lvTot"><b>${sum(t)}</b><span>פריטים</span></div><div class="lvList">${CATS10.map(c=>`<div class="${t[c.id]?'':'zero'}"><span>${esc(c.name)}${c.id==='UNDER_SOCKS'?` <small>גרביים לפי ${sockMode()==='pair'?'זוג':'יחידה'}</small>`:''}</span><b>${t[c.id]}</b></div>`).join('')}</div></section>
      <details class="livebox" id="lvMan" ${man?'open':''}><summary>השוואה לספירה ידנית (רשות)</summary><div class="stack"><div class="lvList">${CATS10.map(c=>`<label><span>${esc(c.name)}</span><input type="text" inputmode="numeric" maxlength="3" id="mn_${c.id}" data-in="man" data-c="${c.id}" value="${d.live.man[c.id]??''}" placeholder="0"></label>`).join('')}</div><div id="lvCmp" class="stack">${compareHtml()}</div></div></details>
      <details class="livebox" id="lvTx" ${tx?'open':''}><summary>📝 תמלול והקלטות</summary><div class="stack"><div class="recline" id="rs_live" role="status"></div><textarea id="tx_live" rows="5" aria-label="תמלול ההקלטה">${esc(text(d))}</textarea><div id="rl_live"></div></div></details>
    </div>
    <div class="lvBar"><div class="row"><button type="button" class="btn soft" data-a="again">🎙 המשך להקליט</button><button type="button" class="btn" data-a="exit">לטבלת השקית</button></div></div>`;
  q('.lvBody').scrollTop=top; drawRecs('live'); drawRecStatus();
}
function commit(){ applyZone(draft,'live'); touch(draft); }
function setFix(k, f, msg){ const d=draft; d.live.fix[k]=f; commit(); drawSummary(); undoToast(msg,()=>{ if(d._dead || !d.live) return false; delete d.live.fix[k]; applyZone(d,'live'); touch(d); if(el && mode==='sum' && draft===d) drawSummary(); }); }
const confirmRow = k => { const v=tmp[k], e=events(draft).find(x=>x.k===k); if(!e || !v?.cat || !v.qty) return; setFix(k,{ cat:v.cat, qty:v.qty, name:e.name },`נספר: ${v.qty} ${catName(v.cat)}`); };
async function start(){
  try{ snd=snd||new (window.AudioContext||window.webkitAudioContext)(); snd.resume(); }catch(e){}       // sound is allowed only after a tap, so it is prepared here
  if(!SRec && !canAudio()){ mount('sum'); q('#lvTx').open=true; toast('הדפדפן לא תומך בהקלטה. אפשר להקליד או להכתיב לתיבת התמלול'); return; }
  busyStart=true; if(mode!=='rec' || !el) mount('rec'); else calm(); try{ await startRec('live'); }finally{ busyStart=false; } tickNow();
}
function openScreen(){
  if(!D){ toast('יש שגיאה בקובץ dictionary.js, או שהוא חסר'); return; } if(!draft || draft._dead || RC?.kind!=='draft') return; init(draft); tmp={};
  if(recOn()) mount('rec'); else if(text(draft) || draft.recs.some(r=>r.zone==='live' && r.gap)) mount('sum'); else start();
}
function close(){ if(!el) return; if(recOn()) stopRec(); clearInterval(timer); el.remove(); el=null; mode=''; warn=null; document.body.style.overflow=''; line(); }
function line(){                                           // the entry button on the bag screen
  const b=document.querySelector('#lvBtn'), n=document.querySelector('#lvLine'); if(!b || !draft?.live) return; const has=!!text(draft), w=D?waiting(draft).length:0;
  b.textContent=has?'🎙 סיכום והמשך הקלטה':'🎙 התחל הקלטה'; n.innerHTML=w?`<div class="sum warn"><span>⚠️ ${w} קטעים מההקלטה מחכים לבדיקה</span><button type="button" class="btn soft sm" onclick="openLive()">בדוק</button></div>`:'';
}
const ACT = {
  undo:()=>{ calm(); mark(UNDO); }, flag:()=>mark(FLAG),
  pause:()=>{ const R=recOn(); if(!R) return resume(); R.paused?resumeRec():pauseRec(); tickNow(); },
  resume:()=>resume(), again:()=>start(), exit:()=>close(),
  done:async()=>{ busyStart=true; q('[data-a=done]').disabled=true; await stopRec(); busyStart=false; if(el){ commit(); mount('sum'); } },
  rq:b=>{ const v=tmp[b.dataset.k]; v.qty=Math.max(1,Math.min(999,(v.qty||0)+ +b.dataset.d)); drawSummary(); },
  rc:b=>{ const v=tmp[b.dataset.k]; v.cat=b.dataset.c; if(v.qty) confirmRow(b.dataset.k); else drawSummary(); },
  ok:b=>confirmRow(b.dataset.k), drop:b=>setFix(b.dataset.k,{drop:true},'הקטע לא נספר')
};
const IN = {
  cat:e=>{ tmp[e.dataset.k].cat=e.value; drawSummary(); }, text:e=>{ const d=draft; d.transcripts.live=joinTxt(d.transcripts.live.slice(0,d.live.from),e.value,'\n'); commit(); IN.t=clearTimeout(IN.t)||setTimeout(()=>{ if(el && mode==='sum'){ const a=document.activeElement===e, p=e.selectionStart; drawSummary(); if(a){ const n=q('#tx_live'); n.focus({preventScroll:true}); n.setSelectionRange(p,p); } } },900); },
  man:e=>{ const n=parseInt(e.value.replace(/\D/g,''),10); if(n>=0) draft.live.man[e.dataset.c]=n; else delete draft.live.man[e.dataset.c]; e.value=n>=0?n:''; touch(draft); q('#lvCmp').innerHTML=compareHtml(); }
};
function resume(){ calm(); const R=recOn(); if(!R) return start(); snd?.resume?.(); if(!R.paused) try{ R.sr?.abort(); }catch(e){} resumeRec(); tickNow(); }

/* ---- settings: how to count socks, the test log, the dictionary check ---- */
function settingsHtml(){
  if(!D) return '<div class="sum bad"><span>יש שגיאה בקובץ dictionary.js, או שהוא חסר</span></div>'; const l=readLog();
  return `<div class="secTitle">גרביים</div><div class="lsw">${[['pair','זוג = 1'],['single','זוג = 2']].map(([k,n])=>`<button class="pill ${sockMode()===k?'on':''}" onclick="S.sockUnit='${k}';save();renderSettings()">${n}</button>`).join('')}</div>
    <details><summary>🧪 בדיקות שטח</summary><div class="stack" style="margin-top:8px"><label class="chk"><input type="checkbox" ${l.on?'checked':''} onchange="ZiplyLive.logOn(this.checked)"> שמור יומן: מה נשמע, מה נספר ומה תוקן</label><span class="muted">נשמר רק במכשיר הזה, עד 50 שקיות. כולל את כל מה שנאמר בהקלטה.</span>
      <div class="row"><button class="btn soft sm" onclick="ZiplyLive.logOut()" ${l.rows.length?'':'disabled'}>ייצא יומן (${l.rows.length})</button><button class="btn ghost sm" onclick="ZiplyLive.logClear()" ${l.rows.length?'':'disabled'}>מחק יומן</button><button class="btn ghost sm" onclick="ZiplyLive.check()">בדוק מילון</button></div><div id="dictRes"></div></div></details>`;
}
function check(){ const r=selfTest(), bad=r.filter(x=>!x.ok); document.querySelector('#dictRes').innerHTML=`<div class="sum ${bad.length?'bad':'ok'}"><span>${r.length-bad.length} מתוך ${r.length} דוגמאות עברו${bad.map(x=>`<br>✕ ${esc(x.say)} ← ${esc(Object.entries(x.got).map(([k,n])=>n+' '+catName(k)).join(', ')||'כלום')}${x.check?`, ${x.check} לבדיקה`:''}`).join('')}</span></div>`; }

const css=document.createElement('style'); css.textContent=`
#lv{position:fixed;inset:0;z-index:60;background:var(--bg);display:flex;flex-direction:column;max-width:640px;margin:auto}
.lvTop{display:flex;align-items:center;justify-content:space-between;gap:10px;background:var(--brand);color:#fff;padding:calc(12px + env(safe-area-inset-top)) 16px 12px;font-size:17px} .lvTop b{font-size:20px} .lvTop .timer{color:#fff;font-size:20px}
#lvWarn{background:var(--bad);color:#fff;padding:12px 16px;display:grid;gap:10px;font-size:17px} #lvWarn[hidden]{display:none} #lvWarn .btn{background:#fff;color:var(--bad)}
.lvBody{flex:1;overflow:auto;padding:12px 16px;min-height:0} .lvBody h3{margin:0}
.lvTot{display:flex;align-items:baseline;gap:8px;margin-bottom:8px} .lvTot b{font-size:44px;line-height:1;color:var(--brand);font-variant-numeric:tabular-nums} #lvChk{margin-inline-start:auto;color:#7a4313;font-weight:700}
.lvGrid{display:grid;grid-template-columns:1fr 1fr;gap:6px} .lvGrid div{display:flex;align-items:center;justify-content:space-between;gap:6px;background:#fff;border:2px solid var(--line);border-radius:12px;padding:7px 10px;font-size:14px;line-height:1.2;min-width:0} .lvGrid b{font-size:24px;font-variant-numeric:tabular-nums} .lvGrid .zero b,.lvList .zero b{color:var(--muted)} .lvGrid .hot{border-color:var(--brand);background:var(--brand-soft)}
.lvHeard{display:grid;gap:2px;margin-top:10px;min-height:48px;color:var(--muted);font-size:15px} .lvHeard b{color:#7a4313}
.lvBar{padding:10px 16px calc(12px + env(safe-area-inset-bottom));border-top:1px solid var(--line);background:#fff;display:grid;gap:8px} .lvBar .row{flex-wrap:nowrap} .lvBar .row .btn{flex:1;padding:13px 6px}
.lvUndo{border:0;border-radius:14px;background:var(--hl);color:var(--ink);font-weight:800;font-size:20px;min-height:76px;padding:8px;cursor:pointer;display:grid;place-content:center;text-align:center} .lvUndo small{font-size:14px;font-weight:400} .lvUndo:disabled{opacity:.45}
.lvRev{background:#fff;border:1.5px solid var(--hl);border-radius:12px;padding:10px;display:grid;gap:8px} .lvRev small{color:#7a4313} .lvRev select{flex:1 1 130px;min-width:0;width:auto} .lvRev .num{min-width:30px;text-align:center} .lvEnd{margin-inline-start:auto;flex-wrap:nowrap}
.lvList{background:#fff;border:1px solid var(--line);border-radius:12px;padding:2px 12px} .lvList>*{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 0;border-bottom:1px solid var(--line)} .lvList>:last-child{border:0} .lvList small{color:var(--muted)} .lvList b{font-variant-numeric:tabular-nums} .lvList input{width:64px!important;text-align:center;margin:0!important;font-size:16px}
#lv textarea{width:100%;font-size:16px}
@media(max-height:680px){.lvBody{padding-block:8px} .lvTot{margin-bottom:4px} .lvTot b{font-size:30px} .lvGrid{gap:4px} .lvGrid div{padding:3px 8px;font-size:13px} .lvGrid b{font-size:19px} .lvUndo{min-height:58px;font-size:18px} #lvWarn{padding:8px 16px;gap:6px;font-size:15px} #lvWarn .btn{padding:8px} .lvBar{padding-top:8px;gap:6px} .lvBar .row .btn{padding:10px 6px}}
body:has(#lv) .toast{bottom:92px}`; document.head.appendChild(css);

window.ZiplyLive = { open:openScreen, close, line, init, apply:d=>{ apply(d); if(d===draft){ drawRec(); line(); if(el && mode==='sum' && document.activeElement?.id!=='tx_live') drawSummary(); } }, finish, text, compose, settingsHtml, check,
  logOn:on=>{ const l=readLog(); l.on=on; keepLog(l); }, logClear:()=>{ if(confirm('למחוק את יומן הבדיקות?')){ keepLog({...readLog(),rows:[]}); renderSettings(); } },
  logOut:()=>saveBlob(new Blob([JSON.stringify(readLog().rows,null,2)],{type:'application/json'}),`ziply-live-log-${today()}.json`),
  _t:{ parse, count, variance, selfTest, events, waiting, readLog, rules:RULES } };
})();
