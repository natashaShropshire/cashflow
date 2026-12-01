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
  state.transactions ||= []; state.bills ||= []; state.purchases ||= []; state.workdays ||= []; state.incomes ||= [];
  const priorSettings={...(state.settings||{})};
  state.settings={...defaultSettings(),...priorSettings};
  if(priorSettings.startingPointSet===undefined)state.settings.startingPointSet=Number(priorSettings.startingBalance||0)!==0;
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
  state.bills.forEach(b=>{if(!b.nextDue)b.nextDue=guessDue(b);if(b.priority==='adjustable')b.priority='adjustable_amount';if(!b.endMode)b.endMode='never';});
  save();
}
function defaultSettings(){return {setupWizardStep:0,setupWizardComplete:false,greenThreshold:100,warningThreshold:50,criticalThreshold:0,forecastRange:'30',tutorialSeen:false,startingPointSet:false,hourlyRate:0,rateEffectiveDate:today,rateHistory:[],anytimePayRate:.60,payrollMode:'detailed',payrollTaxYear:2026,workState:'CO',filingStatus:'single',payFrequency:'weekly',w4Step2:false,w4Step3:0,w4Step4a:0,w4Step4b:0,w4Step4c:0,quickDeductionRate:20,socialSecurityRate:.062,medicareRate:.0145,benefits:0,'401kRate':0,stateProgramRate:0,stateProgramConfigured:false,localTaxRate:0,stateTaxRate:0,stateTaxConfigured:false,ytdSSWages:0,ytdMedicareWages:0,fixedPostTax:0,garnishmentEnabled:false,garnishmentMode:'percent',garnishmentRate:0,garnishmentFixed:0,garnishmentProtected:0,startingBalance:0,startingDate:today,buffer:0};}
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
  if(b.frequency==='monthly'){const current=parseDate(from),day=Number(b.dayOfMonth)||current.getDate(),first=new Date(current.getFullYear(),current.getMonth()+1,1),lastDay=new Date(first.getFullYear(),first.getMonth()+1,0).getDate();return iso(new Date(first.getFullYear(),first.getMonth(),Math.min(day,lastDay)));}
  return null;
}
function activeIncomeEvents(start,end){
  const out=[];
  (state.incomes||[]).filter(x=>x.active!==false).forEach(item=>{if(!item.nextDate)return;let d=item.nextDate,guard=0;while(d<=end&&guard++<100){if(d>=start)out.push({id:`income-${item.id}-${d}`,date:d,amount:Math.abs(Number(item.amount)||0),description:item.name,kind:'scheduled-income',sourceId:item.id});d=nextDueAfter({frequency:item.frequency,dayOfMonth:item.dayOfMonth},d);if(!d)break;}});
  return out;
}
function activeBillsEvents(start,end,bills=state.bills){
  const out=[];
  bills.filter(b=>b.active!==false).forEach(b=>{
    if(!b.nextDue)return;
    let d=b.nextDue,guard=0,first=true,payments=Number(b.paymentsMade)||0;
    while(d<=end&&guard++<100){
      if(b.endMode==='date'&&b.endDate&&d>b.endDate)break;
      if(b.endMode==='count'&&b.endCount&&payments>=Number(b.endCount))break;
      const splits=first&&Array.isArray(b.nextSplits)?b.nextSplits:null;
      if(splits&&splits.length){
        splits.forEach((part,i)=>{if(part.date>=start&&part.date<=end&&Number(part.amount)>0)out.push({id:`${b.id}-split-${i}-${part.date}`,date:part.date,amount:-Number(part.amount),description:`${b.name} · part ${i+1}`,kind:'bill',sourceId:b.id});});
      }else{
        const amount=first&&b.nextAmount!=null?Number(b.nextAmount):Number(b.amount||0);
        if(d>=start&&amount>0)out.push({id:`${b.id}-${d}`,date:d,amount:-amount,description:b.name,kind:'bill',sourceId:b.id});
      }
      first=false;payments++;d=nextDueAfter(b,d);if(!d)break;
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
  return [...transactionEvents(start,end),...activeIncomeEvents(start,end),...apCashoutEvents(start,end),...activeBillsEvents(start,end,billsOverride||state.bills),...paydayEvents(start,end)].sort((a,b)=>a.date.localeCompare(b.date));
}
function forecastDays(range){
  if(range==='quarter'){const d=parseDate(today),q=Math.floor(d.getMonth()/3),endMonth=q*3+2;const end=new Date(d.getFullYear(),endMonth+1,0);return Math.max(1,Math.round((end-parseDate(today))/86400000)+1);}
  return Math.max(1,Math.min(730,Number(range)||30));
}
function projection(days=180,includePurchase=null,billsOverride=null){
  const start=state.settings.startingDate||today,end=addDays(today,Math.max(0,days-1));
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
  renderOverview();renderTimeline();renderWork();renderScheduledIncome();renderBills();renderPurchases();renderSettings();
}
function renderOverview(){
  const range=state.settings.forecastRange||'30';
  if($('overviewRange'))$('overviewRange').value=range;
  const days=forecastDays(range),p=projection(days),windowEnd=addDays(today,days);
  const income=p.events.filter(e=>e.amount>0).reduce((a,e)=>a+e.amount,0);
  const out=p.events.filter(e=>e.amount<0).reduce((a,e)=>a-e.amount,0);
  const current=forecastBalanceOn(today),green=Number(state.settings.greenThreshold??100),warning=Number(state.settings.warningThreshold??50),critical=Number(state.settings.criticalThreshold??0);
  $('currentBalance').textContent=money(current);$('income30').textContent=money(income);$('outflow30').textContent=money(out);
  $('incomeWindowLabel').textContent=$('outflowWindowLabel').textContent=rangeLabel(range);
  $('lowestBalance').textContent=money(p.low.balance);$('lowestDate').textContent=`${dateLabel(p.low.date)} · selected view`;
  $('projectionDays').textContent=rangeLabel(range).toUpperCase();
  const currentStatus=!state.settings.startingPointSet?'Not set up':current<=critical?'Critical':current<=warning?'Warning':current<green?'Below comfort':'Comfortable';
  $('balanceHint').textContent=!state.settings.startingPointSet?'Enter your starting balance to begin':`${currentStatus} · your personal comfort zone`;
  $('lowPoint').textContent=!state.settings.startingPointSet?'Forecast not active':p.low.balance<=critical?'Critical threshold reached':p.low.balance<=warning?'Warning threshold reached':p.low.balance<green?'Below comfort minimum':'Within your comfort zone';
  const status=$('forecastStatus');status.textContent=!state.settings.startingPointSet?'Set starting balance':p.low.balance<=critical?'Critical forecast':p.low.balance<=warning?'Needs attention':p.low.balance<green?'Below comfort':'Within comfort';status.className='status-pill '+(!state.settings.startingPointSet?'neutral':p.low.balance<=critical?'critical':p.low.balance<=warning?'warning':'good');
  renderForecastChart(p,green,warning,critical);
  const thresholdToWatch=p.low.balance<=critical?critical:warning;const firstCross=p.rows.find(r=>r.balance<=thresholdToWatch);
  
  const alert=$('forecastAlert');
  if(!state.settings.startingPointSet){alert.className='forecast-alert warning';alert.innerHTML='<b>One last setup step</b><span>Enter the amount of cash you are including in your forecast. Then the app can calculate your projected balance.</span><button class="mini-button" data-go="settings">Enter starting balance</button>';alert.classList.remove('hidden');}
  else if(p.low.balance<=warning){const daysAway=firstCross?Math.max(0,Math.round((parseDate(firstCross.date)-parseDate(today))/86400000)):0;const isCritical=p.low.balance<=critical;alert.className='forecast-alert '+(isCritical?'critical':'warning');alert.innerHTML=`<b>${isCritical?'Critical balance projected':'Balance warning'}</b><span>${firstCross?`Your balance is projected to reach ${money(firstCross.balance)} on ${dateLabel(firstCross.date)}.`:'Your projected balance falls below your warning threshold.'} Lowest point: ${money(p.low.balance)} on ${dateLabel(p.low.date)}.</span><small>${daysAway===0?'This threshold is reached today.':`About ${daysAway} day${daysAway===1?'':'s'} away.`} Review upcoming activity or test a what-if change in Expenses.</small><button class="mini-button" data-go="bills">Explore expense options</button>`;alert.classList.remove('hidden');}
  else if(p.low.balance<green){alert.className='forecast-alert warning';alert.innerHTML=`<b>Below your preferred minimum</b><span>Your forecast stays positive, but dips below your personal comfort level of ${money(green)}.</span><small>Lowest point: ${money(p.low.balance)} on ${dateLabel(p.low.date)}.</small>`;alert.classList.remove('hidden');}
  else{alert.className='forecast-alert good';alert.innerHTML=`<b>Your forecast is within your comfort zone</b><span>Balances remain above your warning threshold throughout this ${rangeLabel(range).toLowerCase()} view.</span>`;alert.classList.remove('hidden');}
  alert.querySelectorAll('[data-go]').forEach(button=>button.addEventListener('click',()=>showPage(button.dataset.go)));
  const payday=p.events.filter(e=>(e.kind==='payday'||e.kind==='scheduled-income')&&e.date>=today).sort((a,b)=>a.date.localeCompare(b.date))[0];
  $('nextPayday').textContent=payday?dateLabel(payday.date):'—';$('paydayAmount').textContent=payday?money(payday.amount)+' estimated':'Add scheduled income or log workdays';
  $('todayLabel').textContent=new Date().toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric'}).toUpperCase();
  const up=p.events.filter(e=>e.date>=today).slice(0,6);
  $('upcomingList').innerHTML=up.length?up.map(e=>`<div class="activity-item"><div class="activity-main"><b>${esc(e.description)}</b><small>${dateLabel(e.date)} · ${e.kind==='bill'?'Scheduled bill':e.kind==='payday'?'Payday':e.kind==='scheduled-income'?'Scheduled income':'Budget entry'}</small></div><span class="amount ${e.amount>=0?'positive':'negative'}">${e.amount>=0?'+':'−'}${money(Math.abs(e.amount))}</span></div>`).join(''):'<div class="empty-state">Nothing scheduled yet. Add an expense or workday to build your forecast.</div>';
}
function rangeLabel(range){return ({'7':'Next 7 days','30':'Next 30 days','90':'Next 90 days','quarter':'Current quarter','365':'Next year'})[String(range)]||`Next ${range} days`;}
function renderForecastChart(p,green,warning,critical){
  const el=$('forecastChart');if(!el)return;if(!state.settings.startingPointSet){el.innerHTML='<div class="empty-state">Your forecast will appear here after you enter your current available balance in Settings.</div>';return;}const vals=p.rows.map(r=>r.balance);if(!vals.length){el.innerHTML='<div class="empty-state">Add financial activity to see your forecast.</div>';return;}
  const min=Math.min(...vals,critical,warning,green),max=Math.max(...vals,critical,warning,green),span=Math.max(1,max-min),w=680,h=190,pad=18;
  const sampled=p.rows;
  const xy=sampled.map((r,i)=>[pad+(i/(Math.max(1,sampled.length-1)))*(w-pad*2),h-pad-((r.balance-min)/span)*(h-pad*2)]);
  const line=xy.map((pt,i)=>`${i?'L':'M'}${pt[0].toFixed(1)},${pt[1].toFixed(1)}`).join(' ');
  const y=v=>h-pad-((v-min)/span)*(h-pad*2);
  const threshold=(v,cls,label)=>v>=min&&v<=max?`<line x1="${pad}" y1="${y(v)}" x2="${w-pad}" y2="${y(v)}" class="threshold ${cls}"/><text x="${w-pad}" y="${Math.max(11,y(v)-5)}" text-anchor="end" class="chart-label">${label} ${money(v)}</text>`:'';
  const first=sampled[0].date,last=sampled[sampled.length-1].date;
  el.innerHTML=`<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Projected balance chart from ${dateLabel(first)} to ${dateLabel(last)}"><line x1="${pad}" y1="${h-pad}" x2="${w-pad}" y2="${h-pad}" class="chart-axis"/>${threshold(green,'comfort','Green')}${threshold(warning,'warn','Warning')}${threshold(critical,'danger','Critical')}<path d="${line}" class="balance-path"/><g class="chart-hitpoints">${sampled.map((r,i)=>`<circle class="chart-hit" data-index="${i}" cx="${xy[i][0]}" cy="${xy[i][1]}" r="10" tabindex="0" role="button" aria-label="${dateLabel(r.date)} projected balance ${money(r.balance)}"/>`).join('')}</g><circle cx="${xy[xy.length-1][0]}" cy="${xy[xy.length-1][1]}" r="4" class="chart-dot"/><g id="chartTooltip" class="chart-tooltip hidden"></g><text x="${pad}" y="${h-2}" class="chart-label">${dateLabel(first)}</text><text x="${w-pad}" y="${h-2}" text-anchor="end" class="chart-label">${dateLabel(last)}</text></svg>`;
  const svg=el.querySelector('svg'),tooltip=el.querySelector('#chartTooltip');
  const showPoint=(idx)=>{const r=sampled[idx],x=xy[idx][0],yPos=xy[idx][1];tooltip.innerHTML=`<rect x="${Math.min(w-176,Math.max(pad,x-82))}" y="${Math.max(4,yPos-43)}" width="168" height="36" rx="7" class="chart-tooltip-bg"/><text x="${Math.min(w-176,Math.max(pad,x-82))+8}" y="${Math.max(4,yPos-43)+14}" class="chart-tooltip-text">${dateLabel(r.date)}</text><text x="${Math.min(w-176,Math.max(pad,x-82))+8}" y="${Math.max(4,yPos-43)+28}" class="chart-tooltip-text">${money(r.balance)}</text>`;tooltip.classList.remove('hidden');};
  el.querySelectorAll('.chart-hit').forEach(hit=>{const show=()=>showPoint(Number(hit.dataset.index));hit.addEventListener('click',show);hit.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();show();}});});
  svg.addEventListener('click',e=>{const rect=svg.getBoundingClientRect(),x=(e.clientX-rect.left)/Math.max(1,rect.width)*w;let nearest=0,best=Infinity;xy.forEach((pt,i)=>{const dist=Math.abs(pt[0]-x);if(dist<best){best=dist;nearest=i;}});showPoint(nearest);});
}

function renderTimeline(){
  const range=$('timelineRange').value||'90',days=forecastDays(range),p=projection(days),items=[];
  $('timelineSummary').innerHTML=`<span class="summary-chip">End balance: <b>${money(p.ending)}</b></span><span class="summary-chip">Lowest: <b>${money(p.low.balance)}</b> on ${dateLabel(p.low.date)}</span>`;
  p.rows.forEach(row=>row.events.forEach(e=>items.push({...e,running:row.balance})));
  $('timelineList').innerHTML=items.length?items.map(e=>`<div class="timeline-item"><div class="timeline-date">${dateLabel(e.date)}</div><div class="timeline-main"><b>${esc(e.description)}</b><small>${e.kind==='bill'?'Recurring expense':e.kind==='payday'?'Estimated direct deposit':e.kind==='scheduled-income'?'Recurring income':e.kind==='income'?'Income':'Budget entry'}</small></div><div style="text-align:right"><div class="amount ${e.amount>=0?'positive':'negative'}">${e.amount>=0?'+':'−'}${money(Math.abs(e.amount))}</div><div class="timeline-running">${money(e.running)}</div></div>${e.kind!=='bill'&&e.kind!=='payday'?`<button class="mini-button" data-edit-entry="${e.id}">Edit</button>`:''}</div>`).join(''):'<div class="empty-state">No entries in this range.</div>';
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
function renderScheduledIncome(){
  const list=$('scheduledIncomeList');if(!list)return;const items=(state.incomes||[]).filter(x=>x.active!==false);
  list.innerHTML=items.length?items.map(x=>`<div class="simple-item"><div class="simple-main"><b>${esc(x.name)} · ${money(x.amount)}</b><small>${freqLabel(x.frequency)} · next ${dateLabel(x.nextDate)}</small></div><button class="mini-button" data-income-edit="${x.id}">Edit</button><button class="mini-button" data-income-remove="${x.id}">Remove</button></div>`).join(''):'<div class="empty-state">No recurring income sources added yet.</div>';
  list.querySelectorAll('[data-income-edit]').forEach(b=>b.onclick=()=>{const x=state.incomes.find(i=>i.id===b.dataset.incomeEdit);if(!x)return;$('scheduledIncomeId').value=x.id;$('scheduledIncomeName').value=x.name;$('scheduledIncomeAmount').value=x.amount;$('scheduledIncomeFrequency').value=x.frequency;$('scheduledIncomeDate').value=x.nextDate;$('saveScheduledIncome').textContent='Update scheduled income';$('cancelScheduledIncome').classList.remove('hidden');$('scheduledIncomeForm').scrollIntoView({behavior:'smooth'});});
  list.querySelectorAll('[data-income-remove]').forEach(b=>b.onclick=()=>{if(confirm('Remove this recurring income from your forecast?')){state.incomes=state.incomes.filter(i=>i.id!==b.dataset.incomeRemove);save();render();toast('Scheduled income removed.');}});
}
function renderBills(){
  const active=state.bills.filter(b=>b.active!==false);
  const selected=$('billScenarioSelect')?.value;
  if($('billScenarioSelect'))$('billScenarioSelect').innerHTML=active.map(b=>`<option value="${b.id}">${esc(b.name)} · ${b.amountUnknown?'Amount not set':money(b.amount)}</option>`).join('')||'<option value="">No active expenses</option>';
  if(selected&&$('billScenarioSelect')&&active.some(b=>b.id===selected))$('billScenarioSelect').value=selected;
  $('billStats').innerHTML=`<span class="summary-chip">${active.length} active expenses</span><span class="summary-chip">${money(active.reduce((a,b)=>a+Number(b.amount||0),0))} scheduled per occurrence</span>`;
  $('billList').innerHTML=active.length?active.sort((a,b)=>(a.nextDue||'').localeCompare(b.nextDue||'')).map(b=>`<div class="bill-item"><div class="bill-main"><b>${esc(b.name)}</b><div class="bill-meta">${b.amountUnknown?'Amount not set':money(b.amount)} · ${freqLabel(b.frequency)} · next ${dateLabel(b.nextDue)} · ${({essential:'Essential',adjustable_amount:'Adjustable amount',adjustable_date:'Adjustable date',optional:'Optional'}[b.priority||'essential'])}</div></div><div class="bill-actions"><button class="mini-button" data-bill-edit="${b.id}">Edit</button><button class="mini-button" data-bill-paid="${b.id}">Paid</button></div></div>`).join(''):'<div class="empty-state">No active expenses yet.</div>';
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
  $('greenThreshold').value=state.settings.greenThreshold??100;$('warningThreshold').value=state.settings.warningThreshold??50;$('criticalThreshold').value=state.settings.criticalThreshold??0;$('defaultForecastRange').value=state.settings.forecastRange||'30';
  $('importSummary').innerHTML=`Saved on this device: <b>Yes</b><br>Transactions: <b>${state.transactions.length}</b><br>Expenses: <b>${state.bills.length}</b><br>Wishlist items: <b>${state.purchases.length}</b><br>Workdays logged: <b>${state.workdays.length}</b><br>Scheduled income sources: <b>${(state.incomes||[]).length}</b>`;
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
  $('billId').value=b.id;$('billName').value=b.name;$('billAmount').value=b.amount??'';$('billAmountUnknown').checked=!!b.amountUnknown;$('billAmount').disabled=!!b.amountUnknown;$('billEndMode').value=b.endMode||'never';$('billEndDate').value=b.endDate||'';$('billEndCount').value=b.endCount||'';$('billEndDateWrap').classList.toggle('hidden',($('billEndMode').value||'never')!=='date');$('billEndCountWrap').classList.toggle('hidden',($('billEndMode').value||'never')!=='count');$('billFrequency').value=b.frequency;$('billDue').value=b.nextDue;if($('billPriority'))$('billPriority').value=b.priority||'essential';$('billFormTitle').textContent='Edit expense';$('cancelBillEdit').classList.remove('hidden');$('billForm').scrollIntoView({behavior:'smooth'});
}
function resetBillForm(){ $('billForm').reset();$('billAmount').disabled=false;$('billId').value='';$('billFormTitle').textContent='Add an expense';$('cancelBillEdit').classList.add('hidden');$('billDue').value=today;$('billEndMode').value='never';$('billEndDateWrap').classList.add('hidden');$('billEndCountWrap').classList.add('hidden');}
function markBillPaid(id){
  const b=state.bills.find(x=>x.id===id);if(!b)return;
  const d=b.nextDue||today;
  if(Array.isArray(b.nextSplits)&&b.nextSplits.length){b.nextSplits.forEach((part,i)=>state.transactions.push({id:uid(),date:part.date,amount:-Number(part.amount),description:`${b.name} · part ${i+1} (paid)`,kind:'expense'}));}
  else state.transactions.push({id:uid(),date:d,amount:-Number(b.nextAmount??b.amount),description:`${b.name} (paid)`,kind:'expense'});
  delete b.nextAmount;delete b.nextSplits;b.paymentsMade=(Number(b.paymentsMade)||0)+1;const next=nextDueAfter(b,d);if(next&&!(b.endMode==='date'&&b.endDate&&next>b.endDate)&&!(b.endMode==='count'&&b.endCount&&b.paymentsMade>=Number(b.endCount)))b.nextDue=next;else b.active=false;
  save();render();toast(next?'Marked paid. Next due date advanced.':'Marked paid and closed.');
}

function previewBillScenario(){
  const id=$('billScenarioSelect').value,b=state.bills.find(x=>x.id===id);if(!b||!b.nextDue)return toast('Choose an expense with a scheduled next due date.');
  if(b.amountUnknown||!(Number(b.amount)>0))return toast('Enter an estimated amount for this expense before testing a payment scenario.');
  const mode=$('billScenarioMode').value;let nextDue=b.nextDue,nextAmount=b.nextAmount??b.amount,nextSplits=null;
  if(mode==='double'){nextDue=nextDueAfter(b,b.nextDue);if(!nextDue)return toast('This expense has no recurring next date to defer to.');nextAmount=Number(b.amount||0)*2;}
  else if(mode==='split'){
    const firstAmount=Number($('billSplitAmount').value),firstDate=$('billSplitDate').value,secondDate=$('billSplitRemainderDate').value;
    const total=Number(b.nextAmount??b.amount),remaining=Math.round((total-firstAmount)*100)/100;
    if(!(firstAmount>0)||firstAmount>=total||!firstDate||!secondDate||remaining<=0)return toast('Enter a first payment greater than zero but less than the full amount, plus both payment dates.');
    if(secondDate<firstDate)return toast('The remaining payment date must be on or after the first payment date.');
    nextSplits=[{amount:firstAmount,date:firstDate},{amount:remaining,date:secondDate}];nextDue=firstDate;nextAmount=0;
  }else{nextDue=$('billScenarioDate').value;if(!nextDue)return toast('Choose the new payment date.');}
  const scenarioBills=state.bills.map(x=>x.id===id?{...x,nextDue,nextAmount,nextSplits}:x);
  const base=projection(365),test=projection(365,null,scenarioBills);pendingBillScenario={id,nextDue,nextAmount,nextSplits};
  const box=$('billScenarioResult');box.classList.remove('hidden','unsafe');
  const delta=test.low.balance-base.low.balance;
  const splitText=nextSplits?`<br>Payment 1: ${money(nextSplits[0].amount)} on ${dateLabel(nextSplits[0].date)}<br>Payment 2: ${money(nextSplits[1].amount)} on ${dateLabel(nextSplits[1].date)}`:`<br>Next payment: ${dateLabel(b.nextDue)} → ${dateLabel(nextDue)}<br>Next payment amount: ${money(nextAmount??b.amount)}`;
  box.innerHTML=`<b>Preview only · ${esc(b.name)}</b>${splitText}<br><br>Original lowest projected balance: <b>${money(base.low.balance)}</b> on ${dateLabel(base.low.date)}<br>Scenario lowest projected balance: <b>${money(test.low.balance)}</b> on ${dateLabel(test.low.date)}<br>Change in lowest balance: <b class="${delta>=0?'positive':'negative'}">${delta>=0?'+':''}${money(delta)}</b><br><small>Only the next occurrence changes. Future recurring payments return to the regular schedule. Nothing changes until you apply it.</small>`;
  $('applyBillScenario').disabled=false;
}
function applyBillScenario(){
  if(!pendingBillScenario)return toast('Preview an expense change first.');
  state.bills=state.bills.map(b=>b.id===pendingBillScenario.id?{...b,nextDue:pendingBillScenario.nextDue,nextAmount:pendingBillScenario.nextAmount,nextSplits:pendingBillScenario.nextSplits||null}:b);
  pendingBillScenario=null;save();$('billScenarioResult').classList.add('hidden');$('applyBillScenario').disabled=true;render();toast('Expense scenario applied to your schedule.');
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
  const reader=new FileReader();reader.onload=()=>{try{const incoming=JSON.parse(reader.result);if(!incoming||!Array.isArray(incoming.transactions)||!Array.isArray(incoming.bills)||!Array.isArray(incoming.purchases))throw new Error('Not a Cashflow backup');state={...incoming,settings:{...defaultSettings(),...(incoming.settings||{})},workdays:incoming.workdays||[],incomes:incoming.incomes||[]};save();render();toast('Backup restored successfully.');}catch(e){toast('Could not restore that backup.');}};reader.readAsText(file);
}
function openWelcome(){
  $('demoBars').dataset.changed='0';$('demoLowestLabel').textContent='Lowest before change';$('demoLowest').textContent='-$160';$('demoLowest').className='demo-negative';$('demoExplanation').textContent='The forecast spots a shortfall before it happens. Alex can explore moving a bill, adjusting spending, or another realistic option.';$('demoTryChange').textContent='Try moving a bill in this example';
  if(!$('welcomeDialog').open)$('welcomeDialog').showModal();
}
function finishWelcome(destination){state.settings.tutorialSeen=true;save();$('welcomeDialog').close();if(destination==='wizard')openSetupWizard();else if(destination)showPage(destination);else{render();showPage('overview');toast('You can add income and expenses whenever you are ready.');}}
function toggleDemoChange(){const changed=$('demoBars').dataset.changed!=='1';$('demoBars').dataset.changed=changed?'1':'0';$('demoLowestLabel').textContent=changed?'Lowest after change':'Lowest before change';$('demoLowest').textContent=changed?'$180':'-$160';$('demoLowest').className=changed?'demo-positive':'demo-negative';$('demoBars').innerHTML=changed?'<div style="height:88%"><span>$1,200</span><i></i><small>Today</small></div><div style="height:62%"><span>$800</span><i></i><small>5th</small></div><div style="height:37%"><span>$450</span><i></i><small>10th</small></div><div style="height:19%"><span>$190</span><i></i><small>15th</small></div><div style="height:18%"><span>$180</span><i></i><small>20th</small></div><div style="height:94%"><span>$1,600</span><i></i><small>Payday</small></div>':'<div style="height:88%"><span>$1,200</span><i></i><small>Today</small></div><div style="height:62%"><span>$800</span><i></i><small>5th</small></div><div style="height:37%"><span>$450</span><i></i><small>10th</small></div><div style="height:19%"><span>$190</span><i></i><small>15th</small></div><div class="negative-bar" style="height:8%"><span>-$160</span><i></i><small>20th</small></div><div style="height:91%"><span>$1,260</span><i></i><small>Payday</small></div>';$('demoExplanation').textContent=changed?'Moving a $340 bill from before payday to after payday keeps Alex above zero in this simplified example. The forecast recalculates immediately so the impact is visible before Alex changes anything in real life.':'The forecast spots a shortfall before it happens. Alex can explore moving a bill, adjusting spending, or another realistic option.';$('demoTryChange').textContent=changed?'Reset the example':'Try moving a bill in this example';}
const WIZARD_STEPS=[
  {title:'Understand your accounts',time:'About 5 minutes',eyebrow:'STEP 1 · ACCOUNTS',body:()=>`
    <p class="wizard-lead">Your money can live in more than one place. What matters is knowing which money is available to cover the expenses in your forecast.</p>
    <div class="wizard-note"><b>For this version</b><p>The forecast uses one combined starting balance. Add together the checking and savings money you genuinely consider available for upcoming expenses. Separate account balances are a future feature.</p></div>
    <label class="field"><span>What do you mainly use to manage everyday money?</span><select id="wizAccountStyle"><option value="one">One primary checking account</option><option value="multiple">Multiple checking accounts</option><option value="checking-savings">Checking plus savings</option><option value="several">Several accounts / not sure yet</option></select></label>
    <label class="check-line"><input type="checkbox" id="wizIncludeSavings" checked> Include accessible savings in my combined forecast balance</label>
    <p class="wizard-hint">You can change this approach later. Transfers between your own accounts should not be counted as income or spending.</p>
    `},
  {title:'Add your income',time:'About 5–10 minutes',eyebrow:'STEP 2 · INCOME',body:()=>{
    const existing=(state.incomes||[]).filter(x=>x.active!==false);
    return `<p class="wizard-lead">Tell Cashflow when money normally comes in. Regular income gives the forecast a much clearer picture of what you'll have available.</p>
      ${existing.length?`<div class="wizard-note"><b>We found ${existing.length} scheduled income source${existing.length===1?'':'s'} already saved.</b><p>${existing.map(x=>`${esc(x.name)} · ${money(x.amount)} · ${freqLabel(x.frequency)}`).join('<br>')}</p></div>`:''}
      <div class="wizard-subheading">Add a recurring income source</div>
      <form id="wizIncomeForm" class="form-grid wizard-form">
        <label class="field full"><span>Income name</span><input id="wizIncomeName" placeholder="Paycheck, benefits, side work…"></label>
        <label class="field"><span>Expected amount after deductions ($)</span><input id="wizIncomeAmount" type="number" min="0" step=".01" placeholder="0.00"></label>
        <label class="field"><span>How often?</span><select id="wizIncomeFrequency"><option value="weekly">Weekly</option><option value="biweekly">Every 2 weeks</option><option value="monthly">Monthly</option><option value="every30">Every 30 days</option></select></label>
        <label class="field full"><span>Next expected deposit date</span><input id="wizIncomeDate" type="date" value="${today}"></label>
        <button class="secondary-button full" type="button" id="wizAddIncome">＋ Add income source</button>
      </form><div id="wizIncomeList" class="wizard-added-list">${existing.map(x=>`<div><span><b>${esc(x.name)}</b><small>${money(x.amount)} · ${freqLabel(x.frequency)} · next ${dateLabel(x.nextDate)}</small></span><button type="button" class="mini-button" data-wiz-remove-income="${x.id}">Remove</button></div>`).join('')||'<p class="wizard-hint">No recurring income added yet. You can continue and add it later.</p>'}</div>
      <div class="wizard-note"><b>Variable pay?</b><p>If your hours change week to week, you can also use Work & Pay to log actual workdays. Avoid entering the same paycheck here and through workday forecasting.</p></div>`;
  }},
  {title:'Review recurring expenses',time:'About 10–15 minutes',eyebrow:'STEP 3 · RECURRING EXPENSES',body:()=>{
    const bills=state.bills.filter(b=>b.active!==false);
    return `<p class="wizard-lead">Recurring expenses are the commitments that repeatedly reduce your available cash. Review anything already entered, then add what is missing.</p>
      ${bills.length?`<div class="wizard-existing"><b>Already in your app · ${bills.length} expenses</b>${bills.map(b=>`<div class="wizard-existing-row"><span><b>${esc(b.name)}</b><small>${b.amountUnknown?'Amount not set':money(b.amount)} · ${freqLabel(b.frequency)} · ${dateLabel(b.nextDue)}</small></span><label class="field compact"><span class="sr-only">Priority</span><select data-wiz-priority="${b.id}"><option value="essential" ${(b.priority||'essential')==='essential'?'selected':''}>Essential</option><option value="adjustable_amount" ${b.priority==='adjustable_amount'?'selected':''}>Adjustable amount</option><option value="adjustable_date" ${b.priority==='adjustable_date'?'selected':''}>Adjustable date</option><option value="optional" ${b.priority==='optional'?'selected':''}>Optional</option></select></label></div>`).join('')}</div>`:'<div class="wizard-note"><b>No recurring expenses found yet.</b><p>Add your regular commitments below. You can also add them later in Expenses.</p></div>'}
      <div class="wizard-subheading">Add a missing expense</div>
      <form id="wizBillForm" class="form-grid wizard-form">
        <label class="field full"><span>Expense name</span><input id="wizBillName" list="expenseSuggestions" placeholder="Rent, phone, insurance…"></label>
        <label class="field"><span>Amount ($)</span><input id="wizBillAmount" type="number" min="0" step=".01" placeholder="Leave blank if unknown"></label>
        <label class="check-line full"><input type="checkbox" id="wizBillAmountUnknown"> I don't know the amount yet</label>
        <label class="field"><span>Frequency</span><select id="wizBillFrequency"><option value="monthly">Monthly</option><option value="weekly">Weekly</option><option value="biweekly">Every 2 weeks</option><option value="every30">Every 30 days</option></select></label>
        <label class="field"><span>Next due date</span><input id="wizBillDate" type="date" value="${today}"></label>
        <label class="field"><span>Priority</span><select id="wizBillPriority"><option value="essential">Essential</option><option value="adjustable_amount">Adjustable amount</option><option value="adjustable_date">Adjustable date</option><option value="optional">Optional</option></select></label>
        <button class="secondary-button full" type="button" id="wizAddBill">＋ Add expense</button>
      </form><p class="wizard-hint">Essential = important obligations or basic needs. Adjustable = worth reviewing or potentially reducing. Optional = discretionary. These are labels for planning, not judgments.</p>
      <div id="wizBillAdded" class="wizard-added-list"></div>`;
  }},
  {title:'Account for everyday spending',time:'About 5–10 minutes',eyebrow:'STEP 4 · FLEXIBLE SPENDING',body:()=>`
    <p class="wizard-lead">Recurring expenses aren't the whole picture. Groceries, fuel, household supplies, and other day-to-day spending also affect how long your money lasts.</p>
    <div class="wizard-note"><b>Start with a realistic estimate.</b><p>You can refine it later using actual spending. If you don't know the amount yet, it's okay to leave this blank and continue.</p></div>
    <form id="wizSpendingForm" class="form-grid wizard-form">
      <label class="field"><span>Typical weekly everyday spending ($)</span><input id="wizWeeklySpend" type="number" min="0" step=".01" value="${state.settings.weeklySpendingEstimate||''}" placeholder="e.g. 150"></label>
      <label class="field"><span>What does it mainly cover?</span><select id="wizSpendCategory"><option>Groceries & fuel</option><option>Food & household</option><option>Transportation</option><option>General everyday spending</option></select></label>
    </form>
    <p class="wizard-hint">This estimate will be added as a weekly recurring forecast expense. You can edit or remove it later in Expenses. Avoid including amounts that are already counted in another expense.</p>
    <label class="check-line"><input type="checkbox" id="wizSkipSpending" ${state.settings.weeklySpendingSkipped?'checked':''}> I want to skip this for now</label>
    `},
  {title:'Set your starting balance',time:'About 2 minutes',eyebrow:'STEP 5 · LAUNCH YOUR FORECAST',body:()=>`
    <p class="wizard-lead">This is the final piece. Enter the money you want included in your forecast as of today. From here, Cashflow will project what happens as income arrives and expenses are paid.</p>
    <label class="field"><span>Combined available balance today ($)</span><input id="wizStartingBalance" type="number" step=".01" value="${Number(state.settings.startingBalance??0)}" placeholder="0.00"></label>
    <label class="field"><span>Minimum balance you'd like to keep ($)</span><input id="wizBuffer" type="number" step=".01" value="${Number(state.settings.greenThreshold??100)}"></label>
    <div class="wizard-note"><b>What happens next?</b><p>We'll calculate your projected daily balance, find the lowest point in your chosen forecast window, and flag dates that cross your personal comfort thresholds. You can adjust the green, warning, and critical levels in Settings.</p></div>
    <div class="wizard-summary" id="wizardSummary"></div>
    `}
];
let wizardStep=0;
function openSetupWizard(){wizardStep=Math.max(0,Math.min(WIZARD_STEPS.length-1,Number(state.settings.setupWizardStep)||0));renderWizardStep();if(!$('setupWizard').open)$('setupWizard').showModal();}
function closeSetupWizard(saveProgress=true){if(saveProgress){captureWizardDraft();state.settings.setupWizardStep=wizardStep;save();}$('setupWizard').close();toast('Your setup progress is saved on this device. You can continue from Settings.');}
function captureWizardDraft(){const draft={...(state.settings.wizardDraft||{})};$('wizardContent').querySelectorAll('input[id^="wiz"],select[id^="wiz"],textarea[id^="wiz"]').forEach(el=>{draft[el.id]=el.type==='checkbox'?el.checked:el.value;});state.settings.wizardDraft=draft;save();}
function restoreWizardDraft(){const draft=state.settings.wizardDraft||{};Object.entries(draft).forEach(([id,value])=>{const el=$(id);if(!el)return;if(el.type==='checkbox')el.checked=!!value;else if(value!==undefined)el.value=value;});}
function renderWizardStep(){
  const step=WIZARD_STEPS[wizardStep];$('wizardTitle').textContent=step.title;$('wizardStepLabel').textContent=`Step ${wizardStep+1} of ${WIZARD_STEPS.length}`;$('wizardStepTime').textContent=step.time;$('wizardProgressBar').style.width=`${(wizardStep+1)/WIZARD_STEPS.length*100}%`;$('wizardContent').innerHTML=`<p class="eyebrow wizard-eyebrow">${step.eyebrow}</p>${step.body()}`;restoreWizardDraft();$('wizardBack').disabled=wizardStep===0;$('wizardBack').style.visibility=wizardStep===0?'hidden':'visible';$('wizardNext').textContent=wizardStep===WIZARD_STEPS.length-1?'Generate my forecast ✓':'Continue →';
  if(wizardStep===1){$('wizIncomeDate').value=today;$('wizAddIncome').onclick=()=>{captureWizardDraft();const name=$('wizIncomeName').value.trim(),amount=Number($('wizIncomeAmount').value),frequency=$('wizIncomeFrequency').value,nextDate=$('wizIncomeDate').value;if(!name||!(amount>0)||!nextDate){toast('Enter an income name, amount, and next deposit date.');return;}state.incomes.push({id:uid(),name,amount,frequency,nextDate,dayOfMonth:parseDate(nextDate).getDate(),active:true});state.settings.wizardDraft={...(state.settings.wizardDraft||{}),wizIncomeName:'',wizIncomeAmount:''};save();renderWizardStep();};$('wizIncomeList').onclick=e=>{const b=e.target.closest('[data-wiz-remove-income]');if(!b)return;state.incomes=state.incomes.filter(x=>x.id!==b.dataset.wizRemoveIncome);save();renderWizardStep();};}
  if(wizardStep===2){$('wizAddBill').onclick=()=>{captureWizardDraft();const name=$('wizBillName').value.trim(),unknown=$('wizBillAmountUnknown').checked,amount=unknown?0:Number($('wizBillAmount').value),frequency=$('wizBillFrequency').value,nextDue=$('wizBillDate').value,priority=$('wizBillPriority').value;if(!name||(!unknown&&!(amount>0))||!nextDue){toast('Enter an expense name, an amount or mark it unknown, and a due date.');return;}state.bills.push({id:uid(),name,amount,amountUnknown:unknown,frequency,nextDue,dayOfMonth:parseDate(nextDue).getDate(),priority,active:true,endMode:'never'});state.settings.wizardDraft={...(state.settings.wizardDraft||{}),wizBillName:'',wizBillAmount:''};save();render();renderWizardStep();};$('wizardContent').querySelectorAll('[data-wiz-priority]').forEach(sel=>sel.onchange=()=>{const b=state.bills.find(x=>x.id===sel.dataset.wizPriority);if(b){b.priority=sel.value;save();renderBills();}});}
  if(wizardStep===4){const totalBills=state.bills.filter(b=>b.active!==false).length,totalIncome=(state.incomes||[]).filter(x=>x.active!==false).length;$('wizardSummary').innerHTML=`<div><b>${totalIncome}</b><small>Scheduled income sources</small></div><div><b>${totalBills}</b><small>Recurring expenses</small></div>`;}
}
function saveWizardStep(){
  if(wizardStep===0){state.settings.accountStyle=$('wizAccountStyle').value;state.settings.includeAccessibleSavings=$('wizIncludeSavings').checked;}
  if(wizardStep===3){const skip=$('wizSkipSpending').checked,amount=Math.max(0,Number($('wizWeeklySpend').value)||0);state.settings.weeklySpendingSkipped=skip;const old=state.bills.find(b=>b.id==='wizard-weekly-spending');if(old)state.bills=state.bills.filter(b=>b.id!=='wizard-weekly-spending');if(!skip&&amount>0){state.settings.weeklySpendingEstimate=amount;state.bills.push({id:'wizard-weekly-spending',name:$('wizSpendCategory').value,amount,frequency:'weekly',nextDue:today,dayOfMonth:null,category:'Groceries',priority:'adjustable',active:true,generatedByWizard:true});}else if(skip)state.settings.weeklySpendingEstimate=0;}
  if(wizardStep===4){const val=Number($('wizStartingBalance').value);if(!Number.isFinite(val)||$('wizStartingBalance').value===''){toast('Enter your combined available balance to generate the forecast.');return false;}state.settings.startingBalance=val;state.settings.startingDate=today;state.settings.buffer=Math.max(0,Number($('wizBuffer').value)||0);state.settings.greenThreshold=Number($('wizBuffer').value)||0;state.settings.startingPointSet=true;state.settings.setupWizardComplete=true;state.settings.setupWizardStep=0;save();render();$('setupWizard').close();showPage('overview');toast('Your forecast is ready. Let’s see what the next few weeks look like.');return false;}
  state.settings.setupWizardStep=wizardStep+1;save();return true;
}
function wizardMove(direction){captureWizardDraft();if(direction>0){if(!saveWizardStep())return;if(wizardStep<WIZARD_STEPS.length-1)wizardStep++;}else if(wizardStep>0){wizardStep--;}renderWizardStep();}
function init(){
  $('sState').innerHTML=STATE_OPTIONS.map(([code,name])=>`<option value="${code}">${name}</option>`).join('');
  document.querySelectorAll('[data-page]').forEach(b=>b.addEventListener('click',()=>showPage(b.dataset.page)));
  document.querySelectorAll('[data-go]').forEach(b=>b.addEventListener('click',()=>showPage(b.dataset.go)));
  $('overviewRange').onchange=()=>{state.settings.forecastRange=$('overviewRange').value;$('timelineRange').value=state.settings.forecastRange;save();renderOverview();};
  $('replayTutorial').onclick=$('replayTutorialSettings').onclick=openWelcome;$('continueSetupWizard').onclick=openSetupWizard;$('welcomeDialog').addEventListener('cancel',e=>{e.preventDefault();finishWelcome(null);});$('closeWelcome').onclick=()=>finishWelcome(null);$('skipWelcome').onclick=()=>finishWelcome(null);$('startGuidedSetup').onclick=()=>finishWelcome('wizard');$('demoTryChange').onclick=toggleDemoChange;
  $('comfortForm').onsubmit=e=>{e.preventDefault();const g=Number($('greenThreshold').value),w=Number($('warningThreshold').value),c=Number($('criticalThreshold').value);if(!(g>w&&w>c)){toast('Set thresholds in descending order: green, warning, critical.');return;}state.settings.greenThreshold=g;state.settings.warningThreshold=w;state.settings.criticalThreshold=c;save();render();toast('Your balance comfort zone was saved.');};
  $('forecastSettingsForm').onsubmit=e=>{e.preventDefault();state.settings.forecastRange=$('defaultForecastRange').value;save();$('overviewRange').value=state.settings.forecastRange;$('timelineRange').value=state.settings.forecastRange;render();toast('Forecast preference saved.');};
  $('backupTop').onclick=$('backupAction').onclick=$('exportBackup').onclick=exportBackup;
  $('timelineRange').onchange=renderTimeline;
  $('addTransaction').onclick=()=>{editingEntry=null;$('entryForm').reset();$('entryDialogTitle').textContent='Add an entry';$('entryDate').value=today;$('entryDialog').showModal();};
  $('entryForm').addEventListener('submit',e=>{e.preventDefault();const amount=Math.abs(Number($('entryAmount').value)||0)*( $('entryType').value==='income'?1:-1);const item={id:editingEntry||uid(),date:$('entryDate').value,amount,description:$('entryDescription').value.trim(),kind:$('entryType').value};if(editingEntry){state.transactions=state.transactions.map(x=>x.id===editingEntry?item:x);}else state.transactions.push(item);editingEntry=null;save();$('entryDialog').close();render();toast('Entry saved.');});
  $('scheduledIncomeDate').value=today;
  $('scheduledIncomeForm').onsubmit=e=>{e.preventDefault();const id=$('scheduledIncomeId').value,item={id:id||uid(),name:$('scheduledIncomeName').value.trim(),amount:Math.max(0,Number($('scheduledIncomeAmount').value)||0),frequency:$('scheduledIncomeFrequency').value,nextDate:$('scheduledIncomeDate').value,dayOfMonth:parseDate($('scheduledIncomeDate').value).getDate(),active:true};if(id)state.incomes=state.incomes.map(x=>x.id===id?item:x);else state.incomes.push(item);save();$('scheduledIncomeForm').reset();$('scheduledIncomeId').value='';$('scheduledIncomeDate').value=today;$('saveScheduledIncome').textContent='Save scheduled income';$('cancelScheduledIncome').classList.add('hidden');render();toast('Scheduled income saved.');};
  $('cancelScheduledIncome').onclick=()=>{$('scheduledIncomeForm').reset();$('scheduledIncomeId').value='';$('scheduledIncomeDate').value=today;$('saveScheduledIncome').textContent='Save scheduled income';$('cancelScheduledIncome').classList.add('hidden');};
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
  $('previewBillScenario').onclick=previewBillScenario;$('billEndMode').onchange=()=>{$('billEndDateWrap').classList.toggle('hidden',$('billEndMode').value!=='date');$('billEndCountWrap').classList.toggle('hidden',$('billEndMode').value!=='count');};$('billAmountUnknown').onchange=()=>{$('billAmount').disabled=$('billAmountUnknown').checked;if($('billAmountUnknown').checked)$('billAmount').value='';};$('applyBillScenario').onclick=applyBillScenario;
  $('billSplitDate').value=today;$('billSplitRemainderDate').value=addDays(today,7);$('billScenarioDateWrap').classList.remove('hidden');$('billScenarioSplitWrap').classList.add('hidden');
  $('billScenarioMode').onchange=()=>{$('billScenarioDateWrap').classList.toggle('hidden',$('billScenarioMode').value!=='move');$('billScenarioSplitWrap').classList.toggle('hidden',$('billScenarioMode').value!=='split');pendingBillScenario=null;$('applyBillScenario').disabled=true;$('billScenarioResult').classList.add('hidden');};$('billScenarioSelect').onchange=()=>{pendingBillScenario=null;$('applyBillScenario').disabled=true;$('billScenarioResult').classList.add('hidden');const b=state.bills.find(x=>x.id===$('billScenarioSelect').value);if(b&&b.nextDue)$('billScenarioDate').value=b.nextDue;};
  $('billForm').onsubmit=e=>{e.preventDefault();const id=$('billId').value,old=state.bills.find(x=>x.id===id);const due=$('billDue').value,frequency=$('billFrequency').value,unknown=$('billAmountUnknown').checked,raw=$('billAmount').value,amount=unknown?0:Number(raw);const endMode=$('billEndMode').value,endDate=$('billEndDate').value,endCount=Number($('billEndCount').value)||null;if(!unknown&&!(amount>0))return toast('Enter an amount or mark it as unknown.');if(endMode==='date'&&!endDate)return toast('Choose an end date.');if(endMode==='count'&&!(endCount>0))return toast('Enter the number of payments.');const nextDue=due|| (frequency==='manual'?null:guessDue({frequency,dueText:'',dayOfMonth:null}));const b={id:id||uid(),name:$('billName').value.trim(),amount,amountUnknown:unknown,frequency,nextDue,priority:$('billPriority')?.value||'essential',dayOfMonth:due?parseDate(due).getDate():null,active:true,endMode,endDate:endMode==='date'?endDate:null,endCount:endMode==='count'?endCount:null,paymentsMade:old?.paymentsMade||0};if(id)state.bills=state.bills.map(x=>x.id===id?{...x,...b}:x);else state.bills.push(b);save();resetBillForm();render();toast('Expense saved.');};
  $('cancelBillEdit').onclick=resetBillForm;$('billDue').value=today;if($('billPriority'))$('billPriority').value='essential';
  $('purchaseForm').onsubmit=e=>{e.preventDefault();const id=$('purchaseId').value;const p={id:id||uid(),name:$('purchaseName').value.trim(),cost:Number($('purchaseCost').value)||0,category:$('purchaseCategory').value,details:$('purchaseDetails').value.trim(),active:true};if(id)state.purchases=state.purchases.map(x=>x.id===id?p:x);else state.purchases.push(p);$('purchaseForm').reset();$('purchaseId').value='';save();render();toast('Wishlist item saved.');};
  $('purchaseSelect').onchange=()=>{$('purchasePrice').dataset.touched='';const p=state.purchases.find(x=>x.id===$('purchaseSelect').value);if(p)$('purchasePrice').value=p.cost;};
  $('purchasePrice').oninput=()=>{$('purchasePrice').dataset.touched='1';};
  $('simulatePurchase').onclick=simulatePurchase;
  $('startingForm').onsubmit=e=>{e.preventDefault();state.settings.startingBalance=Number($('startingBalance').value)||0;state.settings.startingDate=$('startingDate').value||today;state.settings.buffer=Number($('startingBuffer').value)||0;state.settings.startingPointSet=true;save();render();toast('Starting point saved.');};
  $('importBackup').onchange=e=>{if(e.target.files[0])restoreBackup(e.target.files[0]);e.target.value='';};
  $('resetData').onclick=()=>{if(confirm('This permanently deletes the Cashflow data stored in this browser. Export a backup first. Continue?')){localStorage.removeItem(STORAGE);location.reload();}};
  $('timelineRange').value=state.settings.forecastRange||'90';
  $('wizardClose').onclick=()=>closeSetupWizard();$('wizardSaveExit').onclick=()=>closeSetupWizard(true);$('wizardBack').onclick=()=>wizardMove(-1);$('wizardNext').onclick=()=>wizardMove(1);
  $('wizardContent').addEventListener('submit',e=>{e.preventDefault();});

  if('serviceWorker' in navigator && location.protocol.startsWith('http'))navigator.serviceWorker.register('./sw.js').catch(()=>{});
  render();updateApHint();
  if(!state.settings.tutorialSeen)openWelcome();
}
loadSeed().then(init).catch(err=>{console.error(err);toast('App could not load. Check your browser storage.');});
