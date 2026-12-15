'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const notes=require('../notes.js'),core=require('../cloud-core.js'),faith=require('../faith.js'),workout=require('../workout.js');
const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8'),inline=html.match(/<script>([\s\S]*?)<\/script>/)[1];
const segment=inline.slice(inline.indexOf('const groups'),inline.indexOf('let state=blank()'));
const app=new Function('window','BetterMeFaith','BetterMeWorkout',segment+';return {blank,validate,fromV1};')({BetterMeFaith:faith,BetterMeWorkout:workout,BetterMeNotes:notes},faith,workout);
const now='2026-11-27T00:00:00.000Z';
const note=(id,title='DAX')=>({id,title,body:[{tag:'h2',children:['CALCULATE']},{tag:'p',children:[{tag:'b',children:['Filter context']}]},{tag:'ul',children:[{tag:'li',children:['Example']}]}],createdAt:now,updatedAt:now,deleted:false});
test('rich text survives version 2 validation without altering legacy data',()=>{
 const a=app.validate(app.fromV1({'2026-11-24':['0-1']}));a.days['2026-11-24'].notes.journal='old journal';
 assert.equal(app.validate(a).notebook,undefined);
 const b={...a,notebook:[note('a')]};assert.deepEqual(app.validate(JSON.parse(JSON.stringify(b))).notebook,b.notebook);assert.deepEqual(app.validate(b).days,a.days);
});
test('reject unsafe tags, malformed and duplicate notes; strip attributes',()=>{
 assert.throws(()=>notes.cleanBody([{tag:'script',children:['alert(1)']}]));
 assert.throws(()=>notes.clean([note('x'),note('x')]));
 assert.throws(()=>notes.cleanBody([{tag:'constructor',children:[]}]));
 assert.throws(()=>notes.cleanBody(['x'.repeat(100001)]));
 assert.deepEqual(notes.cleanBody([{tag:'b',children:['text'],onclick:'bad'}]),[{tag:'b',children:['text']}]);
});
test('merge retains independent notes and requires explicit replacement for conflicting IDs',()=>{
 const a=note('a'),b=note('b'),edit=note('a','Edited'),deleted={...a,deleted:true};
 assert.equal(notes.conflicts([a],[edit,b]).length,1);
 assert.deepEqual(notes.merge([a],[edit,b]),[a,b]);
 assert.deepEqual(notes.merge([a],[edit,b],true),[edit,b]);
 assert.deepEqual(notes.merge([a],undefined),[a]);
 assert.deepEqual(notes.merge([a],[deleted],true),[{...a,deleted:true,title:'',body:[]}]);
});
test('notebook changes participate in cloud writes, pulls and conflicts',async()=>{
 const a=app.validate(app.blank()),b={...a,notebook:[note('a')]},c={...a,notebook:[note('b')]};
 const rev=now,next='2026-11-27T00:00:01.000Z',hash=async s=>core.content(s);
 const base={rev,hash:core.content(a)},remote=(snapshot,rev)=>({snapshot,rev,hash:core.content(snapshot)});
 const common={hash,base,empty:core.content(a)};
 assert.equal((await core.reconcile({...common,get:()=>b,read:async()=>remote(a,rev),write:async(s,r,n)=>{assert.deepEqual(s,b);assert.equal(r,rev);return n},apply:()=>assert.fail()})).status,'synced');
 assert.equal((await core.reconcile({...common,get:()=>a,read:async()=>remote(b,next),write:()=>assert.fail(),apply:s=>assert.deepEqual(s,b)})).status,'pulled');
 assert.equal((await core.reconcile({...common,get:()=>c,read:async()=>remote(b,next),write:()=>assert.fail(),apply:()=>assert.fail()})).status,'conflict');
});
test('editor and tab are wired into original state and save hook',()=>{
 assert.ok(html.includes('data-tab="notes"'));assert.ok(html.includes('id="note-editor" contenteditable="true"'));
 assert.ok(html.includes('state.notebook=notes;save();return storageOK'));
 assert.ok(html.includes("if(tab==='notes')notebookUI?.render()"));
 new Function(inline);
});

test('colors and highlights survive validation and note merges; invalid CSS is rejected',()=>{
 const body=[{tag:'p',children:[{tag:'span',children:['colored'],color:'#B94F54',highlight:'rgb(228, 185, 71)'}]}];
 const canonical=[{tag:'p',children:[{tag:'span',children:['colored'],color:'#b94f54',highlight:'#e4b947'}]}];
 assert.deepEqual(notes.cleanBody(body),canonical);
 const a={...note('a'),body:canonical};
 assert.deepEqual(app.validate(JSON.parse(JSON.stringify({...app.blank(),notebook:[a]}))).notebook,[a]);
 assert.deepEqual(notes.merge([], [a]),[a]);
 assert.equal(notes.conflicts([note('a')],[a]).length,1);
 assert.throws(()=>notes.cleanBody([{tag:'span',children:['x'],color:'url(javascript:alert(1))'}]));
 assert.throws(()=>notes.cleanBody([{tag:'span',children:['x'],highlight:'rgb(999, 0, 0)'}]));
 assert.ok(html.includes('data-note-command="foreColor"'));
 assert.ok(html.includes('data-note-command="hiliteColor"'));
});

test('website links survive backup validation and reject unsafe URLs',()=>{
 const body=[{tag:'a',href:'https://example.com/notes?q=1',children:['Study notes']}];
 assert.deepEqual(notes.cleanBody(body),body);
 const a={...note('a'),body};
 assert.deepEqual(app.validate(JSON.parse(JSON.stringify({...app.blank(),notebook:[a]}))).notebook,[a]);
 assert.deepEqual(notes.merge([], [a]),[a]);
 assert.equal(notes.safeHref('www.example.com'),'https://www.example.com/');
 for(const href of ['javascript:alert(1)','data:text/html,x','file:///tmp/x','https://user:pass@example.com','https://example.com/\ntext','https://']){
   assert.equal(notes.safeHref(href),null);
   assert.throws(()=>notes.cleanBody([{tag:'a',href,children:['x']}]));
 }
 assert.ok(html.includes('data-note-command="createLink"'));
 assert.ok(html.includes('data-note-command="openLink"'));
});

test('spaced repetition schedules and due filters are deterministic',()=>{
 const t=Date.parse(now),day=86400000;
 const start=notes.scheduleReview(undefined,'start',t);
 assert.equal(start.due,now);assert.equal(start.count,0);
 const good=notes.scheduleReview(start,'good',t);
 assert.equal(Date.parse(good.due),t+day);assert.equal(good.stage,1);
 const second=notes.scheduleReview(good,'good',t+day);
 assert.equal(Date.parse(second.due),t+4*day);
 assert.equal(Date.parse(notes.scheduleReview(start,'easy',t).due),t+3*day);
 assert.equal(Date.parse(notes.scheduleReview(second,'again',t).due),t+600000);
 assert.equal(Date.parse(notes.scheduleReview(second,'hard',t).due),t+day);
 const a={...note('a'),review:good};
 assert.deepEqual(notes.dueNotes([a],t),[]);
 assert.deepEqual(notes.dueNotes([a],t+day),[a]);
 assert.deepEqual(app.validate(JSON.parse(JSON.stringify({...app.blank(),notebook:[a]}))).notebook,[a]);
 assert.throws(()=>notes.clean([{...a,review:{...good,stage:999}}]));
 assert.equal(notes.clean([{...a,deleted:true}])[0].review,undefined);
});

test('review sound has separate opt-in and test controls',()=>{
 assert.ok(html.includes('id="notes-sound"'));
 assert.ok(html.includes('id="notes-sound-test"'));
 assert.ok(html.includes('id="notes-sound-status"'));
});

test('organization survives backup validation and merges',()=>{
 const a={...note('a'),folder:' Power BI ',tags:['DAX','#Interview','dax'],pinned:true,inbox:true};
 const b=notes.clean([a])[0];
 assert.equal(b.folder,'Power BI');assert.deepEqual(b.tags,['DAX','Interview']);assert.equal(b.pinned,true);assert.equal(b.inbox,undefined);
 assert.deepEqual(app.validate(JSON.parse(JSON.stringify({...app.blank(),notebook:[b]}))).notebook,[b]);
 assert.deepEqual(notes.merge([], [b]),[b]);
 assert.equal(notes.clean([{...b,deleted:true}])[0].folder,undefined);
 assert.throws(()=>notes.clean([{...a,tags:['x'.repeat(41)]}]));
});
test('quick capture and combined filters, pinned first',()=>{
 const t=Date.parse(now);
 const a=notes.captureNote('Learn SQL joins','a',t);
 const b={...note('b','Context transition'),folder:'Power BI',tags:['DAX'],pinned:true};
 const c={...note('c','SQL'),folder:'Power BI',tags:['DAX'],review:notes.scheduleReview(undefined,'start',t)};
 assert.equal(a.inbox,true);assert.equal(a.title,'Learn SQL joins');
 assert.deepEqual(notes.filterNotes([a,b,c],{view:'inbox'}),[a]);
 assert.deepEqual(notes.filterNotes([a,b,c],{folder:'power bi',tag:'dax'}),[b,c]);
 assert.deepEqual(notes.filterNotes([a,b,c],{query:'transition dax'}),[b]);
 assert.deepEqual(notes.filterNotes([a,b,c],{due:true,now:t}),[c]);
 assert.equal(notes.captureNote('https://example.com','d',t).body[0].tag,'a');
 for(const id of ['notes-capture','notes-view','notes-folder-filter','notes-tag-filter','note-pin'])assert.ok(html.includes('id="'+id+'"'));
});

test('compact notes workspace retains all editor and reminder controls',()=>{
 for(const id of ['notes-folder-nav','notes-tag-nav','notes-back','notes-focus','notes-reminder-pop','notes-capture-pop','notes-review-pop','notes-properties-pop','notes-review-brief','note-editor','notes-sound','note-pin','note-inbox','note-delete'])assert.equal((html.match(new RegExp('id="'+id+'"','g'))||[]).length,1,id);
 assert.ok(html.includes('notes-mobile-edit'));assert.ok(html.includes('notes-focus-active'));
});
