const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), vm = require('node:vm');

test('history pages preserve all long text, cover every message, and reuse unchanged transcripts', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'panel-history-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'session.jsonl'), rows = [];
  for (let i = 0; i < 100; i++) {
    rows.push({ type: 'user', message: { content: 'question-' + i } });
    rows.push({ type: 'assistant', message: { content: [{ type: 'text', text: i === 85 ? '长回复'.repeat(20000) : 'answer-' + i }] } });
  }
  rows.splice(42, 0, { type: 'assistant', message: { model: '<synthetic>', content: [{ type: 'text', text: 'No response requested.' }] } });
  for (const [id, model] of [['a','model-a'],['b','model-b'],['unknown','<synthetic>']]) {
    rows[rows.length - 1].message.content.push({type:'tool_use', id, name:'Read', input:{}});
    rows[rows.length - 1].message.model = model;
    rows.push({type:'assistant',message:{content:[]}});
  }
  fs.writeFileSync(file, rows.map(JSON.stringify).join('\n') + '\n');
  let reads = 0;
  const source = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const { forEachLine } = require('../core/incremental-jsonl');
  const context = vm.createContext({ ...require('../conversation-state'), ...require('../core/claude-monitors'), ...require('../message-timing'), ...require('../core/tool-model'), ...require('../engines/claude/result'), forEachLine: (...args) => { reads++; return forEachLine(...args); }, codexSessions: { list: () => [], pathFor: () => '', messages: () => null }, isCodexPath: () => false, isCodexSession: () => false, fs, path,
    readHistory: () => [], transcriptPathFor: () => file, transcriptHead: () => ({ cwd: dir }),
    transcriptUserText: text => text, claudeRelayMessage: require('../core/claude-relay-message').claudeRelayMessage, CLAUDE_DIR: dir,
  });
  vm.runInContext(source.slice(source.indexOf('const sessionMessageCache ='), source.indexOf('function listSessions()')), context);
  assert.equal(context.sessionMessages('session-id', {limit:0}).messages[41].text, 'answer-20');
  const latest = context.sessionMessages('session-id');
  assert.equal(latest.messages.length, 80);
  assert.equal(latest.historyBefore, 120);
  assert.equal(latest.messages.find(m => m.text.startsWith('长回复')).text.length, 60000);
  const middle = context.sessionMessages('session-id', { before: latest.historyBefore });
  const first = context.sessionMessages('session-id', { before: middle.historyBefore });
  const complete = [...first.messages, ...middle.messages, ...latest.messages];
  assert.equal(complete.length, 200);
  assert.equal(first.truncated, false);
  assert.equal(complete[0].text, 'question-0');
  assert.equal(complete.at(-1).text, 'answer-99');
  assert.deepEqual(Array.from(complete.at(-1).tools, t=>[t.id,t.model,t.modelSource]), [['a','model-a','response'],['b','model-b','response'],['unknown',undefined,undefined]]);
  const page = context.sessionHistoryPage('session-id', {before:1,limit:1});
  assert.deepEqual(Array.from(page.messages, m=>m.text), ['question-0']);
  assert.equal(context.sessionHistoryPage('session-id',{since:page.revision}).unchanged,true);
  const compact = context.sessionHistoryPage('session-id', {inputsOnly:true, limit:80});
  assert.equal(compact.historyBefore,120);
  assert.equal(compact.messages.length,80);
  assert.equal(compact.messages[0].text,'question-60');
  assert.ok(!JSON.stringify(compact).includes('长回复'));
  assert.equal(reads, 1);
  fs.appendFileSync(file, JSON.stringify({ type: 'user', message: { content: 'new question' } }) + '\n');
  assert.equal(context.sessionMessages('session-id').messages.at(-1).text, 'new question');
  assert.equal(reads, 2);
});

test('Claude history separates intermediate tool-call commentary from the final answer without altering text', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'panel-claude-process-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'session.jsonl');
  const rows = [
    { type: 'user', message: { content: '优化一下' } },
    { type: 'assistant', message: { stop_reason: 'tool_use', content: [{ type: 'text', text: '先检查历史解析。' }, { type: 'tool_use', id: 't1', name: 'Read', input: { file_path: 'a.js' } }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] } },
    { type: 'assistant', message: { stop_reason: 'tool_use', content: [{ type: 'text', text: '找到原因，开始修改。' }, { type: 'tool_use', id: 't2', name: 'Edit', input: { file_path: 'a.js' } }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't2', content: 'done' }] } },
    { type: 'assistant', message: { stop_reason: 'end_turn', content: [{ type: 'text', text: '已完成全部优化。' }] } },
    { type: 'user', message: { content: '中途中断的轮次' } },
    { type: 'assistant', message: { stop_reason: 'tool_use', content: [{ type: 'text', text: '正在排查中。' }, { type: 'tool_use', id: 't3', name: 'Bash', input: { command: 'ls' } }] } },
  ];
  fs.writeFileSync(file, rows.map(JSON.stringify).join('\n') + '\n');
  const source = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const context = vm.createContext({
    ...require('../conversation-state'), ...require('../core/claude-monitors'), ...require('../message-timing'),
    ...require('../core/tool-model'), ...require('../engines/claude/result'), ...require('../core/incremental-jsonl'),
    codexSessions: { list: () => [], pathFor: () => '', messages: () => null }, isCodexPath: () => false, isCodexSession: () => false,
    fs, path, readHistory: () => [], transcriptPathFor: () => file, transcriptHead: () => ({ cwd: dir }),
    transcriptUserText: text => typeof text === 'string' ? text : '', claudeRelayMessage: require('../core/claude-relay-message').claudeRelayMessage, CLAUDE_DIR: dir,
  });
  vm.runInContext(source.slice(source.indexOf('const sessionMessageCache ='), source.indexOf('function listSessions()')), context);
  const { messages } = context.sessionMessages('claude-process', { limit: 0 });
  assert.equal(messages[1].text, '先检查历史解析。\n\n找到原因，开始修改。\n\n已完成全部优化。');
  assert.deepEqual(messages[1].process, ['先检查历史解析。', '找到原因，开始修改。']);
  assert.equal(messages[1].finalText, '已完成全部优化。');
  assert.equal(messages[3].text, '正在排查中。');
  assert.equal(messages[3].process, undefined);
  assert.equal(messages[3].finalText, undefined);
});

test('remote history pages and conditional reads execute on the transcript owner',async t=>{
 const {serveNode}=require('../node/agent'), handlers=new Map(), requests=[];
 const peer={handle:(name,fn)=>handlers.set(name,fn),on:()=>{},onClose:()=>{}};
 serveNode({peer,host:{platform:'test',homeDir:()=>'/tmp'},engines:[],id:'remote',history:{list:()=>[],messages:(id,options)=>{requests.push({id,...options});return {revision:'owner'};}}});
 assert.equal((await handlers.get('history.messages')({id:'a',before:1,limit:1,since:'rev'})).revision,'owner');
 assert.deepEqual(requests,[{id:'a',before:1,limit:1,since:'rev'}]);
});
