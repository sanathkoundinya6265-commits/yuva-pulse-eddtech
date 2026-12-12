import { get, node } from './yuva-ui.mjs';
import './yuva-live.mjs';

if (window.parent !== window) connect();

function connect() {
  const pending = new Map();
  function request(action, args = {}) {
    const requestId = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        pending.delete(requestId);
        reject(new Error('Yuva Pulse did not respond. Check the backend connection and try again.'));
      }, args.operation === 'aiChat' ? 335_000 : args.operation === 'readAloud' ? 125_000 : 95_000);
      pending.set(requestId, { action, resolve, reject, timeout });
      parent.postMessage({ type: 'YuvaPulse:SYNC_REQUEST', requestId, action, args }, window.origin);
    });
  }
  window.yuvaBackend = { request };

  const dashboard = get('ypTrialParentDashboard');
  if (!get('ypLiveParent')) {
    dashboard.querySelector('.yp-dash-main').append(node('div', { id: 'ypLiveParent', className: 'yp-live-workspace' }));
  }
  const childDashboard = get('childDashboardPanel');
  document.body.append(childDashboard);
  const landing = get('getStartedPage');
  const pinSetup = get('ypSecurityOverlay');
  const pinVerify = get('ypPinVerifyOverlay');
  const screens = ['existingLogin', 'signupOptions', 'signupComplete'];
  const childButton = get('ypGoChildDashboard');
  const childSelector = () => get('ypLiveChildSelector');
  const status = node('p', { className: 'yp-live-status' });
  status.setAttribute('role', 'status');
  childButton.after(status);
  const introStatus = node('p', { className: 'yp-live-status' });
  introStatus.setAttribute('role', 'status');
  get('gsTrialHero')?.after(introStatus);
  let account;
  let mode = 'landing';
  let authGeneration = 0;
  let childPoll;
  let childGeneration = 0;
  let monitoring = false;
  let pinDraft = '';

  function dispatch(name, detail) { window.dispatchEvent(new CustomEvent(`yuva:${name}`, { detail })); }
  function notice(screen, message) {
    const section = get(screen);
    let output = section.querySelector('.yp-auth-status');
    if (!output) {
      output = node('p', { className: 'yp-auth-status' });
      output.setAttribute('role', 'status');
      section.append(output);
    }
    output.textContent = message;
  }
  function screen(next) {
    if (mode === 'child' && next !== 'child') {
      childGeneration++;
      clearInterval(childPoll);
      dispatch('child-ended');
    }
    if (mode === 'parent' && next !== 'parent') dispatch('parent-ended');
    mode = next;
    document.body.classList.toggle('intro-mode', next === 'landing');
    document.body.classList.toggle('yp-dashboard-mode', next === 'parent');
    document.body.classList.toggle('yp-child-mode', next === 'child');
    landing.classList.toggle('active', next === 'landing');
    landing.style.setProperty('display', next === 'landing' ? 'block' : 'none', 'important');
    for (const id of screens) get(id).classList.toggle('active', id === next);
    dashboard.hidden = next !== 'parent';
    dashboard.classList.toggle('active', next === 'parent');
    childDashboard.hidden = next !== 'child';
    childDashboard.classList.toggle('active', next === 'child');
    window.scrollTo(0, 0);
  }

  function toggleDialog(dialog, open, focus) {
    dialog.classList.toggle('open', open);
    dialog.setAttribute('aria-hidden', String(!open));
    if (open) focus?.focus();
  }
  function closeSetup() {
    pinDraft = '';
    get('ypPinFirst').value = '';
    get('ypPinConfirm').value = '';
    toggleDialog(pinSetup, false);
  }
  function closeVerify() {
    get('ypParentVerifyPin').value = '';
    toggleDialog(pinVerify, false);
  }
  function setup() {
    closeSetup();
    get('ypSecurityGate').hidden = true;
    get('ypSecurityDone').hidden = true;
    get('ypPinSetup').hidden = false;
    const confirmation = get('ypPinConfirm');
    confirmation.hidden = true;
    confirmation.labels[0].hidden = true;
    get('ypPinFirst').hidden = false;
    get('ypPinFirst').labels[0].hidden = false;
    get('ypPinStepOne').classList.add('current');
    get('ypPinStepTwo').classList.remove('current');
    get('ypPinStatus').textContent = '';
    get('ypPinSave').textContent = 'Continue';
    toggleDialog(pinSetup, true, get('ypPinFirst'));
  }
  function verify(message = '') {
    closeVerify();
    get('ypParentVerifyStatus').textContent = message;
    toggleDialog(pinVerify, true, get('ypParentVerifyPin'));
  }
  function withButton(id, output, operation) {
    const control = get(id);
    if (!control) return;
    control.addEventListener('click', async () => {
      control.disabled = true;
      if (output) output.textContent = '';
      try { await operation(); }
      catch (error) { if (output) output.textContent = error.message; }
      finally { control.disabled = false; }
    });
  }

  function renderTrial(trial = account?.trial, output = get('ypTrialTimerStatus')) {
    const end = Date.parse(trial?.ends_at);
    if (!Number.isFinite(end)) {
      output.textContent = 'Trial status is unavailable.';
      get('ypTrialClock').textContent = '—';
      return;
    }
    const seconds = Math.max(0, Math.ceil((end - Date.now()) / 1000));
    output.textContent = seconds ? `Trial ends ${new Date(end).toLocaleString()}.` : 'The trial has ended.';
    if (output === introStatus) return;
    get('ypTrialClock').textContent = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
      .map(value => String(value).padStart(2, '0')).join(':');
  }
  function accept(result) {
    account = result.profile;
    if (!account || !['pending_pin', 'active'].includes(account.status)) throw new Error('This parent account is unavailable.');
    return account;
  }
  async function accountFlow(signInScreen, register = false) {
    const generation = ++authGeneration;
    try {
      const state = await request('accountState');
      if (generation !== authGeneration || state.account_type === 'guest') return;
      const result = await request(register && state.account_type === 'unregistered' ? 'register' : 'account');
      if (generation !== authGeneration) return;
      accept(result);
      screen(signInScreen);
      notice(signInScreen, '');
      if (account.pin_configured) verify(); else setup();
    } catch (error) {
      if (generation !== authGeneration || (!register && error.status === 401)) return;
      if (!register) {
        introStatus.textContent = error.message;
        return;
      }
      const retryScreen = signInScreen === 'signupComplete' ? 'signupOptions' : signInScreen;
      screen(retryScreen);
      notice(retryScreen, error.message);
    }
  }

  window.addEventListener('message', event => {
    if (event.source !== parent || event.origin !== window.origin) return;
    const message = event.data;
    if (message?.type === 'YuvaPulse:SYNC_RESULT') {
      const entry = pending.get(message.requestId);
      if (!entry || entry.action !== message.action) return;
      clearTimeout(entry.timeout);
      pending.delete(message.requestId);
      if (message.ok) entry.resolve(message.data);
      else entry.reject(Object.assign(new Error(message.data?.message || 'Request failed.'), { status: message.data?.status }));
    } else if (message?.type === 'YuvaPulse:AUTH_SUCCESS') {
      void accountFlow(message.mode === 'signup' ? 'signupComplete' : 'existingLogin', true);
    } else if (message?.type === 'YuvaPulse:AUTH_ERROR') {
      notice(message.mode === 'signup' ? 'signupOptions' : 'existingLogin', message.message);
    } else if (message?.type === 'YuvaPulse:ACCOUNT_CHANGED') {
      ++authGeneration;
      account = undefined;
      closeSetup(); closeVerify(); screen('landing');
    }
  });

  withButton('ypPinSave', get('ypPinStatus'), async () => {
    const first = get('ypPinFirst');
    const confirmation = get('ypPinConfirm');
    if (!pinDraft) {
      if (!/^\d{6}$/.test(first.value)) throw new Error('Enter a six-digit PIN.');
      pinDraft = first.value;
      first.value = '';
      first.hidden = first.labels[0].hidden = true;
      confirmation.hidden = confirmation.labels[0].hidden = false;
      get('ypPinStepOne').classList.remove('current');
      get('ypPinStepTwo').classList.add('current');
      get('ypPinSave').textContent = 'Save Parent PIN';
      confirmation.focus();
      return;
    }
    const confirm_pin = confirmation.value;
    confirmation.value = '';
    if (confirm_pin !== pinDraft) throw new Error('The PINs must match.');
    await request('setupPin', { pin: pinDraft, confirm_pin });
    account.pin_configured = true;
    closeSetup();
    verify('PIN saved. Enter it to unlock the parent dashboard.');
  });
  withButton('ypVerifyParentPin', get('ypParentVerifyStatus'), async () => {
    const input = get('ypParentVerifyPin');
    const pin = input.value;
    input.value = '';
    if (!/^\d{6}$/.test(pin)) throw new Error('Enter the six-digit Parent PIN.');
    await request('verifyPin', { pin });
    const parentData = await request('parentDashboard');
    closeVerify();
    screen('parent');
    renderTrial();
    dispatch('parent-ready', { ...parentData, language: account?.language });
  });

  withButton('ypGoChildDashboard', status, async () => {
    const id = childSelector()?.value;
    if (!id) throw new Error('Choose a child profile first.');
    await request('enterChild', { child_id: id });
    try {
      const profile = await request('childDashboard');
      screen('child');
      switchTab('childHome');
      dispatch('child-ready', profile);
      childPoll = setInterval(checkChild, 30_000);
    } catch (error) {
      await request('returnToParent').catch(() => {});
      screen('existingLogin');
      verify(error.message);
    }
  });
  async function checkChild() {
    if (mode !== 'child' || monitoring || document.hidden) return;
    monitoring = true;
    const generation = childGeneration;
    try {
      const profile = await request('childDashboard');
      if (generation === childGeneration) dispatch('child-notices', profile);
    } catch (error) {
      if (generation === childGeneration && [401, 403, 404].includes(error.status)) {
        screen('existingLogin');
        verify(error.message);
      }
    } finally { monitoring = false; }
  }
  document.addEventListener('visibilitychange', checkChild);
  async function returnToParent() {
    try { await request('returnToParent'); }
    catch (error) { screen('existingLogin'); verify(error.message); return; }
    screen('existingLogin');
    verify();
  }
  for (const id of ['ypChildParentZone', 'ypLockParentDashboard']) withButton(id, null, returnToParent);
  function switchTab(view) {
    for (const tab of childDashboard.querySelectorAll('.yp-child-nav')) tab.classList.toggle('active', tab.dataset.childView === view);
    for (const panel of childDashboard.querySelectorAll('.yp-child-view')) panel.classList.toggle('active', panel.id === view);
  }
  childDashboard.addEventListener('click', event => {
    const tab = event.target.closest('[data-child-view]');
    if (tab) switchTab(tab.dataset.childView);
  });

  const signOut = node('button', { id: 'ypConnectedSignOut', type: 'button', className: 'yp-side-link', textContent: 'Sign out' });
  dashboard.querySelector('.yp-side-nav').append(signOut);
  withButton(signOut.id, status, async () => {
    try { await request('logout'); }
    finally { account = undefined; screen('landing'); }
  });
  const remoteLock = node('button', { id: 'ypConnectedRemoteLock', type: 'button', className: 'yp-side-link', textContent: 'Lock active child sessions' });
  childButton.before(remoteLock);
  withButton(remoteLock.id, status, async () => {
    await request('remoteLock');
    status.textContent = 'Active child sessions were locked.';
  });
  withButton('ypTrialBack', status, async () => {
    try { await request('lock'); }
    finally { screen('landing'); }
  });
  for (const id of ['ypSecurityClose', 'ypSecurityCancel']) get(id)?.addEventListener('click', closeSetup);
  get('ypPinVerifyClose').addEventListener('click', closeVerify);
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      if (pinVerify.classList.contains('open')) closeVerify();
      else if (pinSetup.classList.contains('open')) closeSetup();
    }
  });
  for (const [input, action] of [['ypPinFirst', 'ypPinSave'], ['ypPinConfirm', 'ypPinSave'], ['ypParentVerifyPin', 'ypVerifyParentPin']]) {
    get(input).addEventListener('keydown', event => { if (event.key === 'Enter') get(action).click(); });
  }
  for (const id of ['beginJourney', 'gsBeginBottom', 'gsSignupTop']) get(id)?.addEventListener('click', () => screen('signupOptions'));
  for (const id of ['resumeJourney', 'gsResumeHero', 'gsResumeBottom', 'gsLoginTop']) get(id)?.addEventListener('click', () => {
    screen('existingLogin');
    if (account?.pin_configured) verify();
    else if (account) setup();
  });
  for (const id of ['signupBack', 'loginBack']) get(id)?.addEventListener('click', event => { event.preventDefault(); screen('landing'); });
  for (const id of ['gsTrialHero', 'gsTrialPanel']) withButton(id, introStatus, async () => {
    if (account) { renderTrial(account.trial, introStatus); return; }
    const result = await request('startGuest');
    renderTrial(result.trial, introStatus);
  });
  get('finalJourneyCta')?.addEventListener('click', () => {
    if (account?.pin_configured) verify(); else if (account) setup();
  });
  get('ypSidebarSafetySecurity')?.addEventListener('click', () => get('ypConnectedSecurity')?.scrollIntoView());
  get('ypSidebarParentDashboard')?.addEventListener('click', () => window.scrollTo(0, 0));
  get('arenaLauncher')?.addEventListener('click', event => {
    event.stopImmediatePropagation();
    if (mode === 'parent') {
      get('ypConnectedAI')?.scrollIntoView();
    } else if (mode === 'child') {
      get('ypChildParentZone')?.click();
    } else {
      screen('existingLogin');
      notice('existingLogin', 'Sign in and unlock the Parent Dashboard to use Pulse Quantum AI.');
      if (account?.pin_configured) verify();
    }
  }, { capture: true });
  get('ypSidebarToggle')?.addEventListener('click', event => {
    const collapsed = dashboard.classList.toggle('yp-sidebar-collapsed');
    event.currentTarget.setAttribute('aria-expanded', String(!collapsed));
  });

  get('ypPinSetup').querySelector('.yp-security-small').textContent = 'Your Parent PIN is verified by Yuva Pulse.';
  pinVerify.querySelector('small').textContent = 'The server verifies your PIN and controls dashboard access.';
  dashboard.querySelector('.yp-trial-control > small').textContent = 'Trial dates are maintained by Yuva Pulse.';
  dashboard.querySelector('.yp-trial-banner div > span').textContent = 'Trial time runs continuously.';
  get('ypTrialStart').parentElement.hidden = true;
  get('ypTrialStart').parentElement.style.display = 'none';
  get('arenaLauncher').setAttribute('aria-label', 'Pulse Quantum AI');
  const brand = document.querySelector('.brand');
  get('gsBrandSlot')?.append(brand);
  for (const selector of ['main > .welcome', '#login', '.foot']) {
    const element = document.querySelector(selector);
    if (element) element.style.display = 'none';
  }
  const logo = brand?.querySelector('img')?.cloneNode(true);
  if (logo) get('ypSidebarLogo')?.append(logo);
  setInterval(() => { if (mode === 'parent') renderTrial(); }, 1000);
  screen('landing');
  void accountFlow('existingLogin');
}
