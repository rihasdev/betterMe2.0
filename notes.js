/* Standalone rich-text notebook. Persist only safe structured text, never HTML. */
(function(root){
'use strict';
const tags=new Set(['p','div','br','b','strong','i','em','u','s','strike','h2','h3','ul','ol','li','blockquote','pre','code','span','a','table','tbody','tr','th','td']);
const tableTags=new Set(['table','tbody','tr','th','td']);
const MAX_ROWS=200, MAX_COLS=50, MAX_CELLS=2500;
function checkTableSize(rows,cols){
  if(rows<1||cols<1||rows>MAX_ROWS||cols>MAX_COLS||rows*cols>MAX_CELLS)throw Error('Table is too large. Maximum 200 rows, 50 columns and 2,500 cells.');
}
const element=(tag,children=[])=>({tag,children});
const blankCell=(tag='td')=>element(tag,[element('br')]);
function tableBody(rows){
  const width=Math.max(0,...rows.map(r=>r.length));checkTableSize(rows.length,width);
  return element('table',[element('tbody',rows.map(r=>element('tr',Array.from({length:width},(_,i)=>r[i]||blankCell()))))]);
}
const MAX=500, MAX_BODY=100000, MAX_TOTAL=2000000;
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const iso=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(x)&&Number.isFinite(Date.parse(x));
// Store only canonical RGB hex colors, never arbitrary CSS or HTML.
function safeColor(value){
  if(typeof value!=='string')return null;
  const v=value.trim().toLowerCase();
  if(/^#[0-9a-f]{6}$/.test(v))return v;
  if(/^#[0-9a-f]{3}$/.test(v))return '#'+[...v.slice(1)].map(c=>c+c).join('');
  const m=v.match(/^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/);
  if(m&&m.slice(1).every(n=>Number(n)<=255))return '#'+m.slice(1).map(n=>Number(n).toString(16).padStart(2,'0')).join('');
  return null;
}
// Allow only explicit HTTP(S) links, never executable or local URL schemes.
function safeHref(value){
  if(typeof value!=='string')return null;
  const v=value.trim();
  if(v.length>4096||!/^(https?:\/\/|www\.)/i.test(v)||/[\s\u0000-\u001f\u007f\\]/.test(v))return null;
  try{
    const u=new URL(/^www\./i.test(v)?'https://'+v:v);
    if(!['http:','https:'].includes(u.protocol)||!u.hostname||u.username||u.password)return null;
    return u.href.length<=4096?u.href:null;
  }catch{return null}
}
function cleanBody(body){
  let count=0;
  function walk(items,depth,parent=null,inTable=false){
    if(!Array.isArray(items)||depth>32)throw Error('Invalid note formatting');
    return items.map(n=>{
      if(++count>12000)throw Error('Note has too many elements');
      if(typeof n==='string'){if(['table','tbody','tr'].includes(parent))throw Error('Invalid table structure');return n;}
      if(!object(n)||!tags.has(n.tag))throw Error('Unsupported note formatting');
      if((parent==='table'&&n.tag!=='tbody')||(parent==='tbody'&&n.tag!=='tr')||(parent==='tr'&&!['td','th'].includes(n.tag))||
         (n.tag==='table'&&inTable)||(n.tag==='tbody'&&parent!=='table')||(n.tag==='tr'&&parent!=='tbody')||(['td','th'].includes(n.tag)&&parent!=='tr'))throw Error('Invalid table structure');
       const children=walk(n.children,depth+1,n.tag,inTable||n.tag==='table');
       if(n.tag==='table'){
         if(children.length!==1||children[0].tag!=='tbody')throw Error('Invalid table structure');
         const rows=children[0].children,width=rows[0]?.children.length||0;
         checkTableSize(rows.length,width);
         if(rows.some(row=>row.children.length!==width))throw Error('Invalid table dimensions');
       }
      if(n.tag==='br'&&children.length)throw Error('Invalid line break');
      const out={tag:n.tag,children};
       if(n.checked!==undefined){
         if(n.tag!=='li'||typeof n.checked!=='boolean')throw Error('Invalid checklist item');
         out.checked=n.checked;
       }
       if(n.start!==undefined){
         if(n.tag!=='ol'||!Number.isInteger(n.start)||n.start<1||n.start>999999)throw Error('Invalid list numbering');
         if(n.start!==1)out.start=n.start;
       }
      if(n.tag==='a'){const href=safeHref(n.href);if(!href)throw Error('Invalid note link');out.href=href;}
      if(n.tag!=='br'&&n.color!==undefined){const color=safeColor(n.color);if(!color)throw Error('Invalid note color');out.color=color;}
      if(n.tag!=='br'&&n.highlight!==undefined){const highlight=safeColor(n.highlight);if(!highlight)throw Error('Invalid note highlight');out.highlight=highlight;}
      return out;
    });
  }
  const result=walk(body,0);
  if(JSON.stringify(result).length>MAX_BODY)throw Error('Note is too large. Split it into smaller notes.');
  return result;
}
const reviewDays=[1,3,7,14,30,60,90];
function cleanReview(r){
  if(!object(r)||!iso(r.due)||!Number.isInteger(r.stage)||r.stage<0||r.stage>reviewDays.length||!Number.isInteger(r.count)||r.count<0||r.count>100000||!(r.last===null||iso(r.last)))throw Error('Invalid note review schedule');
  return {due:r.due,stage:r.stage,count:r.count,last:r.last};
}
function scheduleReview(previous,rating,now=Date.now()){
  if(!Number.isFinite(now))throw Error('Invalid review time');
  const r=previous?cleanReview(previous):{due:new Date(now).toISOString(),stage:0,count:0,last:null};
  if(rating==='start')return r;
  let stage=r.stage,minutes;
  if(rating==='again'){stage=0;minutes=10}
  else if(rating==='hard'){stage=Math.max(0,stage-1);minutes=1440}
  else if(rating==='good'||rating==='easy'){
    const offset=rating==='easy'?1:0;
    minutes=reviewDays[Math.min(stage+offset,reviewDays.length-1)]*1440;
    stage=Math.min(stage+offset+1,reviewDays.length);
  }else throw Error('Invalid review rating');
  return {due:new Date(now+minutes*60000).toISOString(),stage,count:Math.min(100000,r.count+1),last:new Date(now).toISOString()};
}
function dueNotes(input,now=Date.now()){
  return input.filter(n=>!n.deleted&&n.review&&Date.parse(n.review.due)<=now).sort((a,b)=>a.review.due.localeCompare(b.review.due)||a.id.localeCompare(b.id));
}
function cleanOrganization(n){
  const out={};
  if(n.folder!==undefined){
    if(typeof n.folder!=='string'||n.folder.length>80)throw Error('Invalid note folder');
    if(n.folder.trim())out.folder=n.folder.trim();
  }
  if(n.tags!==undefined){
    if(!Array.isArray(n.tags)||n.tags.length>20||n.tags.some(t=>typeof t!=='string'||t.length>40))throw Error('Maximum 20 tags, 40 characters each');
    const seen=new Set(),tags=[];
    for(const t of n.tags){const value=t.trim().replace(/^#+/,'').trim(),key=value.toLowerCase();if(value&&!seen.has(key)){seen.add(key);tags.push(value)}}
    if(tags.length)out.tags=tags;
  }
  for(const k of ['pinned','inbox']){
    if(n[k]!==undefined&&typeof n[k]!=='boolean')throw Error('Invalid note organization');
    if(n[k]===true)out[k]=true;
  }
  if(out.folder)delete out.inbox;
  return out;
}
function filterNotes(input,{query='',folder='',tag='',view='all',due=false,now=Date.now()}={}){
  const terms=query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  return input.filter(n=>{
    if(n.deleted||(view==='inbox'&&!n.inbox)||(view==='pinned'&&!n.pinned)||(due&&(!n.review||Date.parse(n.review.due)>now)))return false;
    if(folder&&folder.toLowerCase()!==(n.folder||'').toLowerCase())return false;
    if(tag&&!(n.tags||[]).some(t=>t.toLowerCase()===tag.toLowerCase()))return false;
    const text=[n.title,plain(n.body),n.folder||'',...(n.tags||[])].join(' ').toLowerCase();
    return terms.every(t=>text.includes(t));
  }).sort((a,b)=>Number(!!b.pinned)-Number(!!a.pinned)||(due?a.review.due.localeCompare(b.review.due):b.updatedAt.localeCompare(a.updatedAt))||a.id.localeCompare(b.id));
}
function captureNote(value,id,now=Date.now()){
  const text=value.trim();if(!text)throw Error('Enter a thought, task or link first.');
  const timestamp=new Date(now).toISOString(),href=safeHref(text);
  return {id,title:text.split(/\r?\n/)[0].slice(0,100),body:href?[{tag:'a',href,children:[text]}]:[text],createdAt:timestamp,updatedAt:timestamp,deleted:false,inbox:true};
}
function clean(input){
  if(input===undefined)return [];
  if(!Array.isArray(input)||input.length>MAX)throw Error('Invalid notebook or too many notes (maximum 500 including deleted notes)');
  const seen=new Set();
  const result=input.map(n=>{
    if(!object(n)||typeof n.id!=='string'||!/^[a-zA-Z0-9_-]{1,80}$/.test(n.id)||seen.has(n.id)||!iso(n.createdAt)||!iso(n.updatedAt)||typeof n.title!=='string'||n.title.length>200||typeof n.deleted!=='boolean')throw Error('Invalid or duplicate note');
    seen.add(n.id);
    const out={id:n.id,title:n.deleted?'':n.title,body:n.deleted?[]:cleanBody(n.body),createdAt:n.createdAt,updatedAt:n.updatedAt,deleted:n.deleted};
    if(!n.deleted&&n.review!==undefined)out.review=cleanReview(n.review);
    if(!n.deleted)Object.assign(out,cleanOrganization(n));
    return out;
  });
  if(JSON.stringify(result).length>MAX_TOTAL)throw Error('Notebook is too large. Export a backup before making more notes.');
  return result.sort((a,b)=>a.id.localeCompare(b.id));
}
function conflicts(local,incoming){
  const byId=new Map(clean(local).map(n=>[n.id,n]));
  return clean(incoming).filter(n=>byId.has(n.id)&&JSON.stringify(byId.get(n.id))!==JSON.stringify(n));
}
function merge(local,incoming,replace=false){
  const byId=new Map(clean(local).map(n=>[n.id,n]));
  for(const n of clean(incoming))if(!byId.has(n.id)||replace)byId.set(n.id,n);
  return clean([...byId.values()]);
}
function plain(body){return body.map(n=>typeof n==='string'?n:n.tag==='tr'?n.children.map(c=>plain(c.children).replace(/\n+$/,'')).join('\t')+'\n':(n.tag==='li'&&typeof n.checked==='boolean'?(n.checked?'[x] ':'[ ] '):'')+plain(n.children)+(n.tag==='br'||['p','div','li','h2','h3','pre','blockquote'].includes(n.tag)?'\n':'')).join('')}
function readHTMLTable(table,walk,depth){
  const source=Array.from(table.rows),grid=[];
  if(!source.length)return null;
  checkTableSize(source.length,1);
  for(let r=0;r<source.length;r++){
    const row=grid[r]||(grid[r]=[]);let c=0;
    for(const cell of source[r].cells){
      while(row[c])c++;
      const w=Math.max(1,cell.colSpan),h=cell.rowSpan===0?source.length-r:Math.min(cell.rowSpan,source.length-r);
      checkTableSize(source.length,c+w);
      const tag=cell.tagName.toLowerCase(),children=Array.from(cell.childNodes).flatMap(n=>walk(n,depth+1,true));
      for(let y=r;y<r+h;y++){
        const target=grid[y]||(grid[y]=[]);
        for(let x=c;x<c+w;x++){
          if(target[x])throw Error('Overlapping merged table cells are unsupported.');
          target[x]=y===r&&x===c?element(tag,children.length?children:[element('br')]):blankCell(tag);
        }
      }
      c+=w;
    }
  }
  return grid.some(r=>r.length)?tableBody(grid):null;
}
function splitMarkdownRow(line){
  let cells=[],value='',escaped=false,hasPipe=false;
  for(const char of line.trim()){
    if(escaped){value+=char==='|'||char==='\\'?char:'\\'+char;escaped=false;continue}
    if(char==='\\'){escaped=true;continue}
    if(char==='|'){cells.push(value.trim());value='';hasPipe=true}else value+=char;
  }
  cells.push((value+(escaped?'\\':'')).trim());
  if(line.trim().startsWith('|'))cells.shift();
  if(line.trim().endsWith('|')&&!value.trim()&&cells.at(-1)==='')cells.pop();
  return hasPipe?cells:null;
}
function textTable(text){
  const input=text.replace(/\r\n?/g,'\n'),lines=input.trim().split('\n');
  const headers=splitMarkdownRow(lines[0]||''),separator=lines.length>1?splitMarkdownRow(lines[1]):null;
  if(headers&&separator&&headers.length===separator.length&&separator.every(v=>/^:?-{3,}:?$/.test(v))){
    const rows=[headers,...lines.slice(2).map(splitMarkdownRow)];
    if(rows.every(r=>r&&r.length===headers.length)){
      checkTableSize(rows.length,headers.length);
      return tableBody(rows.map((r,i)=>r.map(v=>element(i?'td':'th',v?[v]:[element('br')]))));
    }
  }
  // Spreadsheet clipboard text is TSV, including quoted cells with tabs/newlines.
  if(!input.includes('\t'))return null;
  const rows=[];let row=[],value='',quoted=false;
  for(let i=0;i<input.length;i++){
    const ch=input[i];
    if(quoted){
      if(ch==='"'&&input[i+1]==='"'){value+='"';i++}
      else if(ch==='"')quoted=false;
      else value+=ch;
    }else if(ch==='"'&&!value)quoted=true;
    else if(ch==='\t'){row.push(value);value=''}
    else if(ch==='\n'){row.push(value);rows.push(row);row=[];value=''}
    else value+=ch;
  }
  if(quoted)return null;
  if(row.length||value||!input.endsWith('\n')){row.push(value);rows.push(row)}
  const width=rows[0]?.length||0;
  if(width<2||rows.some(r=>r.length!==width))return null;
  checkTableSize(rows.length,width);
  return tableBody(rows.map(r=>r.map(v=>element('td',v?[v]:[element('br')]))));
}
// Parse Markdown and common clipboard list markers without executing pasted markup.
function textLists(text){
  const lines=text.replace(/\r\n?/g,'\n').split('\n'),body=[],stack=[];
  let found=false,plainLines=[],fence=null;
  function flush(){if(plainLines.length){body.push(plainLines.join('\n')+'\n');plainLines=[]}}
  for(let i=0;i<lines.length;i++){
    const line=lines[i],fenceMatch=line.match(/^\s*(`{3,}|~{3,})/);
    if(fenceMatch){
      if(!fence)fence=fenceMatch[1][0];else if(fence===fenceMatch[1][0])fence=null;
      stack.length=0;plainLines.push(line);continue;
    }
    if(fence){stack.length=0;plainLines.push(line);continue}
    const m=line.match(/^([ \t]*)([-+*•◦▪☐☑☒]|\d{1,6}[.)])[ \t]+(.*)$/);
    // A tab inside the item text usually means spreadsheet cells, not a list.
    if(!m||m[3].includes('\t')){
      if(!line.trim()&&stack.length&&/^\s*(?:[-+*•◦▪]|\d{1,6}[.)])\s+/.test(lines[i+1]||''))continue;
      stack.length=0;plainLines.push(line);continue;
    }
    found=true;flush();
    const indent=m[1].replace(/\t/g,'    ').length,tag=/^\d/.test(m[2])?'ol':'ul';
    const start=tag==='ol'?Number.parseInt(m[2],10):1;
    while(stack.length&&stack.at(-1).indent>indent)stack.pop();
    let level=stack.at(-1);
    if(level&&level.indent===indent&&level.list.tag!==tag){stack.pop();level=stack.at(-1)}
    if(!level||level.indent!==indent||level.list.tag!==tag){
      const container=element(tag);
      if(tag==='ol'&&start>1)container.start=start;
      if(level&&level.last&&indent>level.indent)level.last.children.push(container);
      else body.push(container);
      level={indent,list:container,last:null};stack.push(level);
      if(stack.length>12)throw Error('List nesting is too deep.');
    }
    let value=m[3],checked;
    const task=value.match(/^\[([ xX])\](?:[ \t]+|$)(.*)$/);
    if(task){checked=task[1].toLowerCase()==='x';value=task[2]}
    else if(['☐','☑','☒'].includes(m[2]))checked=m[2]!=='☐';
    const item=element('li',value?[value]:[element('br')]);
    if(checked!==undefined)item.checked=checked;
    level.list.children.push(item);level.last=item;
  }
  if(!found)return null;
  if(plainLines.length&&plainLines.some(l=>l.length))body.push(plainLines.join('\n'));
  return cleanBody(body);
}
function directCheckbox(item){
  return item.querySelector?.(':scope > input[type="checkbox"], :scope > p > input[type="checkbox"], :scope > label > input[type="checkbox"]')||null;
}
function makeCheckbox(doc,checked){
  const input=doc.createElement('input');input.type='checkbox';input.setAttribute('contenteditable','false');
  input.setAttribute('aria-label','Mark item complete');input.dataset.noteCheck='true';input.checked=checked;
  if(checked)input.setAttribute('checked','');
  return input;
}
function fromDOM(root){
  function walk(node,depth,inTable=false){
    if(depth>32)throw Error('Note formatting is too deeply nested');
    if(node.nodeType===3)return [node.nodeValue||''];
    if(node.nodeType!==1)return [];
    const tag=node.tagName.toLowerCase();
    if(['script','style','iframe','object','svg','math','template','img','video','audio','input','button','select','textarea'].includes(tag))return [];
    if(tag==='table'){
      if(inTable)return [node.textContent||'']; // Nested tables become text in the containing cell.
      const table=readHTMLTable(node,walk,depth);return table?[table]:[];
    }
    const children=Array.from(node.childNodes).flatMap(n=>walk(n,depth+1,inTable));
    if(tableTags.has(tag))return children;
    const color=safeColor(node.style?.color|| (tag==='font'?node.getAttribute('color'):null));
    const highlight=safeColor(node.style?.backgroundColor);
    if(!tags.has(tag)&&!color&&!highlight)return children;
    const href=tag==='a'?safeHref(node.getAttribute('href')):null;
    const out={tag:tag==='a'&&!href?'span':tags.has(tag)?tag:'span',children:tag==='br'?[]:children};
    if(href)out.href=href;
    if(tag==='ol'){
      const start=Number(node.getAttribute('start'));
      if(Number.isInteger(start)&&start>1&&start<=999999)out.start=start;
    }
    if(tag==='li'){
      const checkbox=directCheckbox(node);
      if(checkbox)out.checked=!!checkbox.checked;
    }
    if(tag!=='br'&&color)out.color=color;
    if(tag!=='br'&&highlight)out.highlight=highlight;
    if(out.tag==='span'&&!color&&!highlight)return children;
    return [out];
  }
  return cleanBody(Array.from(root.childNodes).flatMap(n=>walk(n,0)));
}
function toDOM(root,body){
  const doc=root.ownerDocument;
  function node(n){
    if(typeof n==='string')return doc.createTextNode(n);
    const el=doc.createElement(n.tag);
    if(n.tag==='a'){el.setAttribute('href',n.href);el.target='_blank';el.rel='noopener noreferrer';}
    if(n.color)el.style.color=n.color;
    if(n.highlight)el.style.backgroundColor=n.highlight;
    if(n.tag==='ol'&&n.start)el.start=n.start;
    if(n.tag==='li'&&typeof n.checked==='boolean'){
      el.dataset.noteTask='true';el.append(makeCheckbox(doc,n.checked));
    }
    el.append(...n.children.map(node));return el;
  }
  root.replaceChildren(...cleanBody(body).map(node));
}
function clipboardTable(doc,html,text){
  if(html&&html.length<=MAX_BODY*10&&/<table(?:\s|>)/i.test(html)){
    // Template content is inert. Only rebuild whitelisted nodes; never insert raw clipboard HTML.
    const template=doc.createElement('template');template.innerHTML=html;
    if(template.content.querySelector('table')){
      const body=fromDOM(template.content);
      const containsTable=nodes=>nodes.some(n=>typeof n!=='string'&&(n.tag==='table'||containsTable(n.children)));
      if(containsTable(body))return body;
    }
  }
  const table=textTable(text);
  return table?cleanBody([table]):null;
}
function clipboardStructured(doc,html,text){
  if(html&&html.length<=MAX_BODY*10&&/<(?:table|ul|ol)(?:\s|>)/i.test(html)){
    const template=doc.createElement('template');template.innerHTML=html;
    if(template.content.querySelector('table,ul,ol')){
      const body=fromDOM(template.content);
      const has=tag=>{const visit=nodes=>nodes.some(n=>typeof n!=='string'&&(tag.includes(n.tag)||visit(n.children)));return visit(body)};
      if(has(['table','ul','ol']))return {body,hasTable:has(['table'])};
    }
  }
  const lists=textLists(text);
  if(lists)return {body:lists,hasTable:false};
  const table=textTable(text);
  return table?{body:cleanBody([table]),hasTable:true}:null;
}
function mount({root,get,set}){
  const doc=root.ownerDocument,$=id=>root.querySelector('#'+id);
  const list=$('notes-list'),search=$('notes-search'),title=$('note-title'),editor=$('note-editor'),panel=$('note-panel'),empty=$('notes-empty'),message=$('notes-status');
  const dueLabel=$('notes-review-due'),dueOnly=$('notes-due-only'),reviewStatus=$('note-review-status'),reviewStart=$('note-review-start'),reviewStop=$('note-review-stop'),ratings=$('note-review-ratings'),notifyButton=$('notes-notify'),notifyStatus=$('notes-notify-status');
  const win=doc.defaultView, prefKey='better-me-review-notifications-v1',sentKey='better-me-review-notified-v1',soundKey='better-me-review-sound-v1',soundSentKey='better-me-review-sound-sent-v1';
  const soundToggle=$('notes-sound'),soundTest=$('notes-sound-test'),soundStatus=$('notes-sound-status');
  const folderFilter=$('notes-folder-filter'),tagFilter=$('notes-tag-filter'),viewFilter=$('notes-view'),folderInput=$('note-folder'),tagInput=$('note-tags'),pinButton=$('note-pin'),inboxButton=$('note-inbox'),capture=$('notes-capture'),captureButton=$('notes-capture-save'),captureStatus=$('notes-capture-status'),folderList=$('notes-folder-list'),countLabel=$('notes-count');
  let audio=null;
  let selected=null, rendered=null, range=null, notifying=false, registration=null;
  function readPref(k,fallback){try{return JSON.parse(win.localStorage.getItem(k))??fallback}catch{return fallback}}
  function writePref(k,v){try{win.localStorage.setItem(k,JSON.stringify(v));return true}catch{return false}}
  async function unlockSound(){
    const Audio=win.AudioContext||win.webkitAudioContext;
    if(!Audio)throw Error('Audio is unavailable in this browser');
    if(!audio||audio.state==='closed')audio=new Audio();
    if(audio.state!=='running')await audio.resume();
    if(audio.state!=='running')throw Error('Sound is blocked');
  }
  function chime(){
    if(!audio||audio.state!=='running')return false;
    const t=audio.currentTime;
    for(const [freq,delay] of [[660,0],[880,0.21]]){
      const osc=audio.createOscillator(),gain=audio.createGain(),start=t+delay;
      osc.type='sine';osc.frequency.value=freq;
      gain.gain.setValueAtTime(0,start);gain.gain.linearRampToValueAtTime(0.13,start+0.025);gain.gain.exponentialRampToValueAtTime(0.001,start+0.24);
      osc.connect(gain);gain.connect(audio.destination);osc.onended=()=>{osc.disconnect();gain.disconnect()};osc.start(start);osc.stop(start+0.25);
    }
    return true;
  }
  function checkSound(){
    if(!readPref(soundKey,false))return;
    const due=dueNotes(get()),sent=readPref(soundSentKey,{});
    if(!due.some(n=>sent?.[n.id]!==n.review.due))return;
    if(!audio||audio.state!=='running'){soundStatus.textContent='Tap or click in the app to activate sound after opening it.';return}
    // Record before playing so failed storage cannot cause repeating chimes.
    const next={};for(const n of due)next[n.id]=n.review.due;
    if(!writePref(soundSentKey,next)){soundStatus.textContent='Unable to save sound reminder history.';return}
    try{if(chime())soundStatus.textContent='Review chime played. Sound requires the app to stay active.'}catch{soundStatus.textContent='Sound could not play.';writePref(soundSentKey,sent)}
  }
  soundToggle.checked=readPref(soundKey,false);
  soundToggle.onchange=async()=>{
    if(!writePref(soundKey,soundToggle.checked)){soundToggle.checked=readPref(soundKey,false);soundStatus.textContent='Unable to save sound preference.';return}
    if(!soundToggle.checked){soundStatus.textContent='Review sound disabled.';return}
    try{await unlockSound();if(soundToggle.checked){soundStatus.textContent='Review sound enabled on this device.';checkSound()}}
    catch{soundStatus.textContent='Sound is blocked or unavailable. Try Test sound.'}
  };
  soundTest.onclick=async()=>{try{await unlockSound();if(chime())soundStatus.textContent='Test chime played. Adjust your device media volume if needed.'}catch{soundStatus.textContent='Sound is blocked or unavailable in this browser.'}};
  function activateSound(){
    if(readPref(soundKey,false)&&(!audio||audio.state!=='running'))unlockSound().then(checkSound).catch(()=>{});
  }
  doc.addEventListener('pointerdown',activateSound);
  doc.addEventListener('keydown',activateSound);
  function reviewUI(){
    const n=current(),r=n?.review,due=dueNotes(get());
    dueLabel.textContent=due.length+' due for review';
    reviewStart.hidden=!!r;reviewStop.hidden=!r;ratings.hidden=!r;
    reviewStatus.textContent=r?(Date.parse(r.due)<=Date.now()?'Due now':'Next review: '+new Date(r.due).toLocaleString())+' · '+r.count+' reviews':'Enable spaced repetition for this note.';
    $('notes-review-brief').textContent=r?(Date.parse(r.due)<=Date.now()?'Due now':new Date(r.due).toLocaleDateString()):'Not scheduled';
    const enabled=readPref(prefKey,false);
    notifyButton.textContent=enabled?'Disable browser reminders':'Enable browser reminders';
  }
  function reviewChange(rating){
    const n=current();if(!n)return;
    const next={...n,updatedAt:new Date(Math.max(Date.now(),Date.parse(n.updatedAt)+1)).toISOString()};
    if(rating==='stop')delete next.review;else next.review=scheduleReview(n.review,rating);
    commit(next);
  }
  async function getRegistration(){
    if(!win.navigator.serviceWorker)return null;
    if(!registration)registration=await win.navigator.serviceWorker.register('./review-notifications-sw.js',{scope:'./review-notifications/'});
    const worker=registration.installing||registration.waiting;
    if(!registration.active&&worker)await new Promise((resolve,reject)=>{
      const finish=()=>{worker.removeEventListener('statechange',check);resolve()};
      const check=()=>{if(worker.state==='activated')finish();else if(worker.state==='redundant'){worker.removeEventListener('statechange',check);reject(Error('Notification worker unavailable'))}};
      worker.addEventListener('statechange',check);check();
    });
    return registration.active?registration:null;
  }
  async function checkReminder(){
    checkSound();
    if(notifying||!readPref(prefKey,false)||win.Notification?.permission!=='granted')return;
    const due=dueNotes(get()),sent=readPref(sentKey,{});
    const fresh=due.filter(n=>sent?.[n.id]!==n.review.due);
    if(!fresh.length)return;
    notifying=true;
    try{
      const body=due.length+' note'+(due.length===1?' is':'s are')+' due for review. Open Better Me to revise.';
      const reg=await getRegistration().catch(()=>null);
      if(reg)await reg.showNotification('Better Me · Study reminder',{body,tag:'better-me-review',icon:new URL('./better-me-logo.png',win.location.href).href,data:{url:new URL('./#notes',win.location.href).href}});
      else {const notification=new win.Notification('Better Me · Study reminder',{body,tag:'better-me-review'});notification.onclick=()=>{win.focus();win.location.hash='notes';notification.close()}}
      const next={};for(const n of due)next[n.id]=n.review.due;
      if(!writePref(sentKey,next))throw Error('Unable to remember sent reminders');
      notifyStatus.textContent='Browser reminder sent. Keep the app open for scheduled checks.';
    }catch{notifyStatus.textContent='Browser reminders unavailable on this device. Due notes are still shown in the app.';writePref(prefKey,false);reviewUI()}
    finally{notifying=false}
  }
  notifyButton.onclick=async()=>{
    if(readPref(prefKey,false)){writePref(prefKey,false);notifyStatus.textContent='Browser reminders disabled on this device.';reviewUI();return}
    if(!win.isSecureContext||!win.Notification){notifyStatus.textContent='This browser does not support notifications here. Use HTTPS in a supported browser.';return}
    try{
      const permission=await win.Notification.requestPermission();
      if(permission!=='granted'){notifyStatus.textContent='Notifications not allowed. You can change the permission in browser settings.';return}
      if(!writePref(prefKey,true))throw Error('Cannot save preference');
      notifyStatus.textContent='Enabled on this device. Keep the app open for scheduled checks.';reviewUI();await checkReminder();
    }catch{notifyStatus.textContent='Could not enable browser reminders.'}
  };
  reviewStart.onclick=()=>reviewChange('start');reviewStop.onclick=()=>reviewChange('stop');
  for(const b of ratings.querySelectorAll('[data-review-rating]'))b.onclick=()=>reviewChange(b.dataset.reviewRating);
  dueOnly.onchange=()=>drawList();
  win.setInterval(()=>{reviewUI();checkReminder();if(dueOnly.checked)drawList()},60000);
  doc.addEventListener('visibilitychange',()=>{if(!doc.hidden){reviewUI();checkReminder();if(dueOnly.checked)drawList()}});
  const current=()=>get().find(n=>n.id===selected&&!n.deleted);
  function tell(s){message.textContent=s}
  function options(select,values,label){
    const previous=select.value,unique=new Map();
    for(const v of values)if(v&&!unique.has(v.toLowerCase()))unique.set(v.toLowerCase(),v);
    const sorted=[...unique.values()].sort((a,b)=>a.localeCompare(b));
    select.replaceChildren();
    const first=doc.createElement('option');first.value='';first.textContent=label;select.append(first);
    for(const value of sorted){const el=doc.createElement('option');el.value=value;el.textContent=value;select.append(el)}
    select.value=sorted.find(v=>v.toLowerCase()===previous.toLowerCase())||'';
    return sorted;
  }
  const folderNav=$('notes-folder-nav'),tagNav=$('notes-tag-nav'),breadcrumbs=$('notes-breadcrumb'),metaTags=$('notes-meta-tags');
  const viewButtons=[...root.querySelectorAll('[data-notes-view]')];
  function mobileEditor(open){root.classList.toggle('notes-mobile-edit',open)}
  function focusMode(open){
    root.classList.toggle('notes-focus',open);doc.body.classList.toggle('notes-focus-active',open);
    $('notes-focus').setAttribute('aria-pressed',String(open));$('notes-focus').textContent=open?'Exit focus':'Focus';
    if(open){mobileEditor(true);editor.focus()}
  }
  $('notes-focus').onclick=()=>focusMode(!root.classList.contains('notes-focus'));
  $('notes-back').onclick=()=>{focusMode(false);mobileEditor(false)};
  doc.addEventListener('keydown',e=>{if(e.key==='Escape'){focusMode(false);for(const d of root.querySelectorAll('.notes-pop[open]'))d.open=false}});
  doc.addEventListener('click',e=>{for(const d of root.querySelectorAll('.notes-pop[open]'))if(!d.contains(e.target))d.open=false});
  for(const b of viewButtons)b.onclick=()=>{
    resetFilters();const view=b.dataset.notesView;if(view==='due')dueOnly.checked=true;else viewFilter.value=view;
    mobileEditor(false);drawList();
  };
  dueLabel.onclick=()=>{resetFilters();dueOnly.checked=true;mobileEditor(false);drawList()};
  function navChoices(container,values,select,prefix){
    container.replaceChildren();
    for(const value of values){
      const b=doc.createElement('button');b.type='button';b.textContent=prefix+value;
      b.setAttribute('aria-pressed',String(select.value.toLowerCase()===value.toLowerCase()));
      b.onclick=()=>{select.value=select.value===value?'':value;mobileEditor(false);drawList()};container.append(b);
    }
    if(!values.length){const hint=doc.createElement('small');hint.textContent='None yet';container.append(hint)}
  }
  function organizationUI(){
    const n=current();
    folderInput.value=n?.folder||'';tagInput.value=(n?.tags||[]).join(', ');
    pinButton.textContent=n?.pinned?'Unpin note':'Pin note';
    pinButton.setAttribute('aria-pressed',String(!!n?.pinned));
    inboxButton.textContent=n?.inbox?'Remove from inbox':'Move to inbox';
    inboxButton.setAttribute('aria-pressed',String(!!n?.inbox));
    breadcrumbs.textContent=n?.folder||(n?.inbox?'Inbox':'Unfiled');metaTags.replaceChildren();for(const t of n?.tags||[]){const chip=doc.createElement('span');chip.className='notes-tag-chip';chip.textContent='#'+t;metaTags.append(chip)}
  }
  function updateOrganization(patch){
    const n=current();if(!n)return;
    const next={...n,...patch,updatedAt:new Date(Math.max(Date.now(),Date.parse(n.updatedAt)+1)).toISOString()};
    commit(next);organizationUI();
  }
  folderInput.onchange=()=>updateOrganization({folder:folderInput.value,inbox:folderInput.value.trim()?false:!!current()?.inbox});
  tagInput.onchange=()=>updateOrganization({tags:tagInput.value.split(',').map(s=>s.trim()).filter(Boolean)});
  pinButton.onclick=()=>updateOrganization({pinned:!current()?.pinned});
  inboxButton.onclick=()=>{const n=current();if(n)updateOrganization(n.inbox?{inbox:false}:{inbox:true,folder:''})};
  for(const control of [folderFilter,tagFilter,viewFilter])control.onchange=drawList;
  function resetFilters(){search.value='';folderFilter.value='';tagFilter.value='';viewFilter.value='all';dueOnly.checked=false}
  $('notes-clear-filters').onclick=()=>{resetFilters();drawList()};
  function newId(){return globalThis.crypto?.randomUUID?.()||('note-'+Date.now()+'-'+Math.random().toString(36).slice(2))}
  let pendingCapture=null;
  captureButton.onclick=()=>{
    const value=capture.value;
    try{
      const n=captureNote(value,pendingCapture?.value===value?pendingCapture.id:newId());
      pendingCapture={id:n.id,value};
      const all=clean([...get().filter(x=>x.id!==n.id),n]);
      const ok=set(all);
      if(!ok){captureStatus.textContent='Not saved permanently. Your text is retained; export a backup.';drawList();return}
      pendingCapture=null;capture.value='';captureStatus.textContent='Captured to Inbox.';$('notes-capture-pop').open=false;resetFilters();viewFilter.value='inbox';selected=n.id;rendered=null;mobileEditor(true);render();
    }catch(e){captureStatus.textContent=e.message}
  };
  capture.addEventListener('keydown',e=>{if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)){e.preventDefault();captureButton.click()}});
  function drawList(){
    const q=search.value.trim();
    const all=get().filter(n=>!n.deleted);
    const folders=options(folderFilter,all.map(n=>n.folder),'All folders');
    const allTags=options(tagFilter,all.flatMap(n=>n.tags||[]),'All tags');
    navChoices(folderNav,folders,folderFilter,'▱ ');navChoices(tagNav,allTags,tagFilter,'#');
    for(const b of viewButtons){const v=b.dataset.notesView;b.setAttribute('aria-pressed',String(v==='due'?dueOnly.checked:!dueOnly.checked&&viewFilter.value===v));}
    folderList.replaceChildren();
    for(const name of folders){const option=doc.createElement('option');option.value=name;folderList.append(option)}
    const visible=filterNotes(all,{query:q,folder:folderFilter.value,tag:tagFilter.value,view:viewFilter.value,due:dueOnly.checked});
    countLabel.textContent=visible.length+' / '+all.length+' notes · '+all.filter(n=>n.inbox).length+' in inbox';
    list.replaceChildren();
    for(const n of visible){
      const b=doc.createElement('button');b.type='button';b.className='note-item';b.setAttribute('aria-pressed',String(n.id===selected));
      const name=doc.createElement('strong');name.textContent=(n.pinned?'📌 ':'')+(n.title.trim()||'Untitled note');
      const date=doc.createElement('small');date.textContent=new Date(n.updatedAt).toLocaleString();
      const preview=doc.createElement('small');preview.textContent=plain(n.body).trim().slice(0,100)||'Empty note';
      b.append(name,date,preview);
      const labels=[n.inbox?'Inbox':'',n.folder||'',...(n.tags||[]).map(t=>'#'+t)].filter(Boolean);
      if(labels.length){const meta=doc.createElement('small');meta.className='note-labels';meta.textContent=labels.join(' · ');b.append(meta)}
      if(n.review){const review=doc.createElement('small');review.textContent=Date.parse(n.review.due)<=Date.now()?'Review due':'Review '+new Date(n.review.due).toLocaleDateString();b.append(review)}
      b.onclick=()=>{selected=n.id;range=null;mobileEditor(true);$('notes-properties-pop').open=false;$('notes-review-pop').open=false;render();tell('')};list.append(b);
    }
    if(!visible.length){const p=doc.createElement('small');p.textContent=q||folderFilter.value||tagFilter.value||viewFilter.value!=='all'?'No matching notes.':dueOnly.checked?'No reviews due.':'No notes yet.';list.append(p)}
  }
  function render(){
    const n=current();panel.hidden=!n;empty.hidden=!!n;
    if(n){
      const signature=JSON.stringify(n);
      if(rendered!==signature){title.value=n.title;toDOM(editor,n.body);rendered=signature;range=null;organizationUI();updateToolbar(null)}
    }else{selected=null;rendered=null;range=null;title.value='';editor.replaceChildren();organizationUI();updateToolbar(null)}
    drawList();reviewUI();checkReminder();
  }
  function commit(next){
    try{
      const all=clean([...get().filter(n=>n.id!==next.id),next]);
      const ok=set(all);
      rendered=JSON.stringify(all.find(n=>n.id===next.id));
      drawList();reviewUI();checkReminder();tell(ok?'Saved on this device. See cloud sync status above.':'Not saved permanently — export a JSON backup before closing.');
      return true;
    }catch(e){tell(e.message);return false}
  }
  function change(){
    const n=current();if(!n)return;
    try{
      const body=fromDOM(editor);
      if(n.title===title.value&&JSON.stringify(n.body)===JSON.stringify(body))return;
      if(commit({...n,title:title.value,body,updatedAt:new Date(Math.max(Date.now(),Date.parse(n.updatedAt)+1)).toISOString()}))return;
    }catch(e){tell(e.message)}
    // Do not leave unsaved content looking as though it was saved.
    rendered=null;render();tell('Edit not saved: notebook or formatting limit reached. Split long notes into smaller ones.');
  }
  $('note-new').onclick=()=>{
    const now=new Date().toISOString(),id=newId(),folder=folderFilter.value;
    if(commit({id,title:'',body:[],createdAt:now,updatedAt:now,deleted:false,...(folder?{folder}:{})})){selected=id;rendered=null;resetFilters();mobileEditor(true);render();title.focus()}
  };
  $('note-delete').onclick=()=>{
    const n=current();if(!n||!root.ownerDocument.defaultView.confirm('Delete this note from this device and synced copies?'))return;
    if(commit({...n,deleted:true,title:'',body:[],updatedAt:new Date(Math.max(Date.now(),Date.parse(n.updatedAt)+1)).toISOString()})){selected=null;focusMode(false);mobileEditor(false);$('notes-properties-pop').open=false;render();tell('Note deleted locally. Cloud sync will include the deletion.')}
  };
  let continuingTask=null;
  search.oninput=drawList;title.oninput=change;
  editor.oninput=e=>{
    if(e.inputType==='insertParagraph'&&continuingTask){
      const item=activeListItem();
      if(item&&item!==continuingTask)setTask(item,false);
    }
    continuingTask=null;change();
  };
  editor.addEventListener('change',e=>{
    if(e.target.matches?.('input[data-note-check]')){
      e.target.toggleAttribute('checked',e.target.checked);change();remember();
    }
  });
  function remember(){
    const s=doc.getSelection();
    if(s?.rangeCount&&editor.contains(s.anchorNode)&&editor.contains(s.focusNode)){range=s.getRangeAt(0).cloneRange();updateToolbar(s)}
  }
  editor.addEventListener('keyup',remember);editor.addEventListener('mouseup',remember);editor.addEventListener('input',remember);
  doc.addEventListener('selectionchange',remember);
  function restoreSelection(){
    const saved=range;
    editor.focus();const s=doc.getSelection();
    if(saved&&editor.contains(saved.startContainer)&&editor.contains(saved.endContainer)){s.removeAllRanges();s.addRange(saved)}
    else{const r=doc.createRange();r.selectNodeContents(editor);r.collapse(false);s.removeAllRanges();s.addRange(r)}
    return s;
  }
  function activeListItem(sel=doc.getSelection()){
    const n=sel?.anchorNode,li=(n?.nodeType===1?n:n?.parentElement)?.closest('li');
    return li&&editor.contains(li)?li:null;
  }
  function updateToolbar(sel){
    const toggles=['bold','italic','underline','strikeThrough','insertOrderedList','insertUnorderedList'];
    for(const b of root.querySelectorAll('[data-note-command][aria-pressed]')){
      const cmd=b.dataset.noteCommand;let active=false;
      if(sel&&toggles.includes(cmd)){try{active=doc.queryCommandState(cmd)}catch{}}
      b.setAttribute('aria-pressed',String(active));
    }
    const li=activeListItem(sel);
    $('note-checklist')?.setAttribute('aria-pressed',String(!!(li&&directCheckbox(li))));
    for(const b of root.querySelectorAll('[data-list-action="indent"],[data-list-action="outdent"]')){
      const enabled=!!li&&(b.dataset.listAction==='indent'?li.previousElementSibling?.tagName==='LI':li.parentElement?.parentElement?.tagName==='LI');
      b.setAttribute('aria-disabled',String(!enabled));
    }
    const label=$('notes-block-label');
    if(label){let cmd='';if(sel)try{cmd=String(doc.queryCommandValue('formatBlock')).toLowerCase()}catch{}label.textContent=({h2:'Heading 2',h3:'Heading 3',blockquote:'Quote',pre:'Code'})[cmd]||'Text'}
  }
  function setTask(item,checked){
    let check=directCheckbox(item);
    if(checked===null){check?.remove();delete item.dataset.noteTask;return}
    if(!check){check=makeCheckbox(doc,checked);item.prepend(check)}
    check.checked=checked;check.dataset.noteCheck='true';check.setAttribute('contenteditable','false');check.toggleAttribute('checked',checked);
    item.dataset.noteTask='true';
  }
  function focusListItem(item){
    editor.focus();const r=doc.createRange();r.setStart(item,directCheckbox(item)?1:0);r.collapse(true);
    const s=doc.getSelection();s.removeAllRanges();s.addRange(r);remember();
  }
  function toggleChecklist(){
    let s=restoreSelection(),item=activeListItem(s);
    if(!item){
      if(!doc.execCommand('insertUnorderedList',false,null))throw Error('List formatting is unavailable in this browser.');
      s=doc.getSelection();item=activeListItem(s);
    }
    if(!item){tell('Place the cursor on a list item first.');return}
    let items=[item];
    if(s.rangeCount&&!s.isCollapsed){
      const r=s.getRangeAt(0),selectedItems=Array.from(editor.querySelectorAll('li')).filter(li=>r.intersectsNode(li));
      items=selectedItems.filter(li=>!selectedItems.some(other=>other!==li&&li.contains(other)));
      if(!items.length)items=[item];
    }
    const remove=items.every(li=>!!directCheckbox(li));
    for(const li of items){if(remove)setTask(li,null);else if(!directCheckbox(li))setTask(li,false)}
    if(s.isCollapsed)focusListItem(item);change();remember();
  }
  function nestedList(item,tag){
    const existing=Array.from(item.children).findLast(el=>el.tagName===tag);
    if(existing)return existing;
    const list=doc.createElement(tag);item.append(list);return list;
  }
  function changeIndent(action){
    restoreSelection();const item=activeListItem();
    if(!item){tell('Place the cursor in a list item first.');return false}
    const list=item.parentElement;
    if(!['UL','OL'].includes(list.tagName))return false;
    if(action==='indent'){
      const previous=item.previousElementSibling;
      if(previous?.tagName!=='LI'){tell('The first item cannot be indented further.');return false}
      let depth=0;for(let p=list;p&&p!==editor;p=p.parentElement)if(['UL','OL'].includes(p.tagName))depth++;
      if(depth>=12){tell('Maximum list nesting reached.');return false}
      nestedList(previous,list.tagName).append(item);
    }else{
      const parent=list.parentElement;
      if(parent?.tagName!=='LI'){tell('This item is already at the top list level.');return false}
      // Following siblings stay underneath the moved item, keeping document order.
      const following=[];for(let n=item.nextElementSibling;n;n=n.nextElementSibling)if(n.tagName==='LI')following.push(n);
      if(following.length)nestedList(item,list.tagName).append(...following);
      parent.after(item);if(!list.querySelector(':scope > li'))list.remove();
    }
    focusListItem(item);change();remember();return true;
  }
  for(const b of root.querySelectorAll('[data-list-action]')){
    b.addEventListener('mousedown',e=>e.preventDefault());
    b.addEventListener('click',()=>{
      if(!current())return;
      try{if(b.dataset.listAction==='checklist')toggleChecklist();else changeIndent(b.dataset.listAction)}catch(e){tell(e.message)}
    });
  }
  function selectedLink(s){
    const node=s?.anchorNode;
    const a=(node?.nodeType===1?node:node?.parentElement)?.closest('a');
    return a&&editor.contains(a)?a:null;
  }
  function insertLink(href,label){
    const s=doc.getSelection();
    if(s&&!s.isCollapsed)return doc.execCommand('createLink',false,href);
    const a=doc.createElement('a');a.setAttribute('href',href);a.target='_blank';a.rel='noopener noreferrer';a.textContent=label||href;
    return doc.execCommand('insertHTML',false,a.outerHTML+'&#160;');
  }
  function openLink(a){
    const href=safeHref(a?.getAttribute('href'));
    if(href)doc.defaultView.open(href,'_blank','noopener,noreferrer');
    else tell('Place the cursor inside a link first.');
  }
  editor.addEventListener('click',e=>{
    const a=e.target.closest?.('a');
    if(!a||!editor.contains(a))return;
    e.preventDefault();
    if(e.ctrlKey||e.metaKey)openLink(a);
  });
  for(const b of root.querySelectorAll('[data-note-command]')){
    b.addEventListener('mousedown',e=>e.preventDefault());
    b.onclick=()=>{
      if(!current())return;
      const s=restoreSelection();
      if(b.closest('#notes-block-pop,#notes-link-pop'))b.closest('details').open=false;
      if(b.dataset.noteCommand==='openLink'){openLink(selectedLink(s));return}
      if(b.dataset.noteCommand==='createLink'){
        const existing=selectedLink(s),previous=existing?.getAttribute('href')||'';
        const value=doc.defaultView.prompt('Enter a website URL (https:// or http://)',previous);
        if(value===null)return;
        const href=safeHref(value);
        if(!href){tell('Enter a valid HTTP or HTTPS website URL.');return}
        restoreSelection();
        try{
          if(existing&&editor.contains(existing)&&doc.getSelection().isCollapsed){existing.setAttribute('href',href);existing.target='_blank';existing.rel='noopener noreferrer';}
          else if(!insertLink(href,value.trim())){tell('Link formatting is not supported by this browser.');return}
          change();remember();
        }catch{tell('Could not insert the link.')}
        return;
      }
      if(b.dataset.noteCommand==='unlink'){
        const existing=selectedLink(s);
        if(existing&&s.isCollapsed){const r=doc.createRange();r.selectNodeContents(existing);s.removeAllRanges();s.addRange(r);}
      }
      try{doc.execCommand('styleWithCSS',false,b.dataset.noteCommand==='hiliteColor');const ok=doc.execCommand(b.dataset.noteCommand,false,b.dataset.noteValue||null);if(!ok){tell('Formatting is not supported by this browser.');return}change();remember()}catch{tell('Formatting is not supported by this browser.')}
    };
  }
  function activeCell(){
    const sel=doc.getSelection(),n=sel?.anchorNode;
    const cell=(n?.nodeType===1?n:n?.parentElement)?.closest('td,th');
    return cell&&editor.contains(cell)?cell:null;
  }
  function selectCell(cell,atEnd=false){
    editor.focus();const r=doc.createRange();r.selectNodeContents(cell);r.collapse(!atEnd);
    const sel=doc.getSelection();sel.removeAllRanges();sel.addRange(r);remember();
  }
  function newCell(row,index=-1,header=false){
    const cell=doc.createElement(header?'th':'td');cell.append(doc.createElement('br'));
    const before=index>=0?row.cells[index]:null;row.insertBefore(cell,before||null);return cell;
  }
  function afterTable(table){
    const p=doc.createElement('p');p.append(doc.createElement('br'));table.after(p);selectCell(p);return p;
  }
  function insertStructuredContent(body,hasTable=false){
    const cell=activeCell();
    // Never nest tables or overwrite existing cells when pasting a copied table.
    if(cell&&hasTable)afterTable(cell.closest('table'));
    const container=doc.createElement('div');toDOM(container,body);
    // A trailing editable paragraph makes it easy to continue typing after a table.
    const tail=doc.createElement('p');tail.append(doc.createElement('br'));container.append(tail);
    if(!doc.execCommand('insertHTML',false,container.innerHTML))throw Error('Formatted insertion is unavailable in this browser.');
    change();remember();
  }
  function tableAction(action){
    if(!current())return;
    restoreSelection();
    if(action==='insert'){
      const input=win.prompt('Table size (rows x columns, e.g. 3 x 3)','3 x 3');
      if(input===null)return;
      const match=input.trim().match(/^(\d+)\s*[x×,]\s*(\d+)$/i);
      if(!match){tell('Enter rows x columns, e.g. 3 x 3.');return}
      const rows=Number(match[1]),cols=Number(match[2]);checkTableSize(rows,cols);
      restoreSelection();
      insertStructuredContent([tableBody(Array.from({length:rows},(_,r)=>Array.from({length:cols},()=>blankCell(r===0?'th':'td'))))],true);
      return;
    }
    const cell=activeCell();
    if(!cell){tell('Place the cursor inside a table cell first.');return}
    const table=cell.closest('table'),row=cell.parentElement,r=row.rowIndex,c=cell.cellIndex,rows=table.rows.length,cols=row.cells.length;
    if(action==='row-before'||action==='row-after'){
      checkTableSize(rows+1,cols);
      const next=table.insertRow(r+(action==='row-after'?1:0));
      for(let i=0;i<cols;i++)newCell(next);
      selectCell(next.cells[c]);
    }else if(action==='column-before'||action==='column-after'){
      checkTableSize(rows,cols+1);
      const index=c+(action==='column-after'?1:0);
      for(const tr of table.rows)newCell(tr,index,Array.from(tr.cells).every(td=>td.tagName==='TH'));
      selectCell(row.cells[index]);
    }else if(action==='header'){
      const header=Array.from(row.cells).some(td=>td.tagName!=='TH');
      for(const td of Array.from(row.cells)){
        const replacement=doc.createElement(header?'th':'td');
        replacement.append(...td.childNodes);td.replaceWith(replacement);
      }
      selectCell(row.cells[c]);
    }else if(action==='delete-table'||action==='delete-row'||action==='delete-column'){
      if(!win.confirm(action==='delete-table'?'Delete this table?':action==='delete-row'?'Delete this row and its contents?':'Delete this column and its contents?'))return;
      if(action==='delete-table'||(action==='delete-row'&&rows===1)||(action==='delete-column'&&cols===1)){
        const p=afterTable(table);table.remove();selectCell(p);
      }else if(action==='delete-row'){
        table.deleteRow(r);selectCell(table.rows[Math.min(r,rows-2)].cells[c]);
      }else{
        for(const tr of table.rows)tr.deleteCell(c);
        selectCell(row.cells[Math.min(c,cols-2)]);
      }
    }
    change();remember();
  }
  for(const b of root.querySelectorAll('[data-table-action]')){
    b.addEventListener('mousedown',e=>e.preventDefault());
    b.addEventListener('click',()=>{
      b.closest('details').open=false;
      try{tableAction(b.dataset.tableAction)}catch(e){tell(e.message)}
    });
  }
  editor.addEventListener('keydown',e=>{
    if(e.ctrlKey||e.altKey||e.metaKey||e.target.matches?.('input[data-note-check]'))return;
    if(e.key==='Enter'&&!e.shiftKey){
      const item=activeListItem();
      continuingTask=item&&directCheckbox(item)?item:null;
      if(continuingTask&&!item.textContent.trim()&&!item.querySelector('ul,ol,table')){
        setTask(item,null);continuingTask=null;change();
      }
      return;
    }
    if(e.key!=='Tab')return;
    const cell=activeCell();
    if(!cell){
      const item=activeListItem();
      if(item&&doc.getSelection().isCollapsed){
        const action=e.shiftKey?'outdent':'indent';
        if((action==='indent'&&item.previousElementSibling?.tagName==='LI')||(action==='outdent'&&item.parentElement?.parentElement?.tagName==='LI')){
          e.preventDefault();try{changeIndent(action)}catch(err){tell(err.message)}
        }
      }
      return;
    }
    const table=cell.closest('table'),cells=Array.from(table.rows).flatMap(r=>Array.from(r.cells)),index=cells.indexOf(cell),next=cells[index+(e.shiftKey?-1:1)];
    if(next){e.preventDefault();selectCell(next)}
    else if(!e.shiftKey){e.preventDefault();try{tableAction('row-after')}catch{selectCell(afterTable(table));change()}}
  });
  editor.addEventListener('paste',e=>{
    e.preventDefault();const text=e.clipboardData?.getData('text/plain')||'',html=e.clipboardData?.getData('text/html')||'';
    if(text.length>MAX_BODY||html.length>MAX_BODY*10){tell('Paste is too large. Split it into smaller notes.');return}
    try{
      const structured=clipboardStructured(doc,html,text);
      if(structured){insertStructuredContent(structured.body,structured.hasTable);return}
      const href=safeHref(text);
      if(href){if(!insertLink(href,text.trim()))doc.execCommand('insertText',false,text)}
      else doc.execCommand('insertText',false,text);
      change();remember();
    }catch(err){tell(err.message||'Paste failed. Try a smaller selection.')}
  });
  editor.addEventListener('drop',e=>e.preventDefault());
  render();return {render,leave:()=>{focusMode(false);for(const d of root.querySelectorAll('.notes-pop[open]'))d.open=false}};
}
const api={clean,cleanBody,conflicts,merge,plain,mount,safeHref,scheduleReview,dueNotes,filterNotes,captureNote,textTable,clipboardTable,textLists,clipboardStructured,fromDOM,toDOM};
if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.BetterMeNotes=api;
})(globalThis);
