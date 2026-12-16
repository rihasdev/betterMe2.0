const test=require('node:test');
const assert=require('node:assert/strict');
const notes=require('./notes.js');
function rows(table){return table.children[0].children.map(row=>row.children)}
const values=table=>rows(table).map(row=>row.map(cell=>notes.plain(cell.children).replace(/\n$/,'')));
test('existing note format is unchanged through clean, merge, search and JSON backup',()=>{
 const date='2026-01-01T00:00:00.000Z';
 const legacy={id:'old-note',title:'SQL',body:[{tag:'p',children:['Query ',{tag:'b',children:['context']}]}],createdAt:date,updatedAt:date,deleted:false,folder:'Study',tags:['SQL'],review:{due:date,stage:0,count:0,last:null}};
 assert.deepEqual(notes.clean([legacy]),[legacy]);
 assert.deepEqual(notes.merge([legacy],[]),[legacy]);
 assert.deepEqual(notes.clean(JSON.parse(JSON.stringify([legacy]))),[legacy]);
 assert.equal(notes.filterNotes([legacy],{query:'query context'}).length,1);
});
test('Markdown tables are parsed with headers, alignment and escaped pipes',()=>{
 const table=notes.textTable('| Function | Meaning |\n| :--- | ---: |\n| ALL | A\\|B |');
 assert.deepEqual(values(table),[['Function','Meaning'],['ALL','A|B']]);
 assert.equal(rows(table)[0][0].tag,'th');
 assert.equal(rows(table)[1][1].tag,'td');
});
test('TSV preserves empty cells, quoted newlines, tabs and escaped quotes',()=>{
 const table=notes.textTable('A\tB\t\r\n1\t"one\ttwo\nthree"\t"""quoted"""\r\n');
 assert.deepEqual(values(table),[['A','B',''],['1','one\ttwo\nthree','"quoted"']]);
 assert.deepEqual(values(notes.textTable('A\tB')), [['A','B']]);
});
test('ordinary text and ragged TSV stay plain',()=>{
 for(const text of ['hello world','https://example.com','a|b','a\tb\nc','a\t"unfinished'])assert.equal(notes.textTable(text),null);
});
test('table body round-trips and remains searchable',()=>{
 const table=notes.textTable('DAX\tSQL\nCALCULATE\tJOIN');
 const date='2026-01-01T00:00:00.000Z',note={id:'new-note',title:'Table',body:[table],createdAt:date,updatedAt:date,deleted:false};
 assert.deepEqual(notes.clean(JSON.parse(JSON.stringify([note]))),[note]);
 assert.deepEqual(notes.merge([], [note]), [note]);
 assert.equal(notes.filterNotes([note],{query:'calculate join'}).length,1);
 assert.equal(notes.plain([table]),'DAX\tSQL\nCALCULATE\tJOIN\n');
});
test('invalid, nested, ragged and unsafe table markup is rejected',()=>{
 const t=notes.textTable('a\tb\nc\td');
 assert.throws(()=>notes.cleanBody([{tag:'td',children:['orphan']}]),/table structure/);
 assert.throws(()=>notes.cleanBody([{tag:'table',children:['bad']}]),/table structure/);
 const copy=structuredClone(t);rows(copy)[0].pop();
 assert.throws(()=>notes.cleanBody([copy]),/dimensions/);
 const nested=structuredClone(t);rows(nested)[0][0].children=[t];
 assert.throws(()=>notes.cleanBody([nested]),/table structure/);
 const unsafe=structuredClone(t);rows(unsafe)[0][0].children=[{tag:'script',children:['alert(1)']}];
 assert.throws(()=>notes.cleanBody([unsafe]),/Unsupported/);
 const link=structuredClone(t);rows(link)[0][0].children=[{tag:'a',href:'javascript:alert(1)',children:['unsafe']}];
 assert.throws(()=>notes.cleanBody([link]),/Invalid note link/);
});
test('oversized tables are rejected without truncating data',()=>{
 assert.throws(()=>notes.textTable(Array.from({length:201},()=> 'a\tb').join('\n')),/too large/);
 assert.throws(()=>notes.textTable(Array(51).fill('a').join('\t')),/too large/);
 assert.throws(()=>notes.textTable(Array.from({length:100},()=>Array(26).fill('a').join('\t')).join('\n')),/too large/);
});
// DOM-independent serialization tests using minimal DOM-shaped nodes.
const text=value=>({nodeType:3,nodeValue:value,textContent:value});
function el(tag,children=[],attrs={}){
 const n={nodeType:1,tagName:tag.toUpperCase(),childNodes:children,style:attrs.style||{},getAttribute:k=>attrs[k]??null,textContent:children.map(c=>c.textContent).join('')};
 if(tag==='table')n.rows=children.flatMap(c=>c.tagName==='TR'?[c]:c.childNodes);
 if(tag==='tr')n.cells=children;
 if(tag==='th'||tag==='td'){n.colSpan=attrs.colSpan||1;n.rowSpan=attrs.rowSpan??1}
 return n;
}
test('HTML table serialization retains cells and safe formatting and strips unsafe elements',()=>{
 const table=el('table',[el('thead',[el('tr',[el('th',[text('Header')]),el('th',[text('Value')])])]),el('tbody',[el('tr',[el('td',[el('b',[text('bold')]),el('script',[text('evil')]),el('img')]),el('td',[el('a',[text('link')],{href:'javascript:alert(1)'}),el('span',[text('safe')],{style:{color:'rgb(17, 34, 51)'}})])])])]);
 const body=notes.fromDOM({childNodes:[table]});
 assert.deepEqual(rows(body[0])[1][0].children,[{tag:'b',children:['bold']}]);
 assert.deepEqual(rows(body[0])[1][1].children,['link',{tag:'span',children:['safe'],color:'#112233'}]);
 assert.deepEqual(values(body[0]),[['Header','Value'],['bold','linksafe']]);
});
test('merged clipboard cells are expanded without losing text or duplicating it',()=>{
 const table=el('table',[el('tbody',[el('tr',[el('th',[text('Merged')],{colSpan:2}),el('td',[text('Tall')],{rowSpan:2})]),el('tr',[el('td',[text('a')]),el('td',[text('b')])])])]);
 assert.deepEqual(values(notes.fromDOM({childNodes:[table]})[0]),[['Merged','','Tall'],['a','b','']]);
});
