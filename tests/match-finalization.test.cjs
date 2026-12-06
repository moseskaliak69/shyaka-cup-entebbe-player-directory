const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const html=fs.readFileSync(require('node:path').join(__dirname,'../index.html'),'utf8');
const source=html.slice(html.indexOf('function getFixture('),html.indexOf('function syncFixtureForm('));

function setup(options={}){
 const rows=[
  {id:11,match_no:52,home_score:1,away_score:0,status:'live',clock_running:true,clock_started_at:'2026-12-06T11:00:00Z'},
  {id:12,match_no:53,home_score:0,away_score:1,status:'live',clock_running:true}
 ];
 const elements=Object.fromEntries(['resultMatch','resultStatus','homeScore','awayScore','startMatchClock','halfTimeClock','resumeMatchClock','fullTimeClock','saveResult','liveClockAdminState'].map(id=>[id,{value:'',disabled:false}]));
 elements.resultMatch.value='52';
 const alerts=[],writes=[],display={};
 let outcome=options.outcome||'success';
 const db={from(table){
  assert.equal(table,'fixtures');
  return {update(payload){return {eq(column,id){return {select(fields){assert.equal(fields,'id');return {async maybeSingle(){
   writes.push({column,id,payload});
   if(options.wait)await options.wait;
   if(outcome==='throw')throw new Error('Network lost');
   if(outcome==='error')return {error:{message:'Write denied'}};
   if(outcome==='no-row')return {data:null,error:null};
   const row=rows.find(r=>r.id===id);
   if(!row)return {data:null,error:null};
   Object.assign(row,payload);
   return {data:{id},error:null};
  }}}}}}}};
 }};
 const c=vm.createContext({
  db,fixtures:rows.map(row=>({...row})),$:id=>elements[id],alert:message=>alerts.push(message),console:{warn(){}},
  liveElapsedSeconds:()=>5421.6,clockAdminSummary:f=>f.clock_period,
  async loadOnline(){
   if(options.refreshFailure)throw new Error('Refresh unavailable');
   c.fixtures=rows.map(row=>({...row}));
   display.live=c.fixtures.filter(f=>f.status==='live').map(f=>f.id);
   display.results=c.fixtures.filter(f=>f.status==='completed').map(f=>[f.id,f.home_score,f.away_score]);
   elements.resultMatch.value='53';
   c.syncResultForm();
  }
 });
 vm.runInContext(source,c);
 c.syncResultForm();
 function scores(home,away){elements.homeScore.value=String(home);elements.awayScore.value=String(away);}
 return {rows,elements,alerts,writes,display,scores,changeOutcome:value=>{outcome=value}};
}

test('Full Time persists typed score and stops only the selected fixture',async()=>{
 const h=setup();h.scores(2,0);await h.elements.fullTimeClock.onclick();
 assert.equal(h.writes.length,1);assert.equal(h.writes[0].column,'id');assert.equal(h.writes[0].id,11);
 assert.equal(h.rows[0].home_score,2);assert.equal(h.rows[0].away_score,0);
 assert.equal(h.rows[0].status,'completed');assert.equal(h.rows[0].clock_period,'full_time');
 assert.equal(h.rows[0].clock_elapsed_seconds,5422);assert.equal(h.rows[0].clock_started_at,null);
 assert.equal(h.rows[0].clock_running,false);
 assert.equal(h.rows[1].status,'live');assert.equal(h.rows[1].clock_running,true);
 assert.deepEqual(h.display.live,[12]);assert.deepEqual(h.display.results,[[11,2,0]]);
 assert.equal(h.elements.resultMatch.value,'52');assert.equal(h.elements.homeScore.value,2);
});

test('Completed + Save Result uses the same write and accepts 0–0',async()=>{
 const h=setup();h.scores(0,0);h.elements.resultStatus.value='completed';await h.elements.saveResult.onclick();
 assert.equal(h.writes.length,1);assert.equal(h.rows[0].home_score,0);assert.equal(h.rows[0].away_score,0);
 assert.equal(h.rows[0].status,'completed');assert.equal(h.rows[0].clock_running,false);
});

test('missing, negative, fractional and unsafe scores do not complete a match',async()=>{
 for(const bad of ['', ' ', -1, 1.5, 9007199254740992]){
  const h=setup();h.scores(2,bad);await h.elements.fullTimeClock.onclick();
  assert.equal(h.writes.length,0);assert.equal(h.rows[0].status,'live');assert.match(h.alerts[0],/Enter both final scores/);
 }
});

test('write error, no matching row and transport failure keep the score for retry',async()=>{
 for(const outcome of ['error','no-row','throw']){
  const h=setup({outcome});h.scores(2,0);await h.elements.fullTimeClock.onclick();
  assert.equal(h.rows[0].status,'live');assert.equal(h.elements.homeScore.value,'2');
  assert.equal(h.elements.fullTimeClock.disabled,false);assert.match(h.alerts[0],/Could not confirm/);
  h.changeOutcome('success');await h.elements.fullTimeClock.onclick();
  assert.equal(h.rows[0].home_score,2);assert.equal(h.rows[0].status,'completed');
 }
});

test('repeated clicks cannot send two finalization writes',async()=>{
 let release;const wait=new Promise(resolve=>{release=resolve;});
 const h=setup({wait});h.scores(3,0);
 const first=h.elements.fullTimeClock.onclick();const second=h.elements.fullTimeClock.onclick();
 assert.equal(h.elements.fullTimeClock.disabled,true);assert.equal(h.elements.saveResult.disabled,true);assert.equal(h.writes.length,1);
 release();await Promise.all([first,second]);assert.equal(h.writes.length,1);assert.equal(h.elements.fullTimeClock.disabled,false);
});

test('a refresh failure after saving does not report a failed write',async()=>{
 const h=setup({refreshFailure:true});h.scores(2,0);await h.elements.fullTimeClock.onclick();
 assert.equal(h.rows[0].home_score,2);assert.equal(h.rows[0].status,'completed');
 assert.match(h.alerts[0],/Final result saved, but/);assert.equal(h.elements.resultStatus.value,'completed');
});
