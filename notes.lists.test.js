const test=require('node:test');
const assert=require('node:assert/strict');
const notes=require('./notes.js');
const li=(children,checked)=>({tag:'li',children,...(checked===undefined?{}:{checked})});
const list=(tag,children,start)=>({tag,children,...(start===undefined?{}:{start})});
test('Markdown bullet, numbered and nested list structure is retained',()=>{
 assert.deepEqual(notes.textLists('- Parent\n  1. One\n  2. Two\n- Next\n5. Five\n6. Six'),[
  list('ul',[li(['Parent',list('ol',[li(['One']),li(['Two'])])]),li(['Next'])]),
  list('ol',[li(['Five']),li(['Six'])],5)
 ]);
});
test('Markdown checkboxes and pasted checkbox symbols become boolean task items',()=>{
 assert.deepEqual(notes.textLists('- [ ] Learn SQL\n- [x] Review DAX\n  * [X] Practice\n☐ Repeat\n☑ Done'),[
  list('ul',[li(['Learn SQL'],false),li(['Review DAX',list('ul',[li(['Practice'],true)])],true),li(['Repeat'],false),li(['Done'],true)])
 ]);
});
test('mixed prose, list blocks and fenced code are retained',()=>{
 const body=notes.textLists('Intro\n- First\n- Second\nAfter\n```\n- not a list\n```');
 assert.equal(body[0],'Intro\n');assert.equal(body[1].tag,'ul');assert.equal(body[2],'After\n```\n- not a list\n```');
 assert.equal(notes.textLists('```\n- syntax\n```'),null);
 assert.equal(notes.textLists('plain text'),null);
});
test('spreadsheet TSV and markdown tables retain their original table behavior',()=>{
 for(const text of ['Column A\tColumn B\n1\t2','| A | B |\n| --- | --- |\n| 1 | 2 |']){
  const parsed=notes.clipboardStructured(null,'',text);
  assert.equal(parsed.hasTable,true);assert.equal(parsed.body[0].tag,'table');
 }
 const parsed=notes.clipboardStructured(null,'','- Parent\n\t- Child');
 assert.equal(parsed.hasTable,false);
 assert.equal(parsed.body[0].children[0].children[1].tag,'ul');
});
test('new and existing notes are compatible through backup, merge and search',()=>{
 const d='2026-01-01T00:00:00.000Z';
 const old={id:'old',title:'Legacy lists',body:[list('ol',[li(['Old text']),li(['Other text'])])],createdAt:d,updatedAt:d,deleted:false};
 const body=notes.textLists('3. [x] SQL\n4. [ ] Power BI');
 const current={id:'new',title:'Checklist',body,createdAt:d,updatedAt:d,deleted:false};
 assert.deepEqual(notes.clean([old]),[old]);
 assert.deepEqual(notes.clean(JSON.parse(JSON.stringify([current]))),[current]);
 const all=notes.merge([old],[current]);assert.equal(all.length,2);
 assert.equal(notes.filterNotes(all,{query:'Power BI'})[0].id,'new');
 assert.match(notes.plain(body),/\[x\] SQL\n\[ \] Power BI/);
});
test('invalid checklist and list numbering cannot be stored',()=>{
 assert.throws(()=>notes.cleanBody([{tag:'p',children:['bad'],checked:true}]),/Invalid checklist/);
 assert.throws(()=>notes.cleanBody([{tag:'li',children:['bad'],checked:'false'}]),/Invalid checklist/);
 assert.throws(()=>notes.cleanBody([{tag:'ol',children:[],start:'2'}]),/Invalid list numbering/);
 assert.throws(()=>notes.cleanBody([{tag:'ul',children:[],start:2}]),/Invalid list numbering/);
 assert.throws(()=>notes.cleanBody([{tag:'input',children:[]}]),/Unsupported/);
});
test('rich list HTML is sanitized while list structure, numbering, formatting and tasks survive',()=>{
 const text=value=>({nodeType:3,nodeValue:value,textContent:value});
 const el=(tag,children=[],attrs={})=>{
  let n={nodeType:1,tagName:tag.toUpperCase(),childNodes:children,style:{},getAttribute:k=>attrs[k]??null,textContent:children.map(c=>c.textContent).join('')};
  if(tag==='li')n.querySelector=()=>children.find(c=>c.tagName==='INPUT'&&c.type==='checkbox')||null;
  if(tag==='input'){n.type=attrs.type;n.checked=attrs.checked}
  return n;
 };
 const children=[el('ol',[el('li',[el('b',[text('Bold')]),el('ul',[el('li',[el('input',[],{type:'checkbox',checked:true}),text('Task'),el('script',[text('unsafe')]),el('img')])])])],{start:'7'})];
 const fragment={childNodes:children,querySelector:()=>true};
 const doc={createElement:()=>({content:fragment})};
 assert.deepEqual(notes.clipboardStructured(doc,'<ol>', 'fallback'),{hasTable:false,body:[
  list('ol',[li([{tag:'b',children:['Bold']},list('ul',[li(['Task'],true)])])],7)
 ]});
});
test('deep Markdown nesting is bounded',()=>{
 assert.throws(()=>notes.textLists(Array.from({length:13},(_,i)=>' '.repeat(i*2)+'- item').join('\n')),/nesting is too deep/);
});
test('rendered checkboxes have safe interactive properties and numbering is restored',()=>{
 class FakeNode{
  constructor(tag){this.tagName=tag?.toUpperCase();this.children=[];this.dataset={};this.style={};this.attributes={};}
  setAttribute(k,v){this.attributes[k]=v;}
  append(...nodes){this.children.push(...nodes)}
  replaceChildren(...nodes){this.children=nodes}
 }
 const doc={createElement:tag=>new FakeNode(tag),createTextNode:value=>value};
 const rendered=new FakeNode('div');rendered.ownerDocument=doc;
 notes.toDOM(rendered,[list('ol',[li(['Task'],true),li(['Next'],false)],3)]);
 const ol=rendered.children[0];
 assert.equal(ol.start,3);
 const checked=ol.children[0].children[0],unchecked=ol.children[1].children[0];
 assert.equal(checked.tagName,'INPUT');assert.equal(checked.type,'checkbox');assert.equal(checked.checked,true);
 assert.equal(checked.attributes.contenteditable,'false');assert.equal(checked.dataset.noteCheck,'true');
 assert.equal(checked.attributes.checked,'');assert.equal(unchecked.checked,false);assert.equal(unchecked.attributes.checked,undefined);
 assert.equal(ol.children[0].children[1],'Task');
});
