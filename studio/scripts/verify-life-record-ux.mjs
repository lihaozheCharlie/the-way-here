import { chromium, expect } from '@playwright/test';
import { createRequire } from 'node:module';
import { writeFile, rm, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const studio=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'), web=path.join(studio,'apps/web');
const require=createRequire(path.join(web,'package.json')), {createServer}=await import(require.resolve('vite'));
const name=`.life-ux-${process.pid}`, fixture=path.join(web,name+'.tsx'), html=path.join(web,name+'.html');
const captures=path.join(studio,'.impeccable/review/life-record-ux');
let browser,server;
try {
  await mkdir(captures,{recursive:true});
  await writeFile(fixture,`import React from 'react';import {createRoot} from 'react-dom/client';import {MemoryRouter,Routes,Route,NavLink} from 'react-router-dom';import {OrganizedSources} from './src/features/sources/Sources';
${['theme-tokens','base','form-controls','features','archive-foundation','refinements','archive-theme','sources-redesign','desktop','desktop-redesign'].map(x=>`import './src/styles/${x}.css';`).join('\n')}
import './src/shared/document.css';import './src/styles/source-navigation.css';
createRoot(document.getElementById('root')).render(<MemoryRouter initialEntries={['/sources']}><div className="desktop-shell"><header className="desktop-titlebar"><span className="desktop-window-title">生活记录 · 演示空间</span></header><aside className="desktop-sidebar"><div className="desktop-identity">The Way Here</div><nav className="desktop-navigation"><div className="desktop-nav-row"><NavLink to="/questions">值得聊聊</NavLink></div><div className="desktop-nav-row"><NavLink to="/sources">生活记录</NavLink></div></nav></aside><main className="main-area"><div className="page-frame"><Routes><Route path="/sources" element={<OrganizedSources revision={0}/>}/><Route path="/questions" element={<section className="questions-page">值得聊聊</section>}/></Routes></div></main></div></MemoryRouter>);`);
  await writeFile(html,`<html lang="zh-CN"><meta charset="utf-8"><div id="root"></div><script type="module" src="/${name}.tsx"></script></html>`);
  server=await createServer({root:web,server:{host:'127.0.0.1',port:0,strictPort:false,open:false},logLevel:'error'});await server.listen();
  const port=server.httpServer.address().port,url=`http://127.0.0.1:${port}/${name}.html`;console.log(`Verification listener: ${port}`);
  browser=await chromium.launch({channel:'chrome',headless:true});const page=await browser.newPage({viewport:{width:1440,height:900}});await page.addInitScript(()=>localStorage.setItem('desktop.appearance','book'));
  page.setDefaultTimeout(10000);const errors=[],requests=[],actions=[];page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{window.agentRequests=[];window.addEventListener('open-context-agent',e=>window.agentRequests.push(e.detail));window.desktop={chooseSourceDirectory:async()=>'/anonymous/笔记'};});
  const make=(title,folder,date,channel)=>({id:folder+'/'+title,title,relativePath:`sources/${folder}/${title}.md`,modifiedAt:`${date}T00:00:00Z`,isSource:true,category:'sources',importChannel:channel,properties:{},tags:[],aliases:[],locations:[],sources:[],sections:[],outgoingLinks:[],incomingLinks:[],excerpt:'匿名摘要，正文有另一个搜索词。'});
  let records=[make('十月复盘','日记/2026','2026-10-10'),make('九月复盘','日记/2026','2026-09-20'),make('随手记','日记/2026','2026-10-09'),make('AI 问答','聊天记录','2026-10-01','chatgpt'),make('旅行照片','照片记忆','2026-10-02','photos'),make('消费回顾','消费账单','2026-10-03','alipay')];
  let roots=[{path:'日记',label:'日记'},{path:'聊天记录',label:'聊天记录'},{path:'照片记忆',label:'照片记忆'},{path:'消费账单',label:'消费账单'}];
  const children={'日记':[{path:'日记/2026',label:'2026'},{path:'日记/空目录',label:'空目录'}],'日记/2026':[{path:'日记/2026/深层',label:'深层'}]};
  const bodyOf=r=>r.title==='随手记'?'一篇没有小标题的匿名记录。':'## 为什么要写下来\n\n'+('这里是匿名正文，独特正文词用于验证全文搜索。\n\n').repeat(10)+'## 三个核心做法\n\n继续写下经历。\n\n### 先定义完成的样子\n\n'+('这是另一段长文。\n\n').repeat(10);
  const detail=r=>({...r,markdown:`# ${r.title}\n\n${bodyOf(r)}${r.title==='十月复盘'?'\n\n## 相关日记\n\n- [[related-diary|另一篇匿名日记]]\n\n## 关联\n\n- [[understanding|匿名关联理解]]':''}`,renderedMarkdown:bodyOf(r),relatedPages:[{id:'understanding',title:'匿名关联理解',category:'patterns',isSource:false},{id:'related-diary',title:'另一篇匿名日记',category:'sources',isSource:true}]});
  const batch=()=>({id:'pending-demo',channel:'files',createdAt:'2026-10-10T00:00:00Z',fileCount:2,files:records.filter(r=>/十月复盘|九月复盘/.test(r.title)).map(r=>({storedPath:r.relativePath,originalName:r.title+'.md',buildKind:'direct',buildStatus:'ready'}))});
  let empty=false,denyRename=false;
  await page.route('**/api/**',async route=>{
    const req=route.request(),u=new URL(req.url()),data=req.postDataJSON();requests.push({url:u.pathname,method:req.method(),data,query:u.search});let json={};
    if(u.pathname==='/api/vault')json={knowledgeBaseId:'demo'};
    else if(u.pathname==='/api/sources/folders'&&req.method()==='GET')json=empty?[]:u.searchParams.get('parent')?(children[u.searchParams.get('parent')]||[]):roots;
    else if(u.pathname==='/api/sources/folders'){const parent=data.folder.split('/').slice(0,-1).join('/');(children[parent]||=[]).push({path:data.folder,label:data.folder.split('/').at(-1)});json={path:data.folder};}
    else if(u.pathname==='/api/sources/folder-action'){actions.push(data);if(data.action==='rename'){const parent=data.folder.split('/').slice(0,-1).join('/'),next=parent+'/'+data.name;children[parent]=children[parent].map(n=>n.path===data.folder?{path:next,label:data.name}:n);json={path:next};}else {if(data.action==='trash'){const parent=data.folder.split('/').slice(0,-1).join('/');children[parent]=children[parent].filter(n=>n.path!==data.folder);}json={path:data.folder};}}
    else if(u.pathname==='/api/source-connections'&&req.method()==='POST'){empty=false;roots=[...roots,{path:'外部来源/new',label:'笔记',external:true,absolutePath:'/anonymous/笔记'}];json=[{id:'new',path:'/anonymous/笔记'}];}
    else if(u.pathname==='/api/source-connections')json=[];
    else if(u.pathname==='/api/source-connections/new'&&req.method()==='DELETE'){roots=roots.filter(n=>n.path!=='外部来源/new');json={ok:true};}
    else if(u.pathname==='/api/pages')json=empty?[]:records;
    else if(u.pathname==='/api/search')json=records.filter(r=>`${r.title} ${bodyOf(r)}`.includes(u.searchParams.get('q')));
    else if(u.pathname==='/api/imports')json=empty?[]:[batch()];
    else if(u.pathname==='/api/pages/rename'){
      if(denyRename){await route.fulfill({status:409,json:{error:'文件已在别处更新，请刷新后重试'}});return;}
      const old=records.find(r=>r.id===data.pageId),folder=old.id.split('/').slice(0,-1).join('/'),renamed=make(data.fileName,folder,'2026-10-10');records=records.map(r=>r===old?renamed:r);json=detail(renamed);
    }else if(u.pathname==='/api/sources'&&req.method()==='POST'){const r=make(data.title,data.folder,'2026-10-10');records.push(r);json=detail(r);}
    else if(u.pathname==='/api/sources/file'){records=records.filter(r=>r.id!==data.pageId);json={ok:true};}
    else if(u.pathname.startsWith('/api/pages/')){const r=records.find(r=>r.id===decodeURIComponent(u.pathname.slice('/api/pages/'.length)));json=req.method()==='GET'?detail(r||records[0]):{ok:true,modifiedAt:'2026-10-10T01:00:00Z'};}
    await route.fulfill({json});
  });
  await page.goto(url);const tree=page.getByRole('tree',{name:'文件夹树'}),node=p=>tree.locator(`[data-folder="${p}"]`),rows=page.locator('.source-file-row');
  const folderToggle=page.locator('.source-folder-shell .pane-shelf-toggle');
  const fileToggle=page.locator('.source-file-shell .pane-shelf-toggle');
  const outlineToggle=page.locator('.record-document-toolbar .record-outline-control');
  const nav=page.locator('.document-navigation-host');
  async function openBrowsers() {
    await folderToggle.click();
    await fileToggle.click();
  }
  await expect(folderToggle).toHaveAttribute('aria-expanded','true');
  await expect(fileToggle).toHaveAttribute('aria-expanded','true');
  await expect(nav).toHaveCSS('width','36px');
  await folderToggle.click();
  await page.reload();
  await expect(folderToggle).toHaveAttribute('aria-expanded','false');
  await expect(fileToggle).toHaveAttribute('aria-expanded','true');
  await folderToggle.click();
  const chromeStyle=()=>page.evaluate(()=>Object.fromEntries(['.desktop-shell','.desktop-titlebar','.desktop-sidebar','.desktop-nav-row > a.active','.main-area'].map(selector=>{const el=document.querySelector(selector),s=getComputedStyle(el);return [selector,{background:s.backgroundColor,color:s.color,width:selector==='.desktop-sidebar'?s.width:undefined,padding:s.padding,height:selector.includes('active')?s.height:undefined,borderRadius:s.borderRadius,fontWeight:s.fontWeight}]})));
  await expect(rows).toHaveCount(6);const recordChrome=await chromeStyle();for(let i=0;i<2;i++){await page.getByRole('link',{name:'值得聊聊',exact:true}).click();expect(await chromeStyle()).toEqual(recordChrome);await page.getByRole('link',{name:'生活记录',exact:true}).click();await expect(rows).toHaveCount(6);expect(await chromeStyle()).toEqual(recordChrome);}
  await expect(rows).toHaveCount(6);await expect(page.getByRole('button',{name:'新建记录',exact:true})).toBeDisabled();await expect(page.getByRole('button',{name:'新建文件夹',exact:true})).toBeDisabled();
  expect(await page.locator('.source-type-filter button').allTextContents()).toEqual(['全部','笔记','AI 对话','照片','账单','待构建 2']);
  await page.getByRole('button',{name:'AI 对话',exact:true}).click();await expect(rows).toHaveCount(1);await expect(rows).toContainText('AI 问答');
  await page.getByRole('button',{name:'照片',exact:true}).click();await expect(rows).toHaveCount(1);await expect(rows).toContainText('旅行照片');
  await page.getByRole('button',{name:'账单',exact:true}).click();await expect(rows).toHaveCount(1);await expect(rows).toContainText('消费回顾');
  await page.getByRole('button',{name:'笔记',exact:true}).click();await expect(rows).toHaveCount(3);
  await page.getByRole('button',{name:'全部',exact:true}).click();await expect(rows).toHaveCount(6);await expect(page.getByRole('button',{name:'全部',exact:true})).toHaveAttribute('aria-pressed','true');
  const search=page.getByRole('textbox',{name:'搜索生活记录标题或内容'});await search.fill('独特正文词');await expect(rows).toHaveCount(5);expect(requests.some(r=>r.url==='/api/search'&&r.query.includes('sources=true'))).toBe(true);await search.fill('没有任何匹配');await expect(rows).toHaveCount(0);await expect(page.getByText('没有匹配的记录')).toBeVisible();await search.fill('');
  console.log('check folders');await node('日记').click();await expect(rows).toHaveCount(0);await expect(page.getByText('这个文件夹里还没有文件')).toBeVisible();await node('日记/2026').click();await expect(rows).toHaveCount(3);
  const options=page.getByRole('button',{name:'筛选与排序',exact:true});await options.click();await page.getByRole('menuitemradio',{name:'最早在前',exact:true}).click();await expect(rows.first()).toContainText('九月复盘');await options.click();await page.getByRole('menuitemradio',{name:'最新在前',exact:true}).click();await expect(rows.first()).toContainText('十月复盘');
  await options.click();await page.getByRole('menuitemradio',{name:/2026 年 9 月/}).click();await expect(rows).toHaveCount(1);await expect(rows).toContainText('九月复盘');await node('日记/空目录').click();await options.click();await expect(page.getByRole('menuitemradio',{name:/全部月份/})).toHaveAttribute('aria-checked','true');await page.keyboard.press('Escape');await node('日记/2026').click();
  await options.click();await page.getByRole('menuitem',{name:'批量选择…'}).click();await expect(page.locator('.source-batch-check input')).toHaveCount(2);await expect(page.locator('.source-batch-check input').first()).toBeChecked();await page.locator('.source-batch-check input').first().uncheck();await expect(page.getByRole('button',{name:'构建这份记录',exact:true})).toBeEnabled();await page.locator('.source-batch-check input').first().check();await page.getByRole('button',{name:'批量构建 2 份',exact:true}).click();expect(await page.evaluate(()=>window.agentRequests.at(-1).sourceContext.storedPaths.length)).toBe(2);
  await page.getByRole('button',{name:'全部',exact:true}).click();
  console.log('check imports');for(const label of ['聊天记录','消费账单','照片']){
    await page.getByRole('button',{name:'导入资料',exact:true}).click();await expect(page.getByRole('dialog')).toBeVisible();await expect(page.getByRole('menu',{name:'导入资料'})).toHaveCount(0);await page.locator('.import-type-grid > button').filter({hasText:label}).click();await expect(page.locator('.import-type-grid > button.active')).toContainText(label);
    const zone=await page.locator('.import-material-zone').boundingBox(),nudge=await page.locator('.import-folder-nudge').boundingBox();expect(Math.round(nudge.y-zone.y-zone.height)).toBe(16);await expect(page.locator('.import-folder-nudge p')).toHaveCount(0);await expect(page.locator('.import-folder-nudge').getByRole('button',{name:'打开文件夹…'})).toBeVisible();await page.screenshot({path:path.join(captures,'import-'+label+'.png'),animations:'disabled'});await page.getByRole('button',{name:'关闭记录导入窗口'}).click();
  }
  await page.getByRole('button',{name:'导入资料',exact:true}).click();await page.keyboard.press('Escape');await expect(page.getByRole('dialog')).toHaveCount(0);
  console.log('check folder actions');await node('日记/2026').click({button:'right'});await page.getByRole('menuitem',{name:'新建子文件夹',exact:true}).click();await page.getByRole('textbox',{name:'新文件夹名称'}).press('Escape');await page.getByRole('button',{name:'新建文件夹',exact:true}).click();let input=page.getByRole('textbox',{name:'新文件夹名称'});await input.fill('取消创建');await input.press('Escape');await expect(node('日记/2026/取消创建')).toHaveCount(0);
  await page.getByRole('button',{name:'新建文件夹',exact:true}).click();input=page.getByRole('textbox',{name:'新文件夹名称'});await input.fill('新文件夹');await input.press('Enter');await expect(node('日记/2026/新文件夹')).toHaveAttribute('aria-selected','true');expect(requests.findLast(r=>r.url==='/api/sources/folders'&&r.method==='POST').data.knowledgeBaseId).toBe('demo');
  await node('日记/2026/新文件夹').click({button:'right'});await page.getByRole('menuitem',{name:'重命名',exact:true}).click();input=page.getByRole('textbox',{name:'重命名文件夹'});await input.fill('改名文件夹');await input.press('Enter');await expect(node('日记/2026/改名文件夹')).toBeVisible();
  await node('日记/2026/改名文件夹').click({button:'right'});await page.getByRole('menuitem',{name:'在 Finder 中显示'}).click();expect(actions.at(-1).action).toBe('reveal');
  await node('日记/2026/改名文件夹').click({button:'right'});await page.getByRole('menuitem',{name:'移到废纸篓'}).click();const trashDialog=page.getByRole('alertdialog');await expect(trashDialog).toContainText('改名文件夹');await page.getByRole('button',{name:'取消',exact:true}).click();await expect(trashDialog).toHaveCount(0);await expect(node('日记/2026/改名文件夹')).toBeVisible();expect(actions.at(-1).action).toBe('reveal');
  await node('日记/2026/改名文件夹').click({button:'right'});await page.getByRole('menuitem',{name:'移到废纸篓'}).click();await page.getByRole('button',{name:'移到废纸篓',exact:true}).click();await expect(node('日记/2026/改名文件夹')).toHaveCount(0);expect(actions.at(-1)).toMatchObject({action:'trash',folder:'日记/2026/改名文件夹'});
  console.log('check file actions');await node('日记/2026').click();await page.getByRole('button',{name:'新建记录',exact:true}).click();input=page.getByRole('textbox',{name:'新建记录'});await input.fill('新建记录测试');await input.press('Enter');await expect(page.locator('[data-document-editor]')).toBeFocused();await page.keyboard.press('Escape');await expect(page.locator('[data-document-editor]')).toHaveCount(0);await expect(rows.filter({hasText:'新建记录测试'})).toBeVisible();
  // A newly created record's heading remains editable and renames the selected file.
  const title=page.locator('.record-document-title input');
  await title.fill('标题修改测试');await title.press('Enter');
  await expect(rows.filter({hasText:'标题修改测试.md'})).toBeVisible();
  await expect(rows.filter({hasText:'新建记录测试.md'})).toHaveCount(0);
  await expect(page.locator('.record-document-path')).toContainText('标题修改测试.md');
  await title.fill('取消这次修改');await title.press('Escape');await expect(title).toHaveValue('标题修改测试');
  await title.fill('');await title.press('Enter');await expect(page.getByRole('status')).toContainText('文件名不能为空');
  await title.fill('重试标题');denyRename=true;await title.press('Enter');await expect(page.getByRole('status')).toContainText('文件已在别处更新');await expect(title).toHaveValue('重试标题');
  denyRename=false;await title.fill('新建记录测试');await title.press('Tab');await expect(rows.filter({hasText:'新建记录测试.md'})).toBeVisible();
  const newRow=rows.filter({hasText:'新建记录测试'});await newRow.hover();await newRow.getByRole('button',{name:/更多文件操作/}).click();await page.getByRole('menuitem',{name:'重命名',exact:true}).click();input=page.getByRole('textbox',{name:'文件名',exact:true});await input.fill('改名记录');denyRename=true;await input.press('Enter');await expect(page.getByRole('alert')).toContainText('文件已在别处更新');denyRename=false;await input.press('Enter');await expect(rows.filter({hasText:'改名记录'})).toBeVisible();
  await rows.filter({hasText:'改名记录'}).hover();await rows.filter({hasText:'改名记录'}).getByRole('button',{name:/更多文件操作/}).click();await page.getByRole('menuitem',{name:'打开原始目录'}).click();await expect.poll(()=>requests.some(r=>r.url==='/api/files/reveal')).toBe(true);
  await rows.filter({hasText:'改名记录'}).getByRole('button',{name:/更多文件操作/}).click();await page.getByRole('menuitem',{name:'构建这篇文档'}).click();expect(await page.evaluate(()=>window.agentRequests.at(-1).sourceContext.storedPath)).toContain('改名记录');
  await rows.filter({hasText:'改名记录'}).getByRole('button',{name:/更多文件操作/}).click();await page.getByRole('menuitem',{name:'删除',exact:true}).click();await page.getByRole('button',{name:'取消',exact:true}).click();await expect(rows.filter({hasText:'改名记录'})).toBeVisible();
  await rows.filter({hasText:'改名记录'}).getByRole('button',{name:/更多文件操作/}).click();await page.getByRole('menuitem',{name:'删除',exact:true}).click();await page.getByRole('button',{name:'删除文件',exact:true}).click();await expect(rows.filter({hasText:'改名记录'})).toHaveCount(0);
  await rows.filter({hasText:'十月复盘'}).getByRole('button',{name:'十月复盘.md',exact:true}).click();
  const body=page.locator('.source-preview .editable-document-body');
  const card=page.locator('.document-outline-card');
  await expect(body).toBeVisible();
  await expect(nav).toHaveCSS('width','36px');
  await outlineToggle.click();
  await expect(card).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(card).toBeHidden();
  await folderToggle.click();
  await expect(page.locator('.source-folder-shell')).toHaveCSS('width','36px');
  await fileToggle.click();
  await expect(page.locator('.source-file-shell')).toHaveCSS('width','40px');
  await expect(nav).toHaveCSS('width','232px');
  await expect(page.locator('.outline-item')).toHaveCount(3);
  await page.screenshot({path:path.join(captures,'desktop.png'),animations:'disabled'});

  const readingBox=await body.boundingBox();
  await body.click();
  const editor=page.locator('[data-document-editor]');
  await expect(editor).toBeFocused();
  const editingBox=await editor.boundingBox();
  expect(editingBox.x).toBeCloseTo(readingBox.x);
  expect(editingBox.width).toBeCloseTo(readingBox.width);
  await expect(page.locator('.outline-item').filter({hasText:'相关日记'})).toHaveCount(1);
  await page.locator('.outline-item').filter({hasText:'三个核心做法'}).click();
  await expect(editor).toBeFocused();
  await page.keyboard.insertText('补充');
  await expect.poll(()=>requests.filter(r=>r.url.startsWith('/api/pages/')&&r.method==='PUT').length).toBeGreaterThan(0);
  await expect(page.locator('.record-document-header [role="status"]')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(body).toBeVisible();
  await page.mouse.move(20, 40);
  await outlineToggle.focus();
  await page.keyboard.press('Control+Shift+Backslash');
  await expect(nav).toHaveCSS('width','36px');
  await expect(card).toBeHidden();
  const beforePeek=await body.boundingBox();
  await page.locator('.document-tick').first().hover();
  await expect(card).toBeVisible();
  expect(await body.boundingBox()).toEqual(beforePeek);
  await page.screenshot({path:path.join(captures,'hover-preview.png'),animations:'disabled'});
  await card.getByRole('button',{name:'展开目录',exact:true}).click();
  await expect(nav).toHaveCSS('width','232px');
  await page.locator('.outline-item').filter({hasText:'三个核心做法'}).click();
  await expect.poll(()=>page.locator('.record-document-scroll').evaluate(n=>n.scrollTop)).toBeGreaterThan(100);
  await expect(page.locator('.record-document-header')).toBeInViewport();
  await expect(page.locator('.outline-item').filter({hasText:'三个核心做法'})).toHaveAttribute('aria-current','location');

  await fileToggle.click();
  await rows.filter({hasText:'随手记'}).getByRole('button',{name:'随手记.md',exact:true}).click();
  await expect(nav).toHaveCSS('width','0px');
  await expect(outlineToggle).toBeDisabled();
  await expect(page.getByText('输入 ## 添加小标题')).toHaveCount(0);
  await page.screenshot({path:path.join(captures,'no-headings.png'),animations:'disabled'});
  await folderToggle.click();
  await expect(nav).toHaveCSS('width','0px');
  await expect(outlineToggle).toBeDisabled();
  await folderToggle.click();
  await fileToggle.click();
  await expect(nav).toHaveCSS('width','0px');
  await body.click();
  await expect(editor).toBeFocused();
  await page.keyboard.press('Meta+End');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('## 新小标题');
  await expect(page.locator('.outline-item')).toHaveCount(1);
  await expect(page.getByText('输入 ## 添加小标题')).toHaveCount(0);
  await expect(outlineToggle).toBeEnabled();
  await page.keyboard.press('Escape');
  await openBrowsers();
  await expect(page.locator('.source-folder-shell')).toHaveCSS('width','212px');
  await expect(page.locator('.source-file-shell')).toHaveCSS('width','304px');
  await rows.filter({hasText:'十月复盘'}).getByRole('button',{name:'十月复盘.md',exact:true}).click();
  await expect(page.locator('.record-document-title input')).toHaveValue('十月复盘');
  await expect(nav).toHaveCSS('width','36px');
  await expect(page.locator('.document-navigation-tabs')).toHaveCount(0);await expect(page.getByRole('button',{name:'关联',exact:true})).toHaveCount(0);
  const checkReadingGeometry=async()=>{
    const [main, preview, reading, outline]=await page.evaluate(() =>
      ['.record-document-main', '.source-preview', '.editable-document-body', '.document-navigation-host'].map(selector => {
        const {x, width, height}=document.querySelector(selector).getBoundingClientRect();
        return {x, width, height};
      }));
    expect(Math.abs(reading.x+reading.width/2-main.x-main.width/2)).toBeLessThan(6);
    expect(Math.abs(outline.x+outline.width-preview.x-preview.width)).toBeLessThan(2);
    expect(Math.abs(outline.height-preview.height)).toBeLessThan(2);
    const gutter = Math.min(Math.max(64, Math.min(main.width * .09, 112)), main.width * .16);
    expect(Math.abs(reading.width - Math.min(760, main.width - 2 * gutter))).toBeLessThan(12);
  };
  const relatedCards=page.locator('.source-knowledge-connections');await expect(relatedCards).toBeVisible();const lastParagraph=await body.locator(':scope > :last-child').boundingBox(),summaryBox=await relatedCards.locator('summary').boundingBox();expect(summaryBox.y-lastParagraph.y-lastParagraph.height).toBeLessThanOrEqual(64);await expect(body).toHaveCSS('min-height','0px');await relatedCards.locator('summary').click();await expect(relatedCards.getByRole('link',{name:/匿名关联理解/})).toHaveAttribute('href','/page/understanding');await expect(relatedCards.getByRole('link',{name:/另一篇匿名日记/})).toHaveAttribute('href','/page/related-diary');await relatedCards.locator('summary').click();await expect(relatedCards.locator('nav')).toBeHidden();
  await checkReadingGeometry();await page.setViewportSize({width:1920,height:1080});await expect(nav).toHaveCSS('width','232px');await checkReadingGeometry();await page.screenshot({path:path.join(captures,'wide-expanded.png'),animations:'disabled'});
  await folderToggle.click();await fileToggle.click();
  await expect(page.locator('.source-file-shell')).toHaveCSS('width','40px');
  await checkReadingGeometry();
  await page.screenshot({path:path.join(captures,'wide-collapsed.png'),animations:'disabled'});
  await openBrowsers();
  await page.setViewportSize({width:1440,height:900});
  await expect(nav).toHaveCSS('width','36px');
  await checkReadingGeometry();
  await page.setViewportSize({width:900,height:780});
  await expect(nav).toHaveCSS('width','36px');
  await expect(folderToggle).toBeInViewport();
  await expect(fileToggle).toBeInViewport();
  await checkReadingGeometry();
  await page.setViewportSize({width:1440,height:900});
  await page.getByRole('button',{name:'打开文件夹…',exact:true}).click();await expect(node('外部来源/new')).toBeVisible();await node('外部来源/new').click({button:'right'});await expect(page.getByRole('menuitem',{name:'重命名',exact:true})).toHaveCount(0);await page.getByRole('menuitem',{name:'从列表移除',exact:true}).click();await expect(node('外部来源/new')).toHaveCount(0);expect(requests.findLast(r=>r.url==='/api/source-connections/new').method).toBe('DELETE');
  empty=true;await page.reload();await expect(page.locator('.folder-tree-empty')).toBeVisible();await expect(page.getByRole('button',{name:'筛选与排序',exact:true})).toBeDisabled();await expect(page.getByRole('button',{name:'新建记录',exact:true})).toBeDisabled();await expect(page.getByRole('button',{name:'新建文件夹',exact:true})).toBeDisabled();const emptyBox=await page.locator('.source-preview-empty').boundingBox(),vaultBox=await page.locator('.source-vault').boundingBox();expect(emptyBox.y).toBe(vaultBox.y+1);expect(emptyBox.height).toBeLessThanOrEqual(vaultBox.height);await page.screenshot({path:path.join(captures,'empty.png'),animations:'disabled'});
  expect(errors).toEqual([]);console.log('PASS: consistent route chrome, docked/rail/hidden outline, centered reading geometry, no source relations tabs, source filters, full-content search, folder scope/reset, sorting/months, batch selection/build, all import routes, folder CRUD/reveal/cancel, file CRUD/conflict/reveal/build, editor/outline/caret/autosave/scroll, collapse rails, empty state, open/remove root.');
} finally {await browser?.close();await server?.close();await Promise.all([rm(fixture,{force:true}),rm(html,{force:true})]);console.log('Verification browser and listener closed.');}
