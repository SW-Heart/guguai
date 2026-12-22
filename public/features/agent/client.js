import { normalizeModelPreferences } from './model-preferences.js?v=1';

const activeStates = ['running','queued','waiting_job'];
const activeGenerations = ['queued','running','processing','waiting_job'];
const normalDelay = 1_200, restingDelay = 5_000, restAfter = 60_000, republishAfter = 1_000;
const inputEvents = ['pointerdown','pointermove','wheel','keydown'];

export function createCreativeAgentClient({ api, projectId, agentProjectId = '', initialSessionId = '', initialSkill = '', initialModelPreferences, onState, onError, onHistory = () => {}, page = globalThis.document, now = () => Date.now() }) {
  let sessionId = '', stopped = false, timer, state, pendingSend, config, epoch = 0, sequence = 0, accepted = 0;
  let signature = '', publishedAt = 0, attentionAt = now(), resting = false, polling = false, opening = 0;
  const savingSettings = new Map();
  const current = token => !stopped && token === epoch;
  function accept(value, token, request) {
    if (current(token) && request >= accepted) { accepted = request; attentionAt = now(); publish(value); }
    return value;
  }
  function publish(value) {
    state = value; signature = JSON.stringify(value); publishedAt = now();
    onState(value, config);
  }
  // Unchanged replies still redraw about once a second: files saved on this
  // computer and cleared errors reach the screen through the same redraw.
  function acceptPoll(value, token, request) {
    if (!current(token) || request < accepted) return;
    if (JSON.stringify(value) !== signature) { accept(value, token, request); return; }
    accepted = request;
    if (now() - publishedAt >= republishAfter) publish(value);
  }
  const working = () => activeStates.includes(state?.state) || (state?.generations || []).some(item => activeGenerations.includes(item.status));
  // Slow down only when nothing is being made, nothing has changed and nobody
  // has touched the page for a while. Anyone using it keeps the normal pace.
  function pollDelay() {
    resting = false;
    if (activeStates.includes(state?.state)) return 500;
    resting = !working() && now() - attentionAt >= restAfter;
    return resting ? restingDelay : normalDelay;
  }
  function schedule(token) {
    if (!current(token)) return;
    clearTimeout(timer);
    // An idle conversation nobody can see waits for the window to return.
    if (savingSettings.has(token) || (page?.hidden && !working())) return;
    timer = setTimeout(() => poll(token), pollDelay());
  }
  async function poll(token) {
    if (!current(token) || !sessionId) return;
    const request = ++sequence;
    polling = true;
    try { acceptPoll(await api(`/api/agent/sessions/${sessionId}`), token, request); }
    // Forget what was shown so the next success also clears the error.
    catch (error) { if (current(token)) { signature = ''; attentionAt = now(); onError(error); } }
    finally { polling = false; schedule(token); }
  }
  function refreshNow() {
    if (stopped || page?.hidden || polling || opening || !sessionId || !state || savingSettings.has(epoch)) return;
    clearTimeout(timer);
    void poll(epoch);
  }
  // Coming back to the window, or touching the page after a rest, shows the
  // latest state right away.
  function onVisibility() {
    if (page.hidden) return;
    attentionAt = now(); signature = '';
    refreshNow();
  }
  function onInput() {
    attentionAt = now();
    if (resting) { resting = false; refreshNow(); }
  }
  const inputOptions = { capture:true, passive:true };
  page?.addEventListener?.('visibilitychange', onVisibility);
  inputEvents.forEach(type => page?.addEventListener?.(type, onInput, inputOptions));
  async function history() {
    const token = epoch;
    const result = await api(`/api/agent/sessions?${agentProjectId?`agentProjectId=${encodeURIComponent(agentProjectId)}`:`projectId=${encodeURIComponent(projectId)}`}`);
    if (current(token)) onHistory(result.sessions);
    return result.sessions;
  }
  async function open(id = '', fresh = false, ready = Promise.resolve()) {
    const token = ++epoch, request = ++sequence;
    clearTimeout(timer);
    let session;
    opening += 1;
    try {
      [session] = await Promise.all([
        api(id ? `/api/agent/sessions/${id}` : '/api/agent/sessions', id ? undefined : { method:'POST', body:JSON.stringify({projectId,...(agentProjectId?{agentProjectId}:{}), fresh, ...(!fresh&&initialSkill?{skill:initialSkill}:{}), ...(!fresh&&initialModelPreferences?{modelPreferences:normalizeModelPreferences(initialModelPreferences)}:{}), ...(fresh&&agentProjectId&&sessionId?{previousSessionId:sessionId}:{})}) }),
        ready,
      ]);
    } catch (error) {
      // A failed navigation leaves the previous conversation open and live.
      if (current(token) && sessionId) schedule(token);
      throw error;
    } finally { opening -= 1; }
    if (!current(token)) return;
    // A new session in the same project can reuse the already loaded workspace.
    if (session.workspaceUnchanged) {
      session = {...state, ...session};
      delete session.workspaceUnchanged;
    }
    sessionId = session.id; pendingSend = null;
    accept(session, token, request); schedule(token);
    void history().catch(error => { if (current(token)) onError(error); });
  }
  async function start() {
    if (stopped) return;
    // Fetch configuration and saved content together, but publish only when
    // both are available so a partial response cannot reveal an empty canvas.
    const ready = api('/api/agent/config').then(value=>{if(!stopped)config=value;});
    try{await open(initialSessionId,false,ready);}
    catch(error){await ready;if(!stopped&&initialSessionId&&error.status===404)await open();else throw error;}
  }
  async function action(name, body = {}) {
    if (!sessionId) throw new Error('对话正在连接，请稍后重试');
    const token = epoch, request = ++sequence;
    const result = accept(await api(`/api/agent/sessions/${sessionId}/${name}`, { method:'POST', body:JSON.stringify(body) }), token, request);
    return result;
  }
  async function settings(value) {
    if (!sessionId) throw new Error('对话正在连接，请稍后重试');
    const token = epoch, request = ++sequence, previous = state;
    // Publish the choice immediately and ignore older in-flight polls. Pause
    // polling until saving settles so an old server value cannot flash back.
    clearTimeout(timer);
    savingSettings.set(token, (savingSettings.get(token) || 0) + 1);
    accepted = request;
    try {
      publish({...state, settings:{...state?.settings,...value}});
      return accept(await api(`/api/agent/sessions/${sessionId}/settings`, {method:'POST',body:JSON.stringify(value)}), token, request);
    } catch (error) {
      if (current(token) && accepted === request) {
        publish(previous);
      }
      throw error;
    } finally {
      const remaining = savingSettings.get(token) - 1;
      if (remaining) savingSettings.set(token, remaining);
      else savingSettings.delete(token);
      schedule(token);
    }
  }
  return {
    start, history, open: id => open(id), newConversation: () => open('', true),
    async send(text, selection = [], documents = [], modelPreferences = state?.settings?.modelPreferences, clientId) {
      const next={text,selection,documents,modelPreferences:normalizeModelPreferences(modelPreferences)};
      if (clientId) pendingSend = { clientId, ...next };
      if (!pendingSend || JSON.stringify({text:pendingSend.text,selection:pendingSend.selection,documents:pendingSend.documents||[],modelPreferences:pendingSend.modelPreferences}) !== JSON.stringify(next)) pendingSend = { clientId:crypto.randomUUID(), ...next };
      const result = await action('messages', pendingSend); pendingSend = null;
      void history().catch(() => {}); return result;
    },
    settings, interrupt: () => action('interrupt'), resume: () => action('resume'),
    approve: (approvalId, accepted) => action('approval', { approvalId, accepted }),
    dispose() { stopped = true; epoch++; clearTimeout(timer); page?.removeEventListener?.('visibilitychange', onVisibility); inputEvents.forEach(type => page?.removeEventListener?.(type, onInput, inputOptions)); },
  };
}
