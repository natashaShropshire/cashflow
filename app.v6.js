const $ = (id) => document.getElementById(id);
const money = (n) => new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(Number(n)||0);
const iso = (d) => { const x=new Date(d); return new Date(x.getTime()-x.getTimezoneOffset()*60000).toISOString().slice(0,10); };
const dateLabel = (s, opts={month:'short',day:'numeric'}) => s ? new Date(s+'T12:00:00').toLocaleDateString('en-US',opts) : 'No date';
const uid = () => 'id-'+Math.random().toString(36).slice(2,10);
const today = iso(new Date());
let seed = null, state = null, editingWork = null, editingEntry = null, toastTimer, pendingBillScenario = null;
const STORAGE='cashflow-command-center-v1';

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
  const priorSettings={...(state.settings||{})};
  state.settings={...defaultSettings(),...priorSettings};
  if(priorSettings.garnishmentEnabled===undefined && Number(priorSettings.garnishmentRate)>0)state.settings.garnishmentEnabled=true;
  if(priorSettings.payrollMode===undefined)state.settings.payrollMode='detailed';
  if(priorSettings.workState===undefined)state.settings.workState='CO';
  if(priorSettings.famliRate!==undefined && state.settings.stateProgramRate===0){state.settings.stateProgramRate=Number(priorSettings.famliRate)||0;state.settings.stateProgramConfigured=true;}
  if(priorSettings.stateProgramRate!==undefined)state.settings.stateProgramConfigured=priorSettings.stateProgramConfigured??true;
  if(!Array.isArray(state.settings.rateHistory)||!state.settings.rateHistory.length){state.settings.rateHistory=[{effectiveDate:state.settings.rateEffectiveDate||state.settings.startingDate||today,rate:Number(state.settings.hourlyRate)||0}];}
  state.settings.rateHistory.sort((a,b)=>String(a.effectiveDate).localeCompare(String(b.effectiveDate)));
  state.meta ||= {};
  if((state.meta.payrollModelVersion||0)<2){
    if(state.settings.fixedPostTax===6.71)state.settings.fixedPostTax=16.71;
    if(state.settings.federalRate===0.0275)state.settings.federalRate=0;
    if(state.settings.coStateRate===0.0359)state.settings.coStateRate=0;
    if(state.settings.famliRate===0.0045)state.settings.famliRate=0.0044;
    state.meta.payrollModelVersion=2;
  }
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
function defaultSettings(){return {hourlyRate:0,rateEffectiveDate:today,rateHistory:[],anytimePayRate:.60,payrollMode:'detailed',payrollTaxYear:2026,workState:'CO',filingStatus:'single',payFrequency:'weekly',w4Step2:false,w4Step3:0,w4Step4a:0,w4Step4b:0,w4Step4c:0,quickDeductionRate:20,socialSecurityRate:.062,medicareRate:.0145,benefits:0,'401kRate':0,stateProgramRate:0,stateProgramConfigured:false,localTaxRate:0,stateTaxRate:0,stateTaxConfigured:false,ytdSSWages:0,ytdMedicareWages:0,fixedPostTax:0,garnishmentEnabled:false,garnishmentMode:'percent',garnishmentRate:0,garnishmentFixed:0,garnishmentProtected:0,startingBalance:0,startingDate:today,buffer:0};}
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
const PAYROLL_RULES_YEAR=2026;
const PAY_PERIODS={weekly:52};
const NO_WAGE_INCOME_TAX_STATES=new Set(['AK','FL','NV','NH','SD','TN','TX','WA','WY']);
const STATE_OPTIONS=[['AL','Alabama'],['AK','Alaska'],['AZ','Arizona'],['AR','Arkansas'],['CA','California'],['CO','Colorado'],['CT','Connecticut'],['DE','Delaware'],['FL','Florida'],['GA','Georgia'],['HI','Hawaii'],['ID','Idaho'],['IL','Illinois'],['IN','Indiana'],['IA','Iowa'],['KS','Kansas'],['KY','Kentucky'],['LA','Louisiana'],['ME','Maine'],['MD','Maryland'],['MA','Massachusetts'],['MI','Michigan'],['MN','Minnesota'],['MS','Mississippi'],['MO','Missouri'],['MT','Montana'],['NE','Nebraska'],['NV','Nevada'],['NH','New Hampshire'],['NJ','New Jersey'],['NM','New Mexico'],['NY','New York'],['NC','North Carolina'],['ND','North Dakota'],['OH','Ohio'],['OK','Oklahoma'],['OR','Oregon'],['PA','Pennsylvania'],['RI','Rhode Island'],['SC','South Carolina'],['SD','South Dakota'],['TN','Tennessee'],['TX','Texas'],['UT','Utah'],['VT','Vermont'],['VA','Virginia'],['WA','Washington'],['WV','West Virginia'],['WI','Wisconsin'],['WY','Wyoming'],['DC','District of Columbia']];
// IRS Publication 15-T (2026), annual percentage method, Form W-4 from 2020 or later.
const FEDERAL_2026={
  single:{standard:[[0,0,0],[7500,0,.10],[19900,1240,.12],[57900,5800,.22],[113200,17966,.24],[209275,41024,.32],[263725,58448,.35],[648100,192979.25,.37]],step2:[[0,0,0],[8050,0,.10],[14250,620,.12],[33250,2900,.22],[60900,8983,.24],[108938,20512,.32],[136163,29224,.35],[328350,96489.63,.37]],deduction:8600},
  married:{standard:[[0,0,0],[19300,0,.10],[44100,2480,.12],[120100,11600,.22],[230700,35932,.24],[422850,82048,.32],[531750,116896,.35],[788000,206583.5,.37]],step2:[[0,0,0],[16100,0,.10],[28500,1240,.12],[66500,5800,.22],[121800,17966,.24],[217875,41024,.32],[272325,58448,.35],[400450,103291.75,.37]],deduction:12900},
  hoh:{standard:[[0,0,0],[15550,0,.10],[33250,1770,.12],[83000,7740,.22],[121250,16155,.24],[217300,39207,.32],[271750,56631,.35],[656150,191171,.37]],step2:[[0,0,0],[12075,0,.10],[20925,885,.12],[45800,3870,.22],[64925,8077.5,.24],[112950,19603.5,.32],[140175,28315.5,.35],[332375,95585.5,.37]],deduction:8600}
};
function progressiveAnnualTax(income,rows){let row=rows[0];for(const r of rows){if(income>=r[0])row=r;else break;}return Math.max(0,row[1]+(Math.max(0,income-row[0])*row[2]));}
function federalWithholding(gross,s){
  const periods=PAY_PERIODS[s.payFrequency]||52, preTax=(Number(s.benefits)||0)+gross*(Number(s['401kRate'])||0);
  const taxable=Math.max(0,gross-preTax), table=FEDERAL_2026[s.filingStatus]||FEDERAL_2026.single;
  const annualized=taxable*periods+(Number(s.w4Step4a)||0);
  const adjusted=Math.max(0,annualized-(Number(s.w4Step4b)||0)-(s.w4Step2?0:table.deduction));
  const annualTax=progressiveAnnualTax(adjusted,s.w4Step2?table.step2:table.standard);
  return Math.max(0,annualTax/periods-(Number(s.w4Step3)||0)/periods+(Number(s.w4Step4c)||0));
}
function coloradoWithholding(gross,s){
  const periods=PAY_PERIODS[s.payFrequency]||52;
  const allowance=s.coAnnualAllowance===null||s.coAnnualAllowance===undefined?(s.filingStatus==='married'?11000:5500):Math.max(0,Number(s.coAnnualAllowance)||0);
  const annualTaxable=Math.max(0,gross*periods-allowance);
  return Math.max(0,annualTaxable*.044/periods+(Number(s.coExtraWithholding)||0));
}
function payrollBreakdown(gross){
  const s=state.settings,g=Math.max(0,Number(gross)||0),periods=PAY_PERIODS[s.payFrequency]||52;
  const preTax=Math.min(g,(Number(s.benefits)||0)+g*(Number(s['401kRate'])||0));
  if(s.payrollMode==='quick'){
    const estimatedTax=g*(Number(s.quickDeductionRate)||0)/100;
    const disposable=Math.max(0,g-estimatedTax-preTax);
    const garnishment=calculateGarnishment(disposable,s);
    const fixed=Math.min(Math.max(0,disposable-garnishment),Number(s.fixedPostTax)||0);
    return {gross:g,preTax,federal:0,socialSecurity:0,medicare:0,state:0,statePrograms:0,local:0,quick:estimatedTax,garnishment,fixed,net:Math.max(0,disposable-garnishment-fixed),method:'Quick Estimate'};
  }
  if(new Date().getFullYear()!==PAYROLL_RULES_YEAR)return {gross:g,net:null,incomplete:true,outdated:true,method:'Tax rules need annual update'};
  const federal=federalWithholding(g,s);
  const ficaWages=Math.max(0,g-Math.min(g,Number(s.benefits)||0));
  const ytdSS=Math.max(0,Number(s.ytdSSWages)||0),ssTaxable=Math.min(ficaWages,Math.max(0,(184500-ytdSS)));
  const socialSecurity=ssTaxable*.062;
  const ytdMed=Math.max(0,Number(s.ytdMedicareWages)||0),additionalMedicare=Math.max(0,ytdMed+ficaWages-200000)-Math.max(0,ytdMed-200000);
  const medicare=ficaWages*.0145+additionalMedicare*.009;
  let stateTax=0;
  if(s.workState==='CO')stateTax=coloradoWithholding(g-preTax,s);
  else if(NO_WAGE_INCOME_TAX_STATES.has(s.workState))stateTax=0;
  else if(s.stateTaxConfigured)stateTax=g*(Number(s.stateTaxRate)||0);
  const stateIncomplete=!(s.workState==='CO'||NO_WAGE_INCOME_TAX_STATES.has(s.workState)||s.stateTaxConfigured);
  const programRate=s.stateProgramConfigured?(Number(s.stateProgramRate)||0):(s.workState==='CO'?.0044:0);
  const statePrograms=g*programRate;
  const local=g*(Number(s.localTaxRate)||0);
  const disposable=Math.max(0,g-preTax-federal-socialSecurity-medicare-stateTax-statePrograms-local);
  const garnishment=calculateGarnishment(disposable,s);
  const fixed=Math.min(Math.max(0,disposable-garnishment),Number(s.fixedPostTax)||0);
  return {gross:g,preTax,federal,socialSecurity,medicare,state:stateTax,statePrograms,local,quick:0,garnishment,fixed,net:stateIncomplete?null:Math.max(0,disposable-garnishment-fixed),incomplete:stateIncomplete,method:'Detailed Estimate'};
}
function calculateGarnishment(disposable,s){
  if(!s.garnishmentEnabled)return 0;
  if(s.garnishmentMode==='fixed')return Math.min(disposable,Math.max(0,Number(s.garnishmentFixed)||0));
  const protectedAmount=Math.max(0,Number(s.garnishmentProtected)||0);
  return Math.max(0,Math.min(disposable*(Number(s.garnishmentRate)||0),disposable-protectedAmount));
}
function estimatedNet(gross){const b=payrollBreakdown(gross);return b.incomplete?0:b.net;}
function paydayEvents(start,end){
  const weeks=new Map();
  state.workdays.forEach(w=>{const key=weekStart(w.date);if(!weeks.has(key))weeks.set(key,[]);weeks.get(key).push(w);});
  const out=[];
  for(const [wk,days] of weeks){
    const payDate=addDays(wk,10); // Wednesday after the Sunday-Saturday workweek
    if(payDate<start||payDate>end)continue;
    const gross=days.reduce((a,w)=>a+workGross(w),0);
    const ap=days.reduce((a,w)=>a+(Number(w.cashout)||0),0);
    const breakdown=payrollBreakdown(gross);if(breakdown.incomplete)continue;const net=breakdown.net;
    out.push({date:payDate,amount:Math.max(0,net-ap),description:`Estimated paycheck deposit (${dateLabel(wk)} week)`,kind:'payday',gross,ap,net});
  }
  return out;
}
function transactionEvents(start,end){
  return state.transactions.filter(t=>t.date>=start&&t.date<=end).map(t=>({...t,amount:Number(t.amount)||0}));
}
function apCashoutEvents(start,end){
  return state.workdays.filter(w=>w.date>=start&&w.date<=end&&(Number(w.cashout)||0)>0)
    .map(w=>({id:`ap-${w.id}`,date:w.date,amount:Number(w.cashout),description:'On-demand pay cashout',kind:'ap',sourceId:w.id}));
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
  $('workHistory').innerHTML=history.length?history.map(w=>`<div class="simple-item"><div class="simple-main"><b>${dateLabel(w.date)} · ${Number(w.hours).toFixed(2)} hrs</b><small>${money(workGross(w))} gross · AP ${w.apRate}% · cashed out ${money(w.cashout||0)} ${w.notes?'· '+esc(w.notes):''}</small></div><button class="mini-button" data-work-edit="${w.id}">Edit</button></div>`).join(''):'<div class="empty-state">No workdays logged yet. Add one to start the AP and payday forecast.</div>';
  $('workHistory').querySelectorAll('[data-work-edit]').forEach(b=>b.addEventListener('click',()=>editWork(b.dataset.workEdit)));
  renderPaySettings();
  const net=estimatedNet(wk.gross),ap=wk.withdrawn,detail=payrollBreakdown(wk.gross);
  const deductions=[['Federal income tax',detail.federal],['Social Security',detail.socialSecurity],['Medicare',detail.medicare],['State income tax',detail.state],['State programs',detail.statePrograms],['Local tax',detail.local],['Quick estimate',detail.quick],['Garnishment',detail.garnishment],['Other post-tax',detail.fixed]].filter(x=>x[1]>0);
  if(detail.incomplete){$('payEstimate').innerHTML=detail.outdated?`<strong>Tax rules need an annual update.</strong> This build contains ${PAYROLL_RULES_YEAR} rules. Switch to Quick Estimate until a verified current-year update is installed.`:`<strong>State setup incomplete.</strong> Add a state withholding estimate from official guidance before this paycheck can be included in your forecast. The app is withholding the projected deposit until state withholding is configured.`;return;}
  $('payEstimate').innerHTML=`<div>Estimated weekly take-home before AP: <strong>${money(net)}</strong></div><div>AP already withdrawn: <strong>${money(ap)}</strong></div><div>Estimated Wednesday bank deposit (official payday Friday): <strong>${money(Math.max(0,net-ap))}</strong></div>${deductions.length?`<div class="deduction-breakdown"><b>Estimated deduction breakdown</b>${deductions.map(x=>`<div><span>${x[0]}</span><strong>${money(x[1])}</strong></div>`).join('')}</div>`:''}<small class="muted">${detail.method}. Taxes and garnishment are estimates, not a payroll guarantee. Annual rules need periodic verification.</small>`;
}
function renderPaySettings(){
  const s=state.settings;
  const mode=s.payrollMode==='quick'?'Quick Estimate':'Detailed Estimate';
  const stateName=STATE_OPTIONS.find(x=>x[0]===s.workState)?.[1]||s.workState;
  const pairs=[['Estimate method',mode],['Current hourly rate',money(rateForDate(today))],['Next scheduled rate change',(s.rateHistory||[]).filter(x=>x.effectiveDate>today).sort((a,b)=>a.effectiveDate.localeCompare(b.effectiveDate)).map(x=>`${money(x.rate)} on ${dateLabel(x.effectiveDate)}`).join(', ')||'None'],['Location',s.payrollMode==='quick'?'Not required':stateName],['Tax rules version',s.payrollMode==='quick'?'Not applicable':`Federal ${s.payrollTaxYear||2026} · CO state rules where selected`],['Garnishment',s.garnishmentEnabled?'Enabled':'Not included']];
  const outdated=s.payrollMode!=='quick'&&new Date().getFullYear()!==PAYROLL_RULES_YEAR;
  $('paySettingsView').innerHTML=pairs.map(([a,b])=>`<div class="setting-chip"><small>${a}</small><b>${b}</b></div>`).join('')+(outdated?`<div class="form-note full"><strong>Tax rules need an annual update.</strong> This build contains ${PAYROLL_RULES_YEAR} rules. Switch to Quick Estimate until a verified current-year update is installed.</div>`:'');
}
function syncPayrollMode(){
  const quick=$('sMode').value==='quick';$('quickTaxFields').classList.toggle('hidden',!quick);$('detailedTaxFields').classList.toggle('hidden',quick);
  const st=$('sState').value;$('stateFallbackWrap').classList.toggle('hidden',quick||st==='CO'||NO_WAGE_INCOME_TAX_STATES.has(st));$('coAllowanceWrap').classList.toggle('hidden',quick||st!=='CO');$('coExtraWrap').classList.toggle('hidden',quick||st!=='CO');
  $('garnishmentFields').classList.toggle('hidden',!$('sGarnishmentEnabled').checked);
}
function populatePayrollSettings(){
  const s=state.settings;
  $('sMode').value=s.payrollMode||'detailed';$('sRate').value=rateForDate(today);$('sRateEffectiveDate').value=today;
  const next=(s.rateHistory||[]).filter(x=>x.effectiveDate>today).sort((a,b)=>a.effectiveDate.localeCompare(b.effectiveDate))[0];$('sNextRate').value=next?.rate??'';$('sNextRateDate').value=next?.effectiveDate??'';
  $('sAP').value=Math.round(s.anytimePayRate*100);$('sQuickRate').value=Number(s.quickDeductionRate??20);
  $('sState').value=s.workState||'CO';$('sFiling').value=s.filingStatus||'single';$('sW4Step2').value=s.w4Step2?'yes':'no';
  $('sW4Step3').value=s.w4Step3||0;$('sW4Step4a').value=s.w4Step4a||0;$('sW4Step4b').value=s.w4Step4b||0;$('sW4Step4c').value=s.w4Step4c||0;
  $('sBenefits').value=s.benefits||0;$('s401k').value=(Number(s['401kRate'])||0)*100;$('sStateProgramRate').value=s.stateProgramConfigured?(Number(s.stateProgramRate)||0)*100:(s.workState==='CO'?'0.44':'');$('sLocalRate').value=(Number(s.localTaxRate)||0)*100;$('sStateRate').value=(Number(s.stateTaxRate)||0)*100;
  $('sYtdSS').value=s.ytdSSWages||0;$('sYtdMedicare').value=s.ytdMedicareWages||0;$('sCoAllowance').value=s.coAnnualAllowance??'';$('sCoExtra').value=s.coExtraWithholding||0;$('sGarnishmentEnabled').checked=!!s.garnishmentEnabled;$('sGarnishmentMode').value=s.garnishmentMode||'percent';$('sGarnishmentValue').value=s.garnishmentMode==='fixed'?(s.garnishmentFixed||0):((Number(s.garnishmentRate)||0)*100);$('sProtected').value=s.garnishmentProtected||0;$('sFixed').value=s.fixedPostTax||0;
  syncPayrollMode();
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
  $('importSummary').innerHTML=`Saved on this device: <b>Yes</b><br>Transactions: <b>${state.transactions.length}</b><br>Bills: <b>${state.bills.length}</b><br>Wishlist items: <b>${state.purchases.length}</b><br>Workdays logged: <b>${state.workdays.length}</b>`;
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
  $('sState').innerHTML=STATE_OPTIONS.map(([code,name])=>`<option value="${code}">${name}</option>`).join('');
  document.querySelectorAll('[data-page]').forEach(b=>b.addEventListener('click',()=>showPage(b.dataset.page)));
  document.querySelectorAll('[data-go]').forEach(b=>b.addEventListener('click',()=>showPage(b.dataset.go)));
  $('backupTop').onclick=$('backupAction').onclick=$('exportBackup').onclick=exportBackup;
  $('timelineRange').onchange=renderTimeline;
  $('addTransaction').onclick=()=>{editingEntry=null;$('entryForm').reset();$('entryDialogTitle').textContent='Add an entry';$('entryDate').value=today;$('entryDialog').showModal();};
  $('entryForm').addEventListener('submit',e=>{e.preventDefault();const amount=Math.abs(Number($('entryAmount').value)||0)*( $('entryType').value==='income'?1:-1);const item={id:editingEntry||uid(),date:$('entryDate').value,amount,description:$('entryDescription').value.trim(),kind:$('entryType').value};if(editingEntry){state.transactions=state.transactions.map(x=>x.id===editingEntry?item:x);}else state.transactions.push(item);editingEntry=null;save();$('entryDialog').close();render();toast('Entry saved.');});
  $('workForm').addEventListener('submit',e=>{e.preventDefault();const date=$('workDate').value,hours=Number($('workHours').value)||0,rate=Number($('workRate').value)||rateForDate(date),apRate=Number($('workApRate').value)||0;const other=state.workdays.filter(w=>w.id!==editingWork&&weekStart(w.date)===weekStart(date)&&w.date<=date);const cumulative=other.reduce((s,w)=>s+workGross(w),0)+hours*rate;const prior=other.reduce((s,w)=>s+(Number(w.cashout)||0),0);const max=Math.max(0,cumulative*apRate/100-prior);const cash=$('workCashout').value===''?0:Math.max(0,Number($('workCashout').value)||0);const w={id:editingWork||uid(),date,hours,rate,apRate,cashout:cash,notes:$('workNotes').value.trim()};if(editingWork)state.workdays=state.workdays.map(x=>x.id===editingWork?w:x);else state.workdays.push(w);editingWork=null;$('workForm').reset();$('workDate').value=today;$('workRate').value=rateForDate(today);$('workApRate').value=Math.round(state.settings.anytimePayRate*100);$('workForm').querySelector('button[type=submit]').textContent='Save workday';save();render();toast(cash>max?`Workday saved. Actual cashout ${money(cash)} is above the estimated AP limit ${money(max)}; recorded as entered.`:`Workday saved. Actual AP cashout: ${money(cash)}`);});
  const updateApHint=()=>{const hours=Number($('workHours').value)||0,rate=Number($('workRate').value)||rateForDate($('workDate').value||today),ap=Number($('workApRate').value)||0,date=$('workDate').value||today;const other=state.workdays.filter(w=>w.id!==editingWork&&weekStart(w.date)===weekStart(date)&&w.date<=date);const gross=other.reduce((s,w)=>s+workGross(w),0)+hours*rate;const taken=other.reduce((s,w)=>s+(Number(w.cashout)||0),0);const available=Math.max(0,gross*ap/100-taken);$('apHint').textContent=`Cumulative gross through this date: ${money(gross)}. AP limit at ${ap}%: ${money(gross*ap/100)}. Cashouts already made through this date: ${money(taken)}. Estimated available now: ${money(available)}. Enter the exact amount actually withdrawn below; blank means $0, not the maximum.`;};
  ['workHours','workRate','workApRate','workDate'].forEach(id=>$(id).addEventListener('input',updateApHint));
  $('workDate').addEventListener('change',()=>{if(!editingWork)$('workRate').value=rateForDate($('workDate').value||today);updateApHint();});
  $('togglePaySettings').onclick=()=>{const f=$('paySettingsForm');f.classList.toggle('hidden');if(!f.classList.contains('hidden'))populatePayrollSettings();};
  $('sMode').onchange=syncPayrollMode;$('sState').onchange=()=>{if(!state.settings.stateProgramConfigured)$('sStateProgramRate').value=$('sState').value==='CO'?'0.44':'';syncPayrollMode();};$('sGarnishmentEnabled').onchange=syncPayrollMode;
  $('paySettingsForm').onsubmit=e=>{e.preventDefault();const s=state.settings;const effectiveDate=$('sRateEffectiveDate').value||today,newRate=Math.max(0,Number($('sRate').value)||0),oldRate=rateForDate(effectiveDate);
    s.payrollMode=$('sMode').value;s.quickDeductionRate=Math.max(0,Number($('sQuickRate').value)||0);s.workState=$('sState').value;s.filingStatus=$('sFiling').value;s.payFrequency='weekly';s.w4Step2=$('sW4Step2').value==='yes';s.w4Step3=Math.max(0,Number($('sW4Step3').value)||0);s.w4Step4a=Math.max(0,Number($('sW4Step4a').value)||0);s.w4Step4b=Math.max(0,Number($('sW4Step4b').value)||0);s.w4Step4c=Math.max(0,Number($('sW4Step4c').value)||0);
    s.benefits=Math.max(0,Number($('sBenefits').value)||0);s['401kRate']=Math.max(0,Number($('s401k').value)||0)/100;s.stateProgramRate=Math.max(0,Number($('sStateProgramRate').value)||0)/100;s.stateProgramConfigured=$('sStateProgramRate').value!=='';s.localTaxRate=Math.max(0,Number($('sLocalRate').value)||0)/100;s.stateTaxRate=Math.max(0,Number($('sStateRate').value)||0)/100;s.stateTaxConfigured=$('sStateRate').value!=='';s.ytdSSWages=Math.max(0,Number($('sYtdSS').value)||0);s.ytdMedicareWages=Math.max(0,Number($('sYtdMedicare').value)||0);s.coAnnualAllowance=$('sCoAllowance').value===''?null:Math.max(0,Number($('sCoAllowance').value)||0);s.coExtraWithholding=Math.max(0,Number($('sCoExtra').value)||0);
    s.garnishmentEnabled=$('sGarnishmentEnabled').checked;s.garnishmentMode=$('sGarnishmentMode').value;const gv=Math.max(0,Number($('sGarnishmentValue').value)||0);s.garnishmentRate=s.garnishmentMode==='percent'?gv/100:0;s.garnishmentFixed=s.garnishmentMode==='fixed'?gv:0;s.garnishmentProtected=Math.max(0,Number($('sProtected').value)||0);s.fixedPostTax=Math.max(0,Number($('sFixed').value)||0);s.anytimePayRate=Math.max(0,Math.min(1,(Number($('sAP').value)||0)/100));
    if(Math.abs(newRate-oldRate)>.0001){s.rateHistory=(s.rateHistory||[]).filter(x=>x.effectiveDate!==effectiveDate);s.rateHistory.push({effectiveDate,rate:newRate});s.rateHistory.sort((a,b)=>a.effectiveDate.localeCompare(b.effectiveDate));s.hourlyRate=newRate;s.rateEffectiveDate=effectiveDate;}
    const nextRate=$('sNextRate').value,nextDate=$('sNextRateDate').value;const previousNext=(s.rateHistory||[]).filter(x=>x.effectiveDate>today).sort((a,b)=>a.effectiveDate.localeCompare(b.effectiveDate))[0];if(nextRate!==''&&nextDate){if(previousNext)s.rateHistory=s.rateHistory.filter(x=>x.effectiveDate!==previousNext.effectiveDate);s.rateHistory=s.rateHistory.filter(x=>x.effectiveDate!==nextDate);s.rateHistory.push({effectiveDate:nextDate,rate:Math.max(0,Number(nextRate)||0)});s.rateHistory.sort((a,b)=>a.effectiveDate.localeCompare(b.effectiveDate));}
    s.payrollTaxYear=PAYROLL_RULES_YEAR;save();render();$('paySettingsForm').classList.add('hidden');toast('Paycheck assumptions saved locally.');};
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
