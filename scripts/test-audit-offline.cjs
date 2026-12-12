// Run npm run test:audit from the project root.
// No server required. Uses the project's installed TypeScript and Node dependencies.
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const root = process.cwd();
const load = Module.createRequire(path.join(root, 'package.json'));
if (load('./package.json').name !== 'study-tour-agent') throw new Error('Run from the study-tour-agent root.');
const ts = load('typescript');
const resolve = Module._resolveFilename;
Module._resolveFilename = function (name, ...args) {
  return resolve.call(this, name.startsWith('@/') ? path.join(root, name.slice(2)) : name, ...args);
};
require.extensions['.ts'] = function (mod, file) {
  const {outputText} = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    fileName: file,
    compilerOptions: {target: ts.ScriptTarget.ES2021, module: ts.ModuleKind.CommonJS, esModuleInterop: true},
  });
  mod._compile(outputText, file);
};

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'study-tour-offline-'));
process.chdir(scratch);
process.env.TZ = 'Asia/Shanghai';
process.env.WORKBUDDY_SYNC_DIR = path.join(scratch, 'sync');
global.fetch = async () => { throw new Error('Network disabled in audit'); };
const jobs = load('@/lib/workbuddy/jobs');
jobs.detectWorkBuddyCli = async () => ({available: false});
if (jobs.getWorkBuddyPaths().syncDir !== process.env.WORKBUDDY_SYNC_DIR) throw new Error('Isolation check failed');
load('@/lib/agent/llm').resolveLLMConfig = () => ({enabled: false});
const {useProjectStore, beginProjectRequest, DEFAULT_SETTINGS: settings} = load('@/lib/store/projectStore');
const {PROPOSAL_SECTIONS} = load('@/lib/agent/prompts');
const {generateFullReviewReport, applyAutoFixForIssue, runHardRuleChecks} = load('@/lib/agent/reflection');
const {buildProjectAllZipBuffer} = load('@/lib/export/exporter');
const {buildChatWritePlan} = load('@/lib/agent/chatWrites');
const {analyzeUserIntake} = load('@/lib/agent/intake');
const {routeChatIntentWithLLM} = load('@/lib/agent/intentRouter');
const {saveWorkBuddyArtifact, scanWorkBuddyInbox, stampWorkBuddyArtifactsProject} = load('@/lib/workbuddy/bridge');
const {dispatchToWorkBuddy} = load('@/lib/workbuddy/dispatch');
const {getOrderedSlideParts} = load('@/lib/workbuddy/pptxSlideOrder');
const {backupSlideSnapshot, restoreSlideFromBackup} = load('@/lib/workbuddy/pptxXmlSurgicalEditor');
const {deletePptxSlidesFromProject, restoreLatestDeletedSlides} = load('@/lib/workbuddy/pptxSlideDeleter');
const Zip = load('jszip');
const Pptx = load('pptxgenjs');
const cases = [];
const check = (name, fn) => cases.push({name, fn});
function expect(ok, details) {
  if (!ok) throw new Error(JSON.stringify(details));
}
const st = () => useProjectStore.getState();
const current = () => st().getCurrentProject();
const row = (label, p = current()) => p.budget.items.find(it => it.category.includes(label));
const form = {
  schoolName:'合成学校', grades:['初一'], studentCount:40, teacherCount:5,
  departure:'甲', destination:'乙', courseTheme:'科技创新', startDate:'2026-12-14', endDate:'2026-12-16',
  budgetType:'total', budgetAmount:30000, teacherFreeMeal:false, teacherFreeTicket:false, teacherFreeTransport:false,
};
function init(name, patch = {}) {
  st().createNewProject(name, {...form, ...patch});
  st().ensureStep3BudgetReady();
  return current();
}
const review = () => generateFullReviewReport({project:current(), settings});
function ready(patch) {
  init('audit', patch);
  st().setCurrentStep(6);
  st().updateBudgetItem(row('门票').id, {unitPrice:20});
  const sections = PROPOSAL_SECTIONS.map(({key, title}) => ({
    id:key, key, title, status:'done', content:'本段只为离线回归验证而构造，不含真实校方或供应商信息。', updatedAt:new Date().toISOString(),
  }));
  st().setProposal({title:'合成测试', sections, fullMarkdown:sections.map(s=>s.content).join('\n'), updatedAt:new Date().toISOString()});
}
check('Control: valid proposal and small budget', async () => {
  ready(); const r = await review(); expect(r.passed, r.issues);
});
check('A1: delayed A auto_fix must not replace B', () => {
  const a = init('A'); const b = init('B');
  // Simulate the completion callback in app/page.tsx after switching projects.
  st().replaceCurrentProject({...a});
  const counts=[a,b].map(p=>st().projects.filter(x=>x.id===p.id).length);
  expect(counts[0]===1 && counts[1]===1 && current().id===b.id, {A:counts[0],B:counts[1]});
});
check('B1: number of people updates person-nights and meals', () => {
  init('budget');
  st().applyPriceQuotes([{category:'住宿',unitPrice:200},{category:'餐饮',unitPrice:40}]);
  st().applyQuantityAdjustments([{category:'餐饮',quantity:225,unit:'人次(5餐)'}]);
  st().updateForm({studentCount:50});
  const got=[row('住宿').quantity,row('餐饮').quantity,current().budget.total];
  expect(got.join() === '110,275,33000', {got,expected:[110,275,33000]});
});
check('B1: unrelated field cannot add lodging to a commuter trip', () => {
  init('commute', {accommodation:'不安排住宿'});
  expect(!row('住宿'), 'Invalid setup'); st().updateForm({schoolName:'合成学校分校'});
  expect(!row('住宿'), row('住宿')?.name);
});
check('B2: ratio fix cannot turn two buses into a headcount', async () => {
  ready({studentCount:60,teacherCount:1,budgetAmount:50000});
  st().applyQuantityAdjustments([{category:'交通',quantity:2,unit:'辆'}]);
  st().applyPriceQuotes([{category:'交通',unitPrice:1800}]);
  const report=await review(); st().setReview(report);
  const issueId=report.issues.find(i=>i.id.startsWith('iss_ratio')).id;
  const {updatedProject}=await applyAutoFixForIssue({project:current(),settings,issueId});
  const bus=row('交通',updatedProject);
  expect(bus.quantity===2 && bus.subtotal===3600, {qty:bus.quantity,unit:bus.unit,subtotal:bus.subtotal});
});
check('B3: no approval without a teacher count', async () => {
  ready(); st().updateForm({teacherCount:0});const r=await review();
  expect(!r.passed && r.dimensions.safety!=='pass',{missing:current().missingFields,passed:r.passed,safety:r.dimensions.safety});
});
check('B4: over-budget export cannot silently reuse passing review', async () => {
  ready(); st().setReview(await review()); st().updateBudgetItem(row('门票').id,{unitPrice:1500});
  st().updateExportPreferences({proposalFormats:['md'],handbookFormats:[]});
  const zip = await Zip.loadAsync(await buildProjectAllZipBuffer(current(),settings));
  const f=Object.keys(zip.files).find(x=>x.includes('质检'));
  const saysPassed=!!f && (await zip.file(f).async('string')).includes('审核通过');
  expect(!saysPassed && current().stepStatuses[6]!=='done',{excess:current().budget.diff,step6:current().stepStatuses[6],saysPassed});
});
check('B5: PDF-only delivery includes PDF or clearly refuses export', async () => {
  ready(); st().updateExportPreferences({proposalFormats:['pdf'],handbookFormats:[]});
  let buffer;
  try { buffer=await buildProjectAllZipBuffer(current(),settings); }
  catch (e) { if (/pdf/i.test(e.message)) return; throw e; }
  const files=Object.keys((await Zip.loadAsync(buffer)).files);
  expect(files.some(f=>/\.pdf$/i.test(f)), files);
});
check('B5: no Excel-only archive for missing handbooks or placeholder conversion from a PDF', async () => {
  init('缺少手册');
  st().updateExportPreferences({proposalFormats:[],handbookFormats:['pdf']});
  const {POST}=load('@/app/api/export/route');
  const response=await POST({json:async()=>({project:current(),settings,format:'all_zip'})});
  expect(response.status===422 && /手册 PDF/.test((await response.json()).error),'missing handbook was not reported');
  await saveWorkBuddyArtifact({projectId:current().id,target:'handbook_student',source:'webhook',format:'pdf',content:'%PDF-synthetic'});
  st().updateExportPreferences({handbookFormats:['md']});
  await load('node:assert/strict').rejects(buildProjectAllZipBuffer(current(),settings),/学生版手册 MD/);
});
check('B6: changing to one day ends on the departure date in Shanghai', () => {
  const p=init('date',{endDate:'2026-12-15'});
  st().updateForm(buildChatWritePlan(p,{days:1}).formPatch);
  expect(current().form.endDate===form.startDate, {start:form.startDate,end:current().form.endDate});
});
check('B6: Monday warning is consistent in a UTC-negative zone', () => {
  const p=init('weekday',{endDate:'2026-12-15'});
  const itinerary=['2026-12-14','2026-12-15'].map((date,i)=>({date,day:i+1,morning:'博物馆',afternoon:'课程'}));
  const plan={itinerary,courseModules:[],pendingQuestions:[]};
  process.env.TZ='America/Los_Angeles';
  try {
    const where=runHardRuleChecks({...p,plan},settings).filter(i=>i.id.startsWith('iss_mon')).map(i=>i.location);
    expect(where.length===1 && where[0].includes('2026-12-14'),where);
  } finally {process.env.TZ='Asia/Shanghai';}
});
check('B7: lodging fix must change the source data or ask for manual action', async () => {
  init('lodging');
  const itinerary=['2026-12-14','2026-12-15','2026-12-16'].map((date,i)=>({date,day:i+1,morning:'课程',afternoon:'当日往返'}));
  st().setPlan({itinerary,courseModules:[],pendingQuestions:[]});
  const issues=runHardRuleChecks(current(),settings);
  const issue=issues.find(i=>i.id.startsWith('iss_lodging_conflict'));
  if (!issue?.autoFixable) return;
  st().setReview({issues});
  const {updatedProject,fixNote}=await applyAutoFixForIssue({project:current(),settings,issueId:issue.id});
  expect(!runHardRuleChecks(updatedProject,settings).some(i=>i.id.startsWith('iss_lodging_conflict')), {unchanged:JSON.stringify(updatedProject)===JSON.stringify(current()),fixNote});
});
check('C1: offline quote extraction handles the first synonym as well as the last', async () => {
  const p=init('quotes');const missing=[];
  for(const [userMessage,price] of [['餐饮每人每餐40元',40],['讲师每天1200元',1200],['住宿每晚200元',200],['导师每天1200元',1200]]) {
    const {extracted}=await analyzeUserIntake({userMessage,currentForm:p.form});
    if (!extracted.priceQuotes?.some(q=>q.unitPrice===price)) missing.push(userMessage);
  }
  expect(!missing.length,missing);
});

const {inboxDir,contextDir} = jobs.getWorkBuddyPaths();
function callMcp(name, args = {}) {
  const rpc = {jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}};
  const out = load('node:child_process').execFileSync(process.execPath,[path.join(root,'mcp-server/workbuddy-mcp.mjs')],{
    input:JSON.stringify(rpc)+'\n',encoding:'utf8',timeout:10000,
    env:{WORKBUDDY_SYNC_DIR:process.env.WORKBUDDY_SYNC_DIR},
  });
  const {result,error}=JSON.parse(out);
  if (error) throw new Error(error.message);
  return result.content[0].text;
}
async function makeDeck(id, count=3) {
  const fileName=`${id}.pptx`, filePath=path.join(inboxDir,fileName);
  const project={id,name:id,form:{},currentStep:4,messages:[]};
  const ppt = new Pptx();
  for (const label of 'ABCDEFGHIJKLM'.slice(0,count)) {
    ppt.addSlide().addText(`PAGE-${label}`,{x:1,y:1,w:3,h:1});
  }
  await fs.promises.writeFile(filePath,await ppt.write({outputType:'nodebuffer'}));
  await stampWorkBuddyArtifactsProject([fileName],id);
  return {fileName,filePath,params:{project,preferredFileName:fileName}};
}
async function contents(deck) {
  const zip=await Zip.loadAsync(await fs.promises.readFile(deck.filePath));
  const parts=await getOrderedSlideParts(zip);
  return Promise.all(parts.map(async part=>{
    const xml=await zip.file(part.slidePath).async('string');
    return xml.match(/PAGE-([A-Z]+)/)[1];
  }));
}
const remove = (deck,n) => deletePptxSlidesFromProject({...deck.params,slideNumbers:[n]});
const route = (deck,userMessage) => routeChatIntentWithLLM({
  project:deck.params.project,userMessage,recentMessages:[],
  activeStage:{fileName:deck.fileName,slideNumber:1,totalSlides:3,kind:'proposal',viewMode:'slide'},
});
check('Control: deleting the middle slide leaves the correct two slides',async()=>{
  const d=await makeDeck('control');await remove(d,2);const result=await contents(d);
  expect(result.join()==='A,C',result);
});
check('A2: undo and object edits must not route to whole-slide deletion',async()=>{
  const d=await makeDeck('words');const wrong=[];
  for(const message of ['撤销删除第2页','撤销刚才的整页删除','第2页删掉标题']) {
    const {intent}=await route(d,message);
    if(intent.action==='pptx_slide_delete') wrong.push([message,intent.slideIndices]);
  }
  expect(!wrong.length,wrong);
});
check('A2: deleting slide 9 of a 3-slide deck must not delete slide 3',async()=>{
  const d=await makeDeck('bounds');const {intent}=await route(d,'删除第9页');
  if(intent.action==='pptx_slide_delete') {
    try {await deletePptxSlidesFromProject({...d.params,slideNumbers:intent.slideIndices});}
    catch(e) {if (!/范围|超出|不存在|无效|有效/.test(e.message)) throw e;}
  }
  const after=await contents(d); expect(after.join()==='A,B,C',{intent,after});
});
check('A3: undo cannot paste a snapshot onto another slide after deletion',async()=>{
  const d=await makeDeck('restore');
  const zip=await Zip.loadAsync(await fs.promises.readFile(d.filePath));
  const second=(await getOrderedSlideParts(zip))[1];
  const slideXml=await zip.file(second.slidePath).async('string');
  const relsXml=await zip.file(second.relsPath).async('string');
  await backupSlideSnapshot({fileName:d.fileName,slideIndex:2,slideXml,relsXml});
  zip.file(second.slidePath,slideXml.replace('PAGE-B','PAGE-BEDIT'));
  await fs.promises.writeFile(d.filePath,await zip.generateAsync({type:'nodebuffer'}));
  await remove(d,1); const before=await contents(d);
  expect(before.join()==='BEDIT,C',before);
  try { await restoreSlideFromBackup({...d.params,slideNumber:2}); }
  catch(e) {if (!/快照|不存在|无历史/.test(e.message)) throw e;}
  const after=await contents(d);expect(after[1]==='C',{before,after});
});
check('B8: the newest whole-file backup must survive pruning',async()=>{
  const d=await makeDeck('backups',10);
  await remove(d,9);await remove(d,8);const before=await contents(d);const latest=await remove(d,1);
  expect(fs.existsSync(latest.backupPath),'latest backup missing after deleting 9,8,1');
  await restoreLatestDeletedSlides(d.params);const after=await contents(d);expect(after.join()===before.join(),after);
});
check('A4: different projects can both keep their default-named proposal',async()=>{
  const push=projectId=>saveWorkBuddyArtifact({projectId,target:'proposal',source:'webhook',format:'md',content:`# sample ${projectId}`});
  await push('alpha');await push('beta');
  const files=(await scanWorkBuddyInbox()).artifacts.filter(a=>a.format==='md');
  expect(['alpha','beta'].every(id=>files.some(f=>f.projectId===id && f.markdown.includes(id))),files.map(f=>[f.fileName,f.projectId]));
});
check('A5: same-school, different project must not enter the source manuscript',async()=>{
  const project=init('本期科技之旅');const marker='旧项目独有内容'.repeat(40);
  const own='当期项目方案内容'.repeat(40);
  const other='当期学生手册'.repeat(40);
  const save=(projectId,target,fileName,content)=>saveWorkBuddyArtifact({projectId,target,fileName,content,format:'md',source:'webhook'});
  const foreign=await save('old','proposal','合成学校旧项目_研学方案.md',marker);
  await save(project.id,'proposal','合成学校本期_研学方案.md',own);
  await save(project.id,'handbook_student','合成学校本期_研学手册.md',other);
  const dispatch=p=>dispatchToWorkBuddy({project:p,settings:{...settings,imageGenEnabled:false},target:'proposal',mode:'task_queue',referenceDocIds:[],sourceArtifactFileName:foreign.fileName});
  const [job,prior]=await Promise.all([dispatch(project),dispatch({...project,id:'old',name:'前期科技之旅'})]);
  const file=path.join(path.dirname(job.briefMdPath),'source-content-to-preserve.md');
  const contents=fs.readFileSync(file,'utf8');
  expect(path.dirname(job.briefMdPath)===path.join(contextDir,job.id) && job.prompt.includes(file),'missing per-job source reference');
  expect(contents.includes(own) && !contents.includes(marker) && !contents.includes(other),'wrong project or target in source');
  expect(fs.readFileSync(path.join(path.dirname(prior.briefMdPath),'source-content-to-preserve.md'),'utf8').includes(marker),'other job lost its source');
});
check('B9: student handbook alone does not complete both versions',async()=>{
  const now=new Date().toISOString();
  await jobs.writeDispatchJobs([{id:'j',target:'handbook_both',mode:'task_queue',status:'pending',projectId:'pair',projectName:'test',createdAt:now,updatedAt:now,formats:['pptx'],prompt:'test'}]);
  const [r]=await jobs.reconcileJobsWithArtifacts([{target:'handbook_student',projectId:'pair',jobId:'j',fileName:'student.pptx',format:'pptx',updatedAt:now}]);
  expect(r.status!=='completed',{status:r.status,files:r.outputFileNames});
});
check('B10: assigning an unowned file must change the polling revision',async()=>{
  const fileName='new-legacy.md';await fs.promises.writeFile(path.join(inboxDir,fileName),'# synthetic');
  const before=await scanWorkBuddyInbox();await stampWorkBuddyArtifactsProject([fileName],'legacy');
  const after=await scanWorkBuddyInbox();const owner=s=>s.artifacts.find(a=>a.fileName===fileName)?.projectId;
  expect(owner(after)==='legacy' && before.revision!==after.revision,{before:owner(before)||null,after:owner(after),sameRevision:before.revision===after.revision});
});
check('C2: custom theme reaches the Markdown brief',async()=>{
  const p=init('theme');const theme='海洋科学探索与古法制盐实践';
  st().updateForm(buildChatWritePlan(p,{courseTheme:theme}).formPatch);
  const {briefMdPath}=await load('@/lib/workbuddy/bridge').exportProjectContextForWorkBuddy(current(),settings);
  const line=fs.readFileSync(briefMdPath,'utf8').split('\n').find(s=>s.includes('课程主线'));
  expect(line?.includes(theme),line);
});

check('A1: request epochs reject stale edits, superseded responses, switches and deletion', () => {
  const a = init('first');
  const first = beginProjectRequest('review');
  st().updateStepStatus(6, 'doing');
  expect(first.current(), 'unrelated progress dropped a request');
  const second = beginProjectRequest('review');
  expect(!first.current() && second.current(), 'superseded response accepted');
  st().updateForm({studentCount:51});
  expect(!second.current(), 'edited data accepted');
  const third = beginProjectRequest('plan');
  const b = init('second');
  st().switchProject(a.id);
  expect(!third.current(), 'switch back revived an old request');
  const fourth = beginProjectRequest('plan');
  st().deleteProject(a.id);
  expect(!fourth.current() && current().id === b.id, 'deleted project still writable');
});
check('A2: mixed invalid page lists reject the entire deletion; last means last only', async () => {
  const d=await makeDeck('mixed');
  await load('node:assert/strict').rejects(remove(d,0), /有效|范围/);
  await load('node:assert/strict').rejects(deletePptxSlidesFromProject({...d.params,slideNumbers:[1,9]}), /有效|范围/);
  const {intent}=await route(d,'删除最后一页');
  expect(intent.action==='pptx_slide_delete' && intent.slideIndices.join()==='3',intent);
  for(const message of ['删除第1、9页','删除第9、1-2页','删除第1-2-3页','不要删除第2页']) {
    const result=await route(d,message);
    expect(result.intent.action==='pptx_clarify',result.intent);
  }
  expect((await contents(d)).join()==='A,B,C','partial mutation');
});
check('A3: whole-file undo rejects mismatched page numbers and later edits',async()=>{
  const d=await makeDeck('undo-version'); await remove(d,2);
  const assert=load('node:assert/strict');
  await assert.rejects(restoreLatestDeletedSlides({...d.params,expectedPages:[1]}),/页码/);
  const zip=await Zip.loadAsync(fs.readFileSync(d.filePath));
  const [first]=await getOrderedSlideParts(zip);
  zip.file(first.slidePath,(await zip.file(first.slidePath).async('string')).replace('PAGE-A','PAGE-EDIT'));
  fs.writeFileSync(d.filePath,await zip.generateAsync({type:'nodebuffer'}));
  await assert.rejects(restoreLatestDeletedSlides({...d.params,expectedPages:[2]}),/版本/);
  expect((await contents(d)).join()==='EDIT,C','overwrote later changes');
});
check('A1: stale chat replies can only finish their original message, never apply patches', () => {
  const a=init('围绕旧需求的对话');
  const id=a.messages[0].id;
  const request=beginProjectRequest('chat');
  st().updateExportPreferences({proposalStructureOverride:'新版结构'});
  expect(!request.current(),'stale structure allowed');
  const b=init('新项目');
  st().updateProjectMessage(a.id,id,{content:'旧回复'});
  expect(current()===b && st().projects.find(p=>p.id===a.id).messages[0].content==='旧回复','reply drifted');
  st().deleteProject(a.id);
  st().updateProjectMessage(a.id,id,{content:'不能复活旧项目'});
  expect(current()===b && !st().projects.some(p=>p.id===a.id),'deleted project revived');
});
check('A4: legacy matching leaves ambiguous names unassigned and reports only successful claims', async () => {
  const {POST}=load('@/app/api/workbuddy/claim-legacy/route');
  const projects=[{id:'one',name:'重名研学项目'},{id:'two',name:'重名研学项目'},{id:'three',name:'独立田野考察'}];
  const files=['重名研学项目_研学方案.md','独立田野考察_学生研学手册.md','独立田野考察_重名研学项目_方案.md'];
  await Promise.all(files.map(f=>fs.promises.writeFile(path.join(inboxDir,f),'# legacy')));
  const claim=async()=> (await POST({json:async()=>({projects})})).json();
  const result=await Promise.all([claim(),claim()]);
  const claims=result.flatMap(r=>r.claimed);
  expect(claims.length===1 && claims[0].fileName===files[1] && claims[0].projectId==='three',result);
  const snap=await scanWorkBuddyInbox();
  expect([0,2].every(i=>!snap.artifacts.find(f=>f.fileName===files[i]).projectId),'ambiguous claim');
});
check('A4: simultaneous same-name deliveries stay independent; stamps cannot reassign owners', async () => {
  const ids=['parallel-1','parallel-2','parallel-3'];
  const files=await Promise.all(ids.map(projectId=>saveWorkBuddyArtifact({projectId, target:'proposal', format:'md', fileName:'parallel.md', source:'webhook',content:projectId})));
  const renamed=files.find(f=>f.fileName!=='parallel.md');
  const retry=await saveWorkBuddyArtifact({projectId:renamed.projectId, target:'proposal', format:'md', fileName:'parallel.md', source:'webhook',content:renamed.projectId});
  expect(retry.fileName===renamed.fileName,'retry duplicated renamed artifact');
  await stampWorkBuddyArtifactsProject(files.map(f=>f.fileName),'another-project');
  const snap=await scanWorkBuddyInbox();
  expect(ids.every(id=>snap.artifacts.some(f=>f.projectId===id && f.markdown===id)), files.map(f=>f.fileName));
});
check('B1: manual value equal to headcount stays fixed; pending meals follow teacher policy', () => {
  st().createNewProject('pending',form);
  st().applyQuantityAdjustments([{category:'餐饮',quantity:225,unit:'人次(5餐)',quantityBasis:'meals',multiplier:5}]);
  st().updateForm({studentCount:50,teacherFreeMeal:true});
  st().ensureStep3BudgetReady();
  const id = row('交通').id;
  st().updateBudgetItem(id,{quantity:55});
  st().updateForm({studentCount:60});
  expect(row('交通').id===id && row('交通').quantity===55 && row('餐饮').quantity===300,current().budget.items);
});
check('B4: only the reviewed data and external versions can carry a passing report', async () => {
  ready(); st().setReview(await review());
  st().updateExportPreferences({proposalFormats:['md'],handbookFormats:[]});
  const hasReport=async p => Object.keys((await Zip.loadAsync(await buildProjectAllZipBuffer(p,settings))).files).some(n=>n.includes('质检'));
  expect(await hasReport(current()), 'valid report lost');
  expect(!await hasReport({...current(),form:{...current().form,teacherCount:0}}),'stale data approved');
  await saveWorkBuddyArtifact({projectId:current().id,target:'proposal',source:'webhook',format:'md',content:'Changed document'});
  expect(!await hasReport(current()),'stale external file approved');
});
check('B7: positive lodging charge against day trips requires manual confirmation', () => {
  init('manual');
  st().setPlan({itinerary:[1,2,3].map(day=>({day,morning:'课程',afternoon:'当日往返'})),courseModules:[],pendingQuestions:[]});
  const conflict=()=>runHardRuleChecks(current(),settings).find(i=>i.id.startsWith('iss_lodging_conflict'));
  expect(!conflict(),'zero charge was blocking');
  st().updateBudgetItem(row('住宿').id,{unitPrice:100});
  expect(conflict()?.autoFixable===false,'missing manual issue');
});
check('B4: a review rule change invalidates all affected reports, not a format change', async () => {
  ready(); st().setReview(await review()); const a=current().id;
  ready(); st().setReview(await review());
  st().updateExportPreferences({proposalFormats:['md']});
  expect(current().review?.passed,'export choice invalidated review');
  st().updateSettings({middleRatio:settings.middleRatio-1});
  expect([a,current().id].every(id=>{const p=st().projects.find(x=>x.id===id);return !p.review && p.stepStatuses[6]==='stale';}),'old rules still approved');
  st().updateSettings(settings);
});
check('B9/B10: isolated MCP process claims the right brief and requires both handbook deliveries', async () => {
  const project=init('任务专属简报');
  const job=await dispatchToWorkBuddy({project,settings:{...settings,imageGenEnabled:false},target:'handbook_both',formats:['md'],mode:'task_queue',referenceDocIds:[]});
  const claim=callMcp('get_pending_workbuddy_task');
  expect(claim.includes(job.id) && claim.includes(job.briefMdPath) && claim.includes(job.briefJsonPath),claim);
  expect(callMcp('get_study_tour_project',{jobId:job.id}).includes(project.name),'wrong brief');
  const push=version=>callMcp('push_study_tour_handbook',{jobId:job.id,version,content:`# ${version}`});
  const complete=()=>callMcp('complete_workbuddy_task',{jobId:job.id,status:'completed'});
  push('student');
  load('node:assert/strict').throws(complete,/尚未到齐/);
  const {PATCH}=load('@/app/api/workbuddy/dispatch/route');
  const manual=await PATCH({json:async()=>({jobId:job.id,status:'completed'})});
  expect(manual.status===409,'manual job completion accepted missing teacher handbook');
  push('teacher'); complete();
  const snap=await scanWorkBuddyInbox();
  expect(snap.artifacts.filter(f=>f.jobId===job.id && f.projectId===project.id).length===2,'missing MCP ownership');
  const completed=snap.jobs.find(j=>j.id===job.id);
  expect(completed?.status==='completed' && completed.outputFileNames.length===2,'MCP completion lost');
});
check('B9: complete only when every job-owned version and format is present',async()=>{
  const now=new Date().toISOString();
  const job={id:'matrix',target:'handbook_both',mode:'task_queue',status:'pending',projectId:'pair',projectName:'test',createdAt:now,updatedAt:now,formats:['pptx','pdf'],prompt:'test'};
  await jobs.writeDispatchJobs([job]);
  const files=['handbook_student','handbook_teacher'].flatMap(target=>job.formats.map(format=>({target,format,projectId:job.projectId,jobId:job.id,updatedAt:now,fileName:`${target}.${format}`})));
  const last=files.pop();
  const [partial]=await jobs.reconcileJobsWithArtifacts([...files,{...last,jobId:'other'},{...last,projectId:undefined}]);
  expect(partial.status!=='completed' && partial.outputFileNames.length===3,partial);
  const [complete]=await jobs.reconcileJobsWithArtifacts([...files,last]);
  expect(complete.status==='completed' && complete.outputFileNames.length===4,complete);
});

(async()=>{
  await jobs.ensureWorkBuddyDirs();
  let failed=0;
  for (const {name,fn} of cases) {
    try {await fn(); console.log('PASS',name);}
    catch(e) {failed++; console.log('FAIL',name,'\n    ',e.message);}
  }
  console.log(`${cases.length-failed} passed, ${failed} failed. Synthetic data: ${scratch}`);
  process.exitCode=failed?1:0;
})().catch(e=>{console.error(e);process.exitCode=2;});
