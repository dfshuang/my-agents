const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createReplySections, replyDisplay } = require('../conversation-state');

test('createReplySections separates commentary and pre-tool text from final answers across streaming and history', () => {
  // Codex commentary + final_answer with incremental deltas on the same itemId
  const codex = createReplySections();
  codex.text('先确认', 'commentary', { stream: true, itemId: 'm1' });
  codex.text('限制。', 'commentary', { stream: true, itemId: 'm1' });
  assert.deepEqual(codex.snapshot(true), { process: ['先确认限制。'], finalText: '', collapsible: false });
  assert.deepEqual(codex.snapshot(false), { process: [], finalText: '', collapsible: false });
  codex.tool();
  codex.text('\n\n补了回归测试。', 'commentary', { stream: true, itemId: 'm2' });
  codex.tool();
  codex.text('\n\n最终结论如下：', 'final_answer', { stream: true, itemId: 'm3' });
  codex.text('全部通过。', 'final_answer', { stream: true, itemId: 'm3' });
  assert.deepEqual(codex.snapshot(true), {
    process: ['先确认限制。', '补了回归测试。'],
    finalText: '最终结论如下：全部通过。',
    collapsible: true,
  });
  const msg = { text: 'full' };
  codex.applyTo(msg);
  assert.deepEqual(replyDisplay(msg), {
    process: ['先确认限制。', '补了回归测试。'],
    bodyText: '最终结论如下：全部通过。',
    collapsible: true,
  });

  // Claude stream: text deltas -> tool -> text deltas -> tool -> final text deltas
  const claude = createReplySections();
  claude.text('先看', '', { stream: true });
  claude.text('代码。', '', { stream: true });
  assert.equal(claude.tool(), true);
  assert.equal(claude.tool(), false);
  claude.text('修改', '', { stream: true });
  claude.text('完成。', '', { stream: true });
  assert.deepEqual(claude.snapshot(false), {
    process: ['先看代码。'],
    finalText: '修改完成。',
    collapsible: true,
  });

  // Plain reply without tools or commentary stays uncollapsed
  const plain = createReplySections();
  plain.text('第一段');
  plain.text('第二段');
  assert.deepEqual(plain.snapshot(false), {
    process: [],
    finalText: '第一段\n\n第二段',
    collapsible: false,
  });
  const plainMsg = { text: '第一段\n\n第二段' };
  plain.applyTo(plainMsg);
  assert.equal(plainMsg.process, undefined);
  assert.deepEqual(replyDisplay(plainMsg), {
    process: [],
    bodyText: '第一段\n\n第二段',
    collapsible: false,
  });
});

function fakeDom() {
  class Node {
    constructor(tag = '') {
      this.tagName = tag.toUpperCase();
      this.className = '';
      this.dataset = {};
      this.children = [];
      this.parentElement = null;
      this.listeners = new Map();
      this._text = '';
      this.innerHTML = '';
      this.open = false;
    }
    get firstElementChild() { return this.children[0] || null; }
    get firstChild() { return this.children[0] || null; }
    get lastChild() { return this.children.at(-1) || null; }
    get textContent() { return this._text; }
    set textContent(value) { this._text = String(value); }
    append(...nodes) {
      for (const node of nodes) {
        if (node.parentElement) node.remove();
        node.parentElement = this;
        this.children.push(node);
      }
    }
    insertBefore(node, ref) {
      if (node.parentElement) node.remove();
      node.parentElement = this;
      const at = ref ? this.children.indexOf(ref) : -1;
      if (at < 0) this.children.push(node);
      else this.children.splice(at, 0, node);
      return node;
    }
    before(node) { this.parentElement.insertBefore(node, this); }
    remove() {
      if (!this.parentElement) return;
      const list = this.parentElement.children;
      const at = list.indexOf(this);
      if (at >= 0) list.splice(at, 1);
      this.parentElement = null;
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    dispatch(type, event = {}) {
      for (const fn of this.listeners.get(type) || []) fn(event);
      if (type === 'toggle' && typeof this.ontoggle === 'function') this.ontoggle(event);
    }
    matchesSelector(selector) {
      return selector.split(',').map(s => s.trim()).some(part => {
        if (part.startsWith('.')) return this.className.split(/\s+/).includes(part.slice(1));
        return this.tagName.toLowerCase() === part.toLowerCase();
      });
    }
    querySelector(selector) {
      for (const child of this.children) {
        if (child.matchesSelector(selector)) return child;
        const found = child.querySelector(selector);
        if (found) return found;
      }
      return null;
    }
    insertAdjacentHTML() {}
    classList = { toggle() {}, contains() { return false; } };
  }
  return {
    Node,
    document: {
      createElement: tag => new Node(tag),
      createTextNode: text => { const n = new Node('#text'); n.textContent = text; return n; },
    },
  };
}

test('paintChatProcess auto-opens while live without a final answer, collapses once final answer arrives, respects manual toggles, and keeps DOM order stable', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const start = html.indexOf('function paintChatReasoning(');
  const end = html.indexOf('function paintChatTiming(', start);
  const { Node, document } = fakeDom();
  let lang = 'zh', mdCalls = 0;
  const context = vm.createContext({
    document,
    ConversationState: { monitorReceipt: () => null },
    panelCopy: { toolInput: ['输入', 'Input', '入力'], toolOutput: ['输出', 'Output', '出力'] },
    ui: (zh, en, ja) => lang === 'en' ? en : lang === 'ja' ? ja : zh,
    rt: (zh, en, ja) => lang === 'en' ? en : lang === 'ja' ? ja : zh,
    esc: s => s,
    md: text => { mdCalls++; return `<p>${text}</p>`; },
  });
  vm.runInContext(html.slice(start, end), context);

  // 1. History message: collapsed by default, lazy-rendered on expand
  const historyArticle = new Node('article');
  const historyBody = new Node('div'); historyBody.className = 'chat-message-body';
  historyArticle.append(historyBody);
  context.paintChatProcess(historyBody, ['步骤一', '步骤二'], { session: 's1' });
  const historyDetail = historyArticle.querySelector('.chat-process');
  assert.equal(historyDetail.open, false);
  assert.equal(historyDetail.firstElementChild.textContent, '过程说明（2）');
  assert.equal(mdCalls, 0);
  historyDetail.open = true;
  historyDetail.dispatch('toggle');
  assert.equal(mdCalls, 2);
  assert.equal(historyDetail.querySelector('.chat-process-body').innerHTML, '<div class="chat-process-step"><p>步骤一</p></div><div class="chat-process-step"><p>步骤二</p></div>');
  lang = 'en';
  context.localizeProcessCount(historyDetail);
  assert.equal(historyDetail.firstElementChild.textContent, 'Intermediate updates (2)');
  lang = 'ja';
  context.localizeProcessCount(historyDetail);
  assert.equal(historyDetail.firstElementChild.textContent, '途中の説明（2）');
  lang = 'zh';

  // 2. Live streaming: opens before final answer, collapses once final answer starts, stays open if user expands later
  const liveArticle = new Node('article');
  const liveBody = new Node('div'); liveBody.className = 'chat-message-body';
  liveArticle.append(liveBody);
  context.paintChatProcess(liveBody, ['先查日志'], { live: true, hasFinal: false });
  const liveDetail = liveArticle.querySelector('.chat-process');
  assert.equal(liveDetail.open, true);
  assert.equal(liveDetail.dataset.autoOpen, '1');
  // Tools and reasoning arriving later still keep deterministic order: reasoning -> tool-trace -> process -> body
  context.paintChatTool(liveBody, { id: 't1', name: 'shell', input: {}, state: 'running' });
  context.paintChatReasoning(liveBody, [{ id: 'r1', text: 'thinking' }]);
  assert.deepEqual(liveArticle.children.map(n => n.className), ['chat-reasoning', 'chat-tool-trace', 'chat-process', 'chat-message-body']);
  // Final answer starts -> auto-collapse
  context.paintChatProcess(liveBody, ['先查日志', '修完了'], { live: true, hasFinal: true });
  assert.equal(liveDetail.open, false);
  assert.equal(liveDetail.dataset.autoOpen, undefined);
  assert.equal(liveDetail.firstElementChild.textContent, '过程说明（2）');
  // User manually expands -> subsequent final-answer streaming paints keep it open
  liveDetail.firstElementChild.dispatch('click');
  liveDetail.open = true;
  liveDetail.dispatch('toggle');
  context.paintChatProcess(liveBody, ['先查日志', '修完了'], { live: true, hasFinal: true });
  assert.equal(liveDetail.open, true);

  // 3. Removing steps (e.g., turn ended without a final answer) removes the collapsible block cleanly
  context.paintChatProcess(liveBody, []);
  assert.equal(liveArticle.querySelector('.chat-process'), null);
});
