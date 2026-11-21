const $ = (id) => document.getElementById(id);
const money = (n) => new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(Number(n)||0);
const iso = (d) => { const x=new Date(d); return new Date(x.getTime()-x.getTimezoneOffset()*60000).toISOString().slice(0,10); };
const dateLabel = (s, opts={month:'short',day:'numeric'}) => s ? new Date(s+'T12:00:00').toLocaleDateString('en-US',opts) : 'No date';
const uid = () => 'id-'+Math.random().toString(36).slice(2,10);
const today = iso(new Date());
let seed = null, state = null, editingWork = null, editingEntry = null, toastTimer, pendingBillScenario = null;
const STORAGE='cashflow-command-center-public-v1';

async function loadSeed(){
  try{const r=await fetch('seed-data.json'); if(r.ok) seed=await r.json();}catch(e){}
  const saved=localStorage.getItem(STORAGE);
  if(saved){try{state=JSON.parse(saved);}catch(e){}}
  if(!state){
    const imported=seed||{transactions:[],bills:[],purchases:[],settings:{}};
    state={
      version:1, transactions:(imported.transactions||[]).map(t=>({...t,id:uid()})),
      bills:(imported.bills||[]).map(b=>({...b,nextDue:b.nextDue||guessDue(b)})),
      purchases:(imported.purchases||[]).map(p=>({...p})),
      workdays:[], settings:{...defaultSettings(),...(imported.settings||{})},
      meta:{importedFrom:imported.importedFrom||'No workbook import',importedAt:imported.importedAt||null}
    };
    save();
  }
  state.transactions ||= []; state.bills ||= []; state.purchases ||= []; state.workdays ||= [];
  state.settings={...defaultSettings(),...(state.settings||{})};
  if(!Array.isArray(state.settings.rateHistory)||!state.settings.rateHistory.length){state.settings.rateHistory=[{effectiveDate:state.settings.rateEffectiveDate||state.settings.startingDate||today,rate:Number(state.settings.hourlyRate)||0}];}
  state.settings.rateHistory.sort((a,b)=>String(a.effectiveDate).localeCompare(String(b.effectiveDate)));
  state.meta ||= {};
  state.meta.payrollModelVersion=1;
  if((state.meta.wishlistSourceVersion||0)<2){
    const legacy=state.purchases.filter(p=>/^purchase-\d+$/.test(String(p.id||'')));
    if(legacy.length>=30){
      legacy.forEach(p=>p.active=false);
      const existing=new Set(state.purchases.map(p=>p.id));
      (seed?.purchases||[]).forEach(p=>{if(!existing.has(p.id))state.purchases.push({...p});});
    }
    state.meta.wishlistSourceVersion=2;
  }
  state.bills.forEach(b=>{if(!b.nextDue)b.nextDue=guessDue(b);});
  save();
}
function defaultSettings(){return {hourlyRate:0,rateEffectiveDate:today,rateHistory:[],anytimePayRate:0,federalRate:0,socialSecurityRate:0,medicareRate:0,coStateRate:0,famliRate:0,benefits:0,'401kRate':0,fixedPostTax:0,garnishmentRate:0,garnishmentProtected:0,startingBalance:0,startingDate:today,buffer:0};}
function save(){localStorage.setItem(STORAGE,JSON.stringify(state));}
function guessDue(b){
  const now=new Date(today+'T12:00:00');
  if(b.frequency==='monthly'){
    const day=Number(b.dayOfMonth)||Number((b.dueText||'').match(/\\d+/)?.[0])||1;
    const make=(year,month)=>new Date(year,month,Math.min(day,new Date(year,month+1,0).getDate()));
    let d=make(now.getFullYear(),now.getMonth());
    if(d<now)d=make(now.getFullYear(),now.getMonth()+1);
    return iso(d);
  }
  if(b.frequency==='weekly'||b.frequency==='biweekly'){
    const match=(b.dueText||'').match(/(Sun|Mon|Tue|Wed|Thu|Fri|Sat)$/i);
    const target={Sun:0,Mon:1,Tue:2,Wed:3,Thu:4,Fri:5,Sat:6}[(match?.[1]||'Wed').slice(0,1).toUpperCase()+(match?.[1]||'Wed').slice(1,3).toLowerCase()]??3;
    const d=new Date(now);
    d.setDate(d.getDate()+((target-d.getDay()+7)%7));
    return iso(d);
  }
  if(b.frequency==='every30')return iso(new Date(now.getTime()+30*86400000));
  // A manual bill with no explicit date must stay unscheduled.
  return b.nextDue||null;
}
function parseDate(s){return new Date(s+'T12:00:00');}
function addDays(s,n){const d=parseDate(s);d.setDate(d.getDate()+n);return iso(d);}
function nextDueAfter(b,from){
  if(b.frequency==='weekly')return addDays(from,7);
  if(b.frequency==='biweekly')return addDays(from,14);
  if(b.frequency==='every30')return addDays(from,30);
  if(b.frequency==='monthly'){const d=parseDate(from);d.setMonth(d.getMonth()+1);const day=b.dayOfMonth||d.getDate();d.setDate(1);d.setDate(Math.min(day,new Date(d.getFullYear(),d.getMonth()+1,0).getDate()));return iso(d);}
  return null;
}
function activeBillsEvents(start,end,bills=state.bills){
  const out=[];
  bills.filter(b=>b.active!==false).forEach(b=>{
    if(!b.nextDue)return;
    let d=b.nextDue, guard=0, first=true;
    while(d<=end&&guard++<100){
      const amount=first&&b.nextAmount!=null?Number(b.nextAmount):Number(b.amount||0);
      if(d>=start)out.push({id:`${b.id}-${d}`,date:d,amount:-amount,description:b.name,kind:'bill',sourceId:b.id});
      first=false;d=nextDueAfter(b,d); if(!d)break;
    }
  });
  return out;
}
function weekStart(s){const d=parseDate(s);d.setDate(d.getDate()-d.getDay());return iso(d);}
function rateForDate(date){const history=(state.settings.rateHistory||[]).filter(x=>x.effectiveDate<=date).sort((a,b)=>a.effectiveDate.localeCompare(b.effectiveDate));return Math.max(0,Number(history.length?history[history.length-1].rate:((state.settings.rateHistory||[])[0]?.rate??state.settings.hourlyRate))||0);}
function workGross(w){return Math.max(0,Number(w.hours)||0)*Math.max(0,Number(w.rate)||rateForDate(w.date));}
function workWeekData(date){
  const start=weekStart(date),end=addDays(start,6);
  const days=state.workdays.filter(w=>w.date>=start&&w.date<=end).sort((a,b)=>a.date.localeCompare(b.date));
  let cumulative=0,withdrawn=0,available=0;
  const detail=days.map(w=>{cumulative+=workGross(w);const cap=cumulative*(Number(w.apRate)||0)/100;available=Math.max(0,cap-withdrawn);const cash=Number(w.cashout)||0;withdrawn+=cash;return {...w,gross:workGross(w),cap,availableBeforeCash:available,remainingAfter:Math.max(0,cap-withdrawn)};});
  const gross=days.reduce((s,w)=>s+workGross(w),0);
  const rate=days.length?Number(days[days.length-1].apRate)||state.settings.anytimePayRate*100:state.settings.anytimePayRate*100;
  const cap=gross*rate/100;
  return {start,end,days,gross,withdrawn,cap,available:Math.max(0,cap-withdrawn),detail,rate};
}
function estimatedNet(gross){
  const s=state.settings,g=Math.max(0,Number(gross)||0);
  const pretax=(Number(s.benefits)||0)+g*(Number(s['401kRate'])||0);
  const federal=g*Number(s.federalRate||0);
  const ss=g*(Number(s.socialSecurityRate)||0);
  const medicare=g*(Number(s.medicareRate)||0);
  const colorado=g*Number(s.coStateRate||0);
  const famli=g*(Number(s.famliRate)||0);
  const disposable=Math.max(0,g-pretax-federal-ss-medicare-colorado-famli);
  const garnishment=Math.max(0,Math.min(disposable*(Number(s.garnishmentRate)||0),disposable-(Number(s.garnishmentProtected)||0)));
  return Math.max(0,disposable-garnishment-(Number(s.fixedPostTax)||0));
}
function paydayEvents(start,end){
  const weeks=new Map();
  state.workdays.forEach(w=>{const key=weekStart(w.date);if(!weeks.has(key))weeks.set(key,[]);weeks.get(key).push(w);});
  const out=[];
  for(const [wk,days] of weeks){
    const payDate=addDays(wk,12); // Generic Friday payday after the Sunday-Saturday workweek
    if(payDate<start||payDate>end)continue;
    const gross=days.reduce((a,w)=>a+workGross(w),0);
    const ap=days.reduce((a,w)=>a+(Number(w.cashout)||0),0);
    const net=estimatedNet(gross);
    out.push({date:payDate,amount:Math.max(0,net-ap),description:`Weekly paycheck (${dateLabel(wk)} week)`,kind:'payday',gross,ap,net});
  }
  return out;
}
function transactionEvents(start,end){
  return state.transactions.filter(t=>t.date>=start&&t.date<=end).map(t=>({...t,amount:Number(t.amount)||0}));
}
function apCashoutEvents(start,end){
  return state.workdays.filter(w=>w.date>=start&&w.date<=end&&(Number(w.cashout)||0)>0)
    .map(w=>({id:`ap-${w.id}`,date:w.date,amount:Number(w.cashout),description:'Instant pay cashout',kind:'ap',sourceId:w.id}));
}
function allEvents(start,end,billsOverride=null){
  return [...transactionEvents(start,end),...apCashoutEvents(start,end),...activeBillsEvents(start,end,billsOverride||state.bills),...paydayEvents(start,end)].sort((a,b)=>a.date.localeCompare(b.date));
}
function projection(days=180,includePurchase=null,billsOverride=null){
  const start=state.settings.startingDate||today,end=addDays(today,days);
  const events=allEvents(today,end,billsOverride);
  let balance=Number(state.settings.startingBalance)||0;
  // Bring opening balance forward to today using dated entries from the starting date.
  const past=allEvents(start,addDays(today,-1));
  past.forEach(e=>balance+=Number(e.amount)||0);
  const rows=[],byDate=new Map();
  events.forEach(e=>{if(!byDate.has(e.date))byDate.set(e.date,[]);byDate.get(e.date).push(e);});
  let low={balance,date:today};
  for(let d=today;d<=end;d=addDays(d,1)){
    const dayEvents=byDate.get(d)||[];
    dayEvents.forEach(e=>balance+=Number(e.amount)||0);
    if(includePurchase&&includePurchase.date===d)balance-=includePurchase.amount;
    if(balance<low.balance)low={balance,date:d};
    rows.push({date:d,events:dayEvents,balance});
  }
  return {rows,ending:balance,low,events};
}
function forecastBalanceOn(date){
  const start=state.settings.startingDate||today;
  let balance=Number(state.settings.startingBalance)||0;
  allEvents(start,date).forEach(e=>balance+=Number(e.amount)||0);
  return balance;
}
function render(){
  renderOverview();renderTimeline();renderWork();renderBills();renderPurchases();renderSettings();
}
function renderOverview(){
  const p=projection(180),monthEnd=addDays(today,30);
  const next30=p.events.filter(e=>e.date<=monthEnd);
  const income=next30.filter(e=>e.amount>0).reduce((a,e)=>a+e.amount,0);
  const out=next30.filter(e=>e.amount<0).reduce((a,e)=>a-e.amount,0);
  $('currentBalance').textContent=money(forecastBalanceOn(today));
  $('income30').textContent=money(income);$('outflow30').textContent=money(out);
  $('lowestBalance').textContent=money(p.low.balance);$('lowestDate').textContent=`${dateLabel(p.low.date)} · next 6 months`;
  $('lowPoint').textContent=p.low.balance<0?'⚠ projected below $0':p.low.balance<Number(state.settings.buffer||0)?'Below your buffer':'';
  const payday=p.events.filter(e=>e.kind==='payday'&&e.date>=today).sort((a,b)=>a.date.localeCompare(b.date))[0];
  $('nextPayday').textContent=payday?dateLabel(payday.date):'—';$('paydayAmount').textContent=payday?money(payday.amount)+' estimated':'Log workdays to forecast';
  $('todayLabel').textContent=new Date().toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric'}).toUpperCase();
  const up=p.events.filter(e=>e.date>=today).slice(0,6);
  $('upcomingList').innerHTML=up.length?up.map(e=>`<div class="activity-item"><div class="activity-main"><b>${esc(e.description)}</b><small>${dateLabel(e.date)} · ${e.kind==='bill'?'Scheduled bill':e.kind==='payday'?'Payday':'Budget entry'}</small></div><span class="amount ${e.amount>=0?'positive':'negative'}">${e.amount>=0?'+':'−'}${money(Math.abs(e.amount))}</span></div>`).join(''):'<div class="empty-state">Nothing scheduled yet. Add a bill or workday to build your forecast.</div>';
}
function renderTimeline(){
  const days=Number($('timelineRange').value||90),p=projection(days),items=[];
  $('timelineSummary').innerHTML=`<span class="summary-chip">End balance: <b>${money(p.ending)}</b></span><span class="summary-chip">Lowest: <b>${money(p.low.balance)}</b> on ${dateLabel(p.low.date)}</span>`;
  p.rows.forEach(row=>row.events.forEach(e=>items.push({...e,running:row.balance})));
  $('timelineList').innerHTML=items.length?items.map(e=>`<div class="timeline-item"><div class="timeline-date">${dateLabel(e.date)}</div><div class="timeline-main"><b>${esc(e.description)}</b><small>${e.kind==='bill'?'Recurring bill':e.kind==='payday'?'Estimated direct deposit':e.kind==='income'?'Income':'Budget entry'}</small></div><div style="text-align:right"><div class="amount ${e.amount>=0?'positive':'negative'}">${e.amount>=0?'+':'−'}${money(Math.abs(e.amount))}</div><div class="timeline-running">${money(e.running)}</div></div>${e.kind!=='bill'&&e.kind!=='payday'?`<button class="mini-button" data-edit-entry="${e.id}">Edit</button>`:''}</div>`).join(''):'<div class="empty-state">No entries in this range.</div>';
  $('timelineList').querySelectorAll('[data-edit-entry]').forEach(b=>b.addEventListener('click',()=>editEntry(b.dataset.editEntry)));
}
function renderWork(){
  const wk=workWeekData(today);
  $('weekGross').textContent=money(wk.gross);$('apAvailable').textContent=money(wk.available);
  $('workDate').value ||= today;$('workRate').value ||= rateForDate($('workDate').value);
  $('workApRate').value ||= Math.round(state.settings.anytimePayRate*100);
  const history=[...state.workdays].sort((a,b)=>b.date.localeCompare(a.date));
  $('workHistory').innerHTML=history.length?history.map(w=>`<div class="simple-item"><div class="simple-main"><b>${dateLabel(w.date)} · ${Number(w.hours).toFixed(2)} hrs</b><small>${money(workGross(w))} gross · Instant pay ${w.apRate}% · cashed out ${money(w.cashout||0)} ${w.notes?'· '+esc(w.notes):''}</small></div><button class="mini-button" data-work-edit="${w.id}">Edit</button></div>`).join(''):'<div class="empty-state">No workdays logged yet. Add one to start the instant-pay and payday forecast.</div>';
  $('workHistory').querySelectorAll('[data-work-edit]').forEach(b=>b.addEventListener('click',()=>editWork(b.dataset.workEdit)));
  renderPaySettings();
  const totalGross=wk.gross,net=estimatedNet(totalGross),ap=wk.withdrawn;
  $('payEstimate').innerHTML=`<div>Estimated weekly take-home before AP: <strong>${money(net)}</strong></div><div>Instant-pay cashouts already withdrawn: <strong>${money(ap)}</strong></div><div>Estimated Friday paycheck deposit: <strong>${money(Math.max(0,net-ap))}</strong></div><small class="muted">Withholding and deductions are estimated from total gross, not gross minus instant-pay cashouts. Actual payroll may differ.</small>`;
}
function renderPaySettings(){
  const s=state.settings;
  const pairs=[['Current configured hourly rate',money(rateForDate(today))],['Next scheduled rate change',(s.rateHistory||[]).filter(x=>x.effectiveDate>today).sort((a,b)=>a.effectiveDate.localeCompare(b.effectiveDate)).map(x=>`${money(x.rate)} on ${dateLabel(x.effectiveDate)}`).join(', ')||'None'],['Federal withholding',(s.federalRate*100).toFixed(2)+'%'],['Social Security',(s.socialSecurityRate*100).toFixed(2)+'%'],['Medicare',(s.medicareRate*100).toFixed(2)+'%'],['State income tax',(s.coStateRate*100).toFixed(2)+'%'],['CO FAMLI',(s.famliRate*100).toFixed(2)+'%'],['Garnishment',(s.garnishmentRate*100).toFixed(0)+'%'],['Fixed post-tax',money(s.fixedPostTax)]];
  $('paySettingsView').innerHTML=pairs.map(([a,b])=>`<div class="setting-chip"><small>${a}</small><b>${b}</b></div>`).join('');
}
function renderBills(){
  const active=state.bills.filter(b=>b.active!==false);
  const selected=$('billScenarioSelect')?.value;
  if($('billScenarioSelect'))$('billScenarioSelect').innerHTML=active.map(b=>`<option value="${b.id}">${esc(b.name)} · ${money(b.amount)}</option>`).join('')||'<option value="">No active bills</option>';
  if(selected&&$('billScenarioSelect')&&active.some(b=>b.id===selected))$('billScenarioSelect').value=selected;
  $('billStats').innerHTML=`<span class="summary-chip">${active.length} active bills</span><span class="summary-chip">${money(active.reduce((a,b)=>a+Number(b.amount||0),0))} scheduled per occurrence</span>`;
  $('billList').innerHTML=active.length?active.sort((a,b)=>(a.nextDue||'').localeCompare(b.nextDue||'')).map(b=>`<div class="bill-item"><div class="bill-main"><b>${esc(b.name)}</b><div class="bill-meta">${money(b.amount)} · ${freqLabel(b.frequency)} · next ${dateLabel(b.nextDue)}</div></div><div class="bill-actions"><button class="mini-button" data-bill-edit="${b.id}">Edit</button><button class="mini-button" data-bill-paid="${b.id}">Paid</button></div></div>`).join(''):'<div class="empty-state">No active bills yet.</div>';
  $('billList').querySelectorAll('[data-bill-edit]').forEach(b=>b.addEventListener('click',()=>editBill(b.dataset.billEdit)));
  $('billList').querySelectorAll('[data-bill-paid]').forEach(b=>b.addEventListener('click',()=>markBillPaid(b.dataset.billPaid)));
}
function freqLabel(f){return ({manual:'One-time',weekly:'Weekly',biweekly:'Every 2 weeks',every30:'Every 30 days',monthly:'Monthly'})[f]||f;}
function renderPurchases(){
  const active=state.purchases.filter(p=>p.active!==false);
  $('purchaseSelect').innerHTML=active.map(p=>`<option value="${p.id}">${esc(p.name)} · ${money(p.cost)}</option>`).join('')||'<option value="">No wishlist items</option>';
  const chosen=active.find(p=>p.id===$('purchaseSelect').value)||active[0];
  if(chosen){$('purchaseSelect').value=chosen.id;if(!$('purchasePrice').dataset.touched)$('purchasePrice').value=chosen.cost;}
  $('purchaseBuffer').value=state.settings.buffer||0;
  $('purchaseList').innerHTML=active.length?active.map(p=>`<div class="purchase-item"><div class="purchase-main"><b>${esc(p.name)}</b><small>${money(p.cost)} · ${esc(p.category||'Uncategorized')}</small>${p.details?`<small>${esc(p.details).slice(0,180)}</small>`:''}</div><div class="purchase-actions"><button class="mini-button" data-purchase-edit="${p.id}">Edit</button><button class="mini-button" data-purchase-select="${p.id}">Plan</button></div></div>`).join(''):'<div class="empty-state">Your wishlist is empty. Add something you are saving for.</div>';
  $('purchaseList').querySelectorAll('[data-purchase-edit]').forEach(b=>b.addEventListener('click',()=>editPurchase(b.dataset.purchaseEdit)));
  $('purchaseList').querySelectorAll('[data-purchase-select]').forEach(b=>b.addEventListener('click',()=>{$('purchaseSelect').value=b.dataset.purchaseSelect;$('purchasePrice').dataset.touched='';renderPurchases();simulatePurchase();}));
}
function renderSettings(){
  $('startingBalance').value=state.settings.startingBalance;$('startingDate').value=state.settings.startingDate;$('startingBuffer').value=state.settings.buffer;
  $('importSummary').innerHTML=`Source workbook: <b>${esc(state.meta?.importedFrom||'Not recorded')}</b><br>Imported budget entries: <b>${state.transactions.length}</b><br>Bill entries: <b>${state.bills.length}</b><br>Wishlist items: <b>${state.purchases.length}</b><br>Workdays logged in app: <b>${state.workdays.length}</b>`;
}
function showPage(name){
  document.querySelectorAll('.page').forEach(p=>p.classList.toggle('active',p.id==='page-'+name));
  document.querySelectorAll('.nav-item').forEach(b=>b.classList.toggle('active',b.dataset.page===name));
  if(name==='overview')renderOverview();
  window.scrollTo({top:0,behavior:'smooth'});
}
function toast(msg){const t=$('toast');t.textContent=msg;t.classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>t.classList.remove('show'),2400);}
function esc(s){return String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
function editWork(id){
  const w=state.workdays.find(x=>x.id===id);if(!w)return;
  editingWork=id;$('workDate').value=w.date;$('workHours').value=w.hours;$('workRate').value=w.rate||rateForDate(w.date);$('workApRate').value=w.apRate;$('workCashout').value=w.cashout;$('workNotes').value=w.notes||'';
  $('workForm').querySelector('button[type=submit]').textContent='Update workday';window.scrollTo({top:0,behavior:'smooth'});
}
function editBill(id){
  const b=state.bills.find(x=>x.id===id);if(!b)return;
  $('billId').value=b.id;$('billName').value=b.name;$('billAmount').value=b.amount;$('billFrequency').value=b.frequency;$('billDue').value=b.nextDue;$('billCategory').value=b.category||'Bills';$('billFormTitle').textContent='Edit bill';$('cancelBillEdit').classList.remove('hidden');$('billForm').scrollIntoView({behavior:'smooth'});
}
function resetBillForm(){ $('billForm').reset();$('billId').value='';$('billFormTitle').textContent='Add a bill';$('cancelBillEdit').classList.add('hidden');$('billDue').value=today;}
function markBillPaid(id){
  const b=state.bills.find(x=>x.id===id);if(!b)return;
  const d=b.nextDue||today;
  state.transactions.push({id:uid(),date:d,amount:-Number(b.nextAmount??b.amount),description:`${b.name} (paid)`,kind:'expense'});
  delete b.nextAmount;const next=nextDueAfter(b,d);if(next)b.nextDue=next;else b.active=false;
  save();render();toast(next?'Marked paid. Next due date advanced.':'Marked paid and closed.');
}

function previewBillScenario(){
  const id=$('billScenarioSelect').value,b=state.bills.find(x=>x.id===id);if(!b||!b.nextDue)return toast('Choose a bill with a scheduled next due date.');
  const mode=$('billScenarioMode').value;let nextDue=b.nextDue,nextAmount=b.nextAmount;
  if(mode==='double'){nextDue=nextDueAfter(b,b.nextDue);if(!nextDue)return toast('This bill has no recurring next date to defer to.');nextAmount=Number(b.amount||0)*2;}
  else{nextDue=$('billScenarioDate').value;if(!nextDue)return toast('Choose the new payment date.');nextAmount=b.nextAmount??b.amount;}
  const scenarioBills=state.bills.map(x=>x.id===id?{...x,nextDue,nextAmount}:x);
  const base=projection(365),test=projection(365,null,scenarioBills);pendingBillScenario={id,nextDue,nextAmount};
  const box=$('billScenarioResult');box.classList.remove('hidden','unsafe');
  const delta=test.low.balance-base.low.balance;box.innerHTML=`<b>Preview only · ${esc(b.name)}</b><br>Next payment: ${dateLabel(b.nextDue)} → ${dateLabel(nextDue)}<br>Next payment amount: ${money(nextAmount??b.amount)}<br><br>Original lowest projected balance: <b>${money(base.low.balance)}</b> on ${dateLabel(base.low.date)}<br>Scenario lowest projected balance: <b>${money(test.low.balance)}</b> on ${dateLabel(test.low.date)}<br>Change in lowest balance: <b class="${delta>=0?'positive':'negative'}">${delta>=0?'+':''}${money(delta)}</b><br><small>Future recurring payments return to the regular bill amount after this next occurrence. Nothing has changed in your actual schedule yet.</small>`;
  $('applyBillScenario').disabled=false;
}
function applyBillScenario(){
  if(!pendingBillScenario)return toast('Preview a bill change first.');
  state.bills=state.bills.map(b=>b.id===pendingBillScenario.id?{...b,nextDue:pendingBillScenario.nextDue,nextAmount:pendingBillScenario.nextAmount}:b);
  pendingBillScenario=null;save();$('billScenarioResult').classList.add('hidden');$('applyBillScenario').disabled=true;render();toast('Bill scenario applied to your schedule.');
}

function editPurchase(id){
  const p=state.purchases.find(x=>x.id===id);if(!p)return;
  $('purchaseId').value=p.id;$('purchaseName').value=p.name;$('purchaseCost').value=p.cost;$('purchaseCategory').value=p.category||'';$('purchaseDetails').value=p.details||'';
  $('purchaseForm').scrollIntoView({behavior:'smooth'});
}
function simulatePurchase(){
  const p=state.purchases.find(x=>x.id===$('purchaseSelect').value);if(!p)return toast('Add a wishlist item first.');
  const price=Math.max(0,Number($('purchasePrice').value)||0),buffer=Math.max(0,Number($('purchaseBuffer').value)||0);
  const pjt=projection(365);
  const startBal=forecastBalanceOn(today);
  if(startBal-price<buffer){/* Search future dates below. */}
  let found=null;
  for(let i=0;i<pjt.rows.length;i++){
    const remainingLow=Math.min(...pjt.rows.slice(i).map(r=>r.balance));
    if(remainingLow-price>=buffer){found=pjt.rows[i].date;break;}
  }
  const box=$('purchaseResult');box.classList.remove('hidden','unsafe');
  if(found){const after=pjt.rows.filter(r=>r.date>=found);const lowestAfter=Math.min(...after.map(r=>r.balance))-price;box.innerHTML=`<b>Earliest safe date: ${dateLabel(found,{month:'long',day:'numeric',year:'numeric'})}</b><br>Lowest projected balance after buying: <b>${money(lowestAfter)}</b>.<br><small>Every projected day after this date stays at or above your ${money(buffer)} buffer through the 12-month forecast.</small>`;}
  else{box.classList.add('unsafe');box.innerHTML=`No safe purchase date found in the next 12 months while keeping a ${money(buffer)} buffer. The lowest projected balance is ${money(pjt.low.balance)} on ${dateLabel(pjt.low.date)}. Try a lower price or adjust your work/bills forecast.`;}
}
function editEntry(id){
  const e=state.transactions.find(x=>x.id===id);if(!e)return;
  editingEntry=id;$('entryDialogTitle').textContent='Edit entry';$('entryDescription').value=e.description;$('entryDate').value=e.date;$('entryType').value=e.amount>=0?'income':'expense';$('entryAmount').value=Math.abs(e.amount);$('entryDialog').showModal();
}
function exportBackup(){
  const blob=new Blob([JSON.stringify({...state,backupCreated:new Date().toISOString()},null,2)],{type:'application/json'});
  const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=`cashflow-backup-${today}.json`;a.click();URL.revokeObjectURL(url);toast('Backup file created.');
}
function restoreBackup(file){
  const reader=new FileReader();reader.onload=()=>{try{const incoming=JSON.parse(reader.result);if(!incoming||!Array.isArray(incoming.transactions)||!Array.isArray(incoming.bills)||!Array.isArray(incoming.purchases))throw new Error('Not a Cashflow backup');state={...incoming,settings:{...defaultSettings(),...(incoming.settings||{})},workdays:incoming.workdays||[]};save();render();toast('Backup restored successfully.');}catch(e){toast('Could not restore that backup.');}};reader.readAsText(file);
}
function init(){
  document.querySelectorAll('[data-page]').forEach(b=>b.addEventListener('click',()=>showPage(b.dataset.page)));
  document.querySelectorAll('[data-go]').forEach(b=>b.addEventListener('click',()=>showPage(b.dataset.go)));
  $('backupTop').onclick=$('backupAction').onclick=$('exportBackup').onclick=exportBackup;
  $('timelineRange').onchange=renderTimeline;
  $('addTransaction').onclick=()=>{editingEntry=null;$('entryForm').reset();$('entryDialogTitle').textContent='Add an entry';$('entryDate').value=today;$('entryDialog').showModal();};
  $('entryForm').addEventListener('submit',e=>{e.preventDefault();const amount=Math.abs(Number($('entryAmount').value)||0)*( $('entryType').value==='income'?1:-1);const item={id:editingEntry||uid(),date:$('entryDate').value,amount,description:$('entryDescription').value.trim(),kind:$('entryType').value};if(editingEntry){state.transactions=state.transactions.map(x=>x.id===editingEntry?item:x);}else state.transactions.push(item);editingEntry=null;save();$('entryDialog').close();render();toast('Entry saved.');});
  $('workForm').addEventListener('submit',e=>{e.preventDefault();const date=$('workDate').value,hours=Number($('workHours').value)||0,rate=Number($('workRate').value)||rateForDate(date),apRate=Number($('workApRate').value)||0;const other=state.workdays.filter(w=>w.id!==editingWork&&weekStart(w.date)===weekStart(date)&&w.date<=date);const cumulative=other.reduce((s,w)=>s+workGross(w),0)+hours*rate;const prior=other.reduce((s,w)=>s+(Number(w.cashout)||0),0);const max=Math.max(0,cumulative*apRate/100-prior);const cash=$('workCashout').value===''?0:Math.max(0,Number($('workCashout').value)||0);const w={id:editingWork||uid(),date,hours,rate,apRate,cashout:cash,notes:$('workNotes').value.trim()};if(editingWork)state.workdays=state.workdays.map(x=>x.id===editingWork?w:x);else state.workdays.push(w);editingWork=null;$('workForm').reset();$('workDate').value=today;$('workRate').value=rateForDate(today);$('workApRate').value=Math.round(state.settings.anytimePayRate*100);$('workForm').querySelector('button[type=submit]').textContent='Save workday';save();render();toast(cash>max?`Workday saved. Actual cashout ${money(cash)} is above the estimated instant-pay limit ${money(max)}; recorded as entered.`:`Workday saved. Actual instant-pay cashout: ${money(cash)}`);});
  const updateApHint=()=>{const hours=Number($('workHours').value)||0,rate=Number($('workRate').value)||rateForDate($('workDate').value||today),ap=Number($('workApRate').value)||0,date=$('workDate').value||today;const other=state.workdays.filter(w=>w.id!==editingWork&&weekStart(w.date)===weekStart(date)&&w.date<=date);const gross=other.reduce((s,w)=>s+workGross(w),0)+hours*rate;const taken=other.reduce((s,w)=>s+(Number(w.cashout)||0),0);const available=Math.max(0,gross*ap/100-taken);$('apHint').textContent=`Cumulative gross through this date: ${money(gross)}. Instant-pay limit at ${ap}%: ${money(gross*ap/100)}. Cashouts already made through this date: ${money(taken)}. Estimated available now: ${money(available)}. Enter the exact amount actually withdrawn below; blank means $0, not the maximum.`;};
  ['workHours','workRate','workApRate','workDate'].forEach(id=>$(id).addEventListener('input',updateApHint));
  $('workDate').addEventListener('change',()=>{if(!editingWork)$('workRate').value=rateForDate($('workDate').value||today);updateApHint();});
  $('togglePaySettings').onclick=()=>{const f=$('paySettingsForm');f.classList.toggle('hidden');if(!f.classList.contains('hidden')){const s=state.settings;[['sRate','hourlyRate'],['sFederal','federalRate'],['sSS','socialSecurityRate'],['sMedicare','medicareRate'],['sCO','coStateRate'],['sFamli','famliRate'],['sBenefits','benefits'],['s401k','401kRate'],['sGarnishment','garnishmentRate'],['sProtected','garnishmentProtected'],['sFixed','fixedPostTax']].forEach(([id,k])=>$(id).value=Number(s[k]||0)*(['sFederal','sSS','sMedicare','sCO','sFamli','s401k','sGarnishment'].includes(id)?100:1));$('sRate').value=rateForDate(today);$('sRateEffectiveDate').value=today;$('sAP').value=Math.round(s.anytimePayRate*100);}};
  $('paySettingsForm').onsubmit=e=>{e.preventDefault();const oldRate=rateForDate($('sRateEffectiveDate').value||today);const newRate=Math.max(0,Number($('sRate').value)||0);const effectiveDate=$('sRateEffectiveDate').value||today;const map=[['sFederal','federalRate',.01],['sSS','socialSecurityRate',.01],['sMedicare','medicareRate',.01],['sCO','coStateRate',.01],['sFamli','famliRate',.01],['sBenefits','benefits',1],['s401k','401kRate',.01],['sGarnishment','garnishmentRate',.01],['sProtected','garnishmentProtected',1],['sFixed','fixedPostTax',1],['sAP','anytimePayRate',.01]];map.forEach(([id,k,m])=>state.settings[k]=(Number($(id).value)||0)*m);if(Math.abs(newRate-oldRate)>.0001){state.settings.rateHistory=(state.settings.rateHistory||[]).filter(x=>x.effectiveDate!==effectiveDate);state.settings.rateHistory.push({effectiveDate,rate:newRate});state.settings.rateHistory.sort((a,b)=>a.effectiveDate.localeCompare(b.effectiveDate));state.settings.hourlyRate=newRate;state.settings.rateEffectiveDate=effectiveDate;}save();render();toast('Pay assumptions saved. Rate history preserved by effective date.');};
  $('previewBillScenario').onclick=previewBillScenario;$('applyBillScenario').onclick=applyBillScenario;$('billScenarioMode').onchange=()=>{$('billScenarioDateWrap').classList.toggle('hidden',$('billScenarioMode').value!=='move');pendingBillScenario=null;$('applyBillScenario').disabled=true;$('billScenarioResult').classList.add('hidden');};$('billScenarioSelect').onchange=()=>{pendingBillScenario=null;$('applyBillScenario').disabled=true;$('billScenarioResult').classList.add('hidden');const b=state.bills.find(x=>x.id===$('billScenarioSelect').value);if(b&&b.nextDue)$('billScenarioDate').value=b.nextDue;};
  $('billForm').onsubmit=e=>{e.preventDefault();const id=$('billId').value;const due=$('billDue').value,frequency=$('billFrequency').value;const nextDue=due|| (frequency==='manual'?null:guessDue({frequency,dueText:'',dayOfMonth:null}));const b={id:id||uid(),name:$('billName').value.trim(),amount:Number($('billAmount').value)||0,frequency,nextDue,category:$('billCategory').value,dayOfMonth:due?parseDate(due).getDate():null,active:true};if(id)state.bills=state.bills.map(x=>x.id===id?{...x,...b}:x);else state.bills.push(b);save();resetBillForm();render();toast('Bill saved.');};
  $('cancelBillEdit').onclick=resetBillForm;$('billDue').value=today;
  $('purchaseForm').onsubmit=e=>{e.preventDefault();const id=$('purchaseId').value;const p={id:id||uid(),name:$('purchaseName').value.trim(),cost:Number($('purchaseCost').value)||0,category:$('purchaseCategory').value,details:$('purchaseDetails').value.trim(),active:true};if(id)state.purchases=state.purchases.map(x=>x.id===id?p:x);else state.purchases.push(p);$('purchaseForm').reset();$('purchaseId').value='';save();render();toast('Wishlist item saved.');};
  $('purchaseSelect').onchange=()=>{$('purchasePrice').dataset.touched='';const p=state.purchases.find(x=>x.id===$('purchaseSelect').value);if(p)$('purchasePrice').value=p.cost;};
  $('purchasePrice').oninput=()=>{$('purchasePrice').dataset.touched='1';};
  $('simulatePurchase').onclick=simulatePurchase;
  $('startingForm').onsubmit=e=>{e.preventDefault();state.settings.startingBalance=Number($('startingBalance').value)||0;state.settings.startingDate=$('startingDate').value||today;state.settings.buffer=Number($('startingBuffer').value)||0;save();render();toast('Starting point saved.');};
  $('importBackup').onchange=e=>{if(e.target.files[0])restoreBackup(e.target.files[0]);e.target.value='';};
  $('resetData').onclick=()=>{if(confirm('This permanently deletes the Cashflow data stored in this browser. Export a backup first. Continue?')){localStorage.removeItem(STORAGE);location.reload();}};
  $('timelineRange').value='90';
  if('serviceWorker' in navigator && location.protocol.startsWith('http'))navigator.serviceWorker.register('./sw.js').catch(()=>{});
  render();updateApHint();
}
loadSeed().then(init).catch(err=>{console.error(err);toast('App could not load. Check your browser storage.');});
