import { allowance, api, button, field, get, languages, node, panel, retryableSubmission, select, shown, task, translate } from "./yuva-ui.mjs";
import { mountGames } from "./yuva-games.mjs";

const classes = ["PP1", "PP2", ...Array.from({ length: 10 }, (_, n) => `Class ${n + 1}`)];
const pairs = items => items.map(item => [item, item]);
const row = (...items) => node("div", { className: "yp-live-row" }, items);
const list = items => node("ul", { className: "yp-live-list" }, items.map(text => node("li", { textContent: text })));
const text = value => node("p", { textContent: value });
const input = (value = "", props = {}) => node("input", { value, ...props });
const textarea = (value = "", props = {}) => node("textarea", { value, ...props });
const sync = (action, args) => window.yuvaBackend.request(action, args);
const noticeLabels = {
  writing_assignment: "A writing assignment is ready.",
  assignment_completed: "A writing assignment was completed.",
  gaming_override: "A parent approved extra gaming time today.",
  daily_limit_reached: "Daily gaming allowance reached.",
  one_minute_remaining: "One minute of gaming time remains.",
  five_minutes_remaining: "Five minutes of gaming time remain.",
};

function actionForm(fields, label, status, submit) {
  const send = node("button", { type: "submit", textContent: label });
  const form = node("form", { className: "yp-live-form" }, fields, send);
  form.onsubmit = event => {
    event.preventDefault();
    void task(status, submit, send, "Saved.");
  };
  return form;
}

function renderNotices(notices) {
  return notices?.length ? list(notices.map(item => noticeLabels[item.type] ?? item.type.replaceAll("_", " ")))
    : text("No notices.");
}

function profileForm(status, existing, saved) {
  const name = input(existing?.name, { required: true, maxLength: 60 });
  const dob = input(existing?.date_of_birth, { type: "date", required: true });
  const className = select(pairs(classes), existing?.school_class ?? "PP1");
  const language = select(pairs(languages), existing?.language ?? "English");
  const nickname = input(existing?.nickname ?? "", { maxLength: 24, pattern: "[A-Za-z][A-Za-z0-9_\\-]{1,23}" });
  const gaming = input("", { type: "checkbox", checked: existing?.gaming_allowed !== false });
  const gamingMinutes = input(existing?.gaming_limit_minutes ?? '', { type: 'number', min: 0, max: 90, step: 1 });
  const preferences = ["favorite_subjects", "dream_cars", "favorite_games", "gaming_genres", "favorite_sports",
    "indoor_games", "card_game", "interests", "learning_goals"];
  return actionForm([
    field("Name", name), field("Date of birth", dob), field("Class", className),
    field("Language", language), field("Nickname", nickname), field("Allow games", gaming), field('Daily gaming limit in minutes (optional)', gamingMinutes),
  ], existing ? "Save profile" : "Create profile", status, async () => {
    const prior = Object.fromEntries(preferences.filter(key => existing?.[key] !== undefined).map(key => [key, existing[key]]));
    const profile = { ...prior, name: name.value, date_of_birth: dob.value, school_class: className.value,
      language: language.value, nickname: nickname.value.trim() || null, gaming_allowed: gaming.checked,
      gaming_limit_minutes: gamingMinutes.value === '' ? null : Number(gamingMinutes.value) };
    const result = existing
      ? await api("editProfile", { id: existing.child_id, body: profile })
      : await sync("createChild", { profile });
    await saved(result.profile?.child_id ?? existing?.child_id);
  });
}

function consentPanel() {
  const view = panel("Privacy and guardian consent");
  const load = () => task(view.status, async () => {
    const [consent, policy] = await Promise.all([api("consent"), sync("policy")]);
    const disclosure = node("details", {}, node("summary", { textContent: "Read privacy policy" }),
      text(policy.purposes?.join(" · ") ?? ""), text(policy.retention ?? ""), text(policy.access ?? ""));
    if (policy.policy_document) disclosure.append(node("pre", { textContent: JSON.stringify(policy.policy_document, null, 2) }));
    view.body.replaceChildren(text(`Policy ${policy.version} · Guardian verification: ${consent.guardian_verification_complete ? "verified" : "pending"} · Consent: ${consent.status}`), disclosure);
    if (consent.status === "granted") {
      const confirm = input("", { type: "checkbox", required: true });
      view.body.append(actionForm(field("Withdraw consent and end active child sessions", confirm), "Withdraw consent", view.status, async () => {
        await api("withdrawConsent");
        await mountParent();
      }));
    }
    if (!policy.live_child_data_enabled || !consent.guardian_verification_complete) {
      view.body.append(text("Consent collection requires a finalized policy and a verified guardian."));
      return;
    }
    const values = {};
    const fields = Object.entries({
      guardian_confirmation: "I am the parent or legal guardian",
      privacy_policy_accepted: "I accept the current privacy policy",
      child_profile_storage: "Allow child profile storage",
      learning_data_storage: "Allow learning data storage",
      ai_conversation_storage: "Allow AI conversation storage",
      sensor_data_storage: "Allow sensor data storage",
      external_speech_processing: "Allow external speech processing",
    }).map(([key, label]) => {
      values[key] = input("", { type: "checkbox", checked: consent[key] === true, required: ["guardian_confirmation", "privacy_policy_accepted"].includes(key) });
      return field(label, values[key]);
    });
    view.body.append(actionForm(fields, "Save consent", view.status, async () => {
      await sync("saveConsent", { consent: Object.fromEntries(Object.entries(values).map(([key, control]) => [key, control.checked])) });
      await mountParent();
    }));
  });
  void load();
  return view.root;
}

function securityPanel() {
  const view = panel("Safety & Security");
  view.root.id = "ypConnectedSecurity";
  const load = () => task(view.status, async () => {
    const { privacy, parent_access, ble } = await api("securityOverview");
    view.body.replaceChildren(list([
      parent_access.parent_session_valid ? "Parent PIN verified" : "Parent session unavailable",
      `Privacy policy ${privacy.policy_version} · ${privacy.policy_finalized ? "Finalized" : "Draft"}`,
      `Registered BLE devices: ${ble.registered_device_count}`,
      `BLE cloud sync: ${ble.firebase_sync_enabled ? "Enabled" : "Disabled"}`,
    ]));
  });
  view.root.insertBefore(button("Refresh", load), view.body);
  const deletion = node('details', {}, node('summary', { textContent: 'Request account and data deletion' }));
  const confirmation = input('', { required: true, pattern: 'DELETE MY DATA', autocomplete: 'off' });
  deletion.append(text('A recent sign-in and a verified Parent PIN are required. A request locks the account and queues deletion.'),
    actionForm(field('Type DELETE MY DATA to confirm', confirmation), 'Request deletion', view.status, async () => {
      await sync('deleteRequest', { confirmation: confirmation.value });
    }));
  view.root.append(deletion);
  void load();
  return view.root;
}

function summaryPanel(child) {
  const view = panel("Learning and rewards");
  const load = () => task(view.status, async () => {
    const summary = await api("summary", { id: child.child_id });
    const wallet = summary.wallet;
    const progress = summary.learning_progress;
    if (!view.root.isConnected) return;
    const cards = document.querySelectorAll('.yp-parent-summary > strong');
    if (cards.length >= 2) {
      cards[0].textContent = progress ? String(progress.total_activities) : 'Unavailable';
      cards[1].textContent = (child.favorite_subjects ?? []).join(', ') || 'No subjects selected';
    }
    view.body.replaceChildren(
      list([
        `XP ${shown(wallet?.xp)} · Level ${shown(wallet?.level)} · Diamonds ${shown(wallet?.diamonds)}`,
        `Gaming · ${allowance(summary.gaming?.remaining_seconds)} remaining of ${allowance(summary.gaming?.daily_limit_seconds)}`,
        progress ? `Learning · ${shown(progress.total_activities)} activities · ${shown(progress.overall_accuracy)}% accuracy`
          : "Learning progress unavailable. Check learning consent.",
      ]),
      renderNotices(summary.notices),
    );
    if (summary.gaming?.daily_limit_seconds > 0) {
      const extra = input(String(summary.gaming.override_minutes), { type: "number", min: 0, max: 90, required: true });
      view.body.append(actionForm(field("Extra gaming minutes for today", extra), "Save override", view.status, async () => {
        await api("gamingOverride", { id: child.child_id, body: { extra_minutes: Number(extra.value) } });
        await load();
      }));
    }
  });
  view.root.insertBefore(button("Refresh", load), view.body);
  void load();
  return view.root;
}

function mountChildTab(tab, ...content) {
  const section = get(tab);
  if (!section) return;
  const live = node('div', { className: 'yp-live-workspace yp-connected-child-panel' }, content);
  section.append(live);
}

function assignmentsPanel(id, childMode = false, language = "English") {
  const view = panel(translate(language, "Assignments"));
  const load = () => task(view.status, async () => {
    const { assignments } = await api("assignments", { id });
    view.body.replaceChildren();
    if (!assignments.length) view.body.append(text("No writing assignments."));
    for (const item of assignments) {
      const options = { id, item: item.assignment_id };
      const section = node("div", { className: "yp-live-item" }, node("h4", { textContent: item.title }), text(`${item.instructions} · ${item.status} · ${item.percent}%`));
      const status = node("p", { className: "yp-live-status" });
      status.setAttribute("role", "status");
      if (childMode && item.percent < 100) {
        const writing = textarea("", { required: true, maxLength: 10000 });
        const started = performance.now();
        let pending;
        section.append(text("Write here to count words. Only the word count and practice duration are saved."),
          actionForm(field("Your writing", writing), "Submit and complete", status, async () => {
            const current = writing.value.trim();
            if (!current) throw new Error("Write something before submitting.");
            if (!pending) pending = {
              request_id: crypto.randomUUID(), words_written: current.split(/\s+/u).length,
              duration_seconds: Math.max(1, Math.min(7200, Math.round((performance.now() - started) / 1000))),
            };
            writing.readOnly = true;
            await api("writingSession", { ...options, body: pending });
            await api("completeAssignment", options);
            await load();
          }));
      } else if (!childMode && item.status !== "archived") {
        if (item.status !== "completed") section.append(assignmentForm(status, item, async body => {
          await api("editAssignment", { ...options, body }); await load();
        }));
        section.append(button("Archive", e => task(status, async () => { await api("archiveAssignment", options); await load(); }, e.currentTarget)));
      }
      section.append(status);
      view.body.append(section);
    }
    if (!childMode) {
      view.body.append(assignmentForm(view.status, {}, async body => { await api("createAssignment", { id, body }); await load(); }));
      const analytics = node("div", {});
      view.body.append(button("Load writing history", e => task(view.status, async () => {
        const { summary, sessions } = await api("writingHistory", { id });
        analytics.replaceChildren(text(`${summary.session_count} sessions · ${summary.practice_minutes} minutes · ${summary.words_written} words · Self-reported`),
          list(sessions.map(session => `${new Date(session.created_at).toLocaleDateString()} · ${session.words_written} words · ${allowance(session.duration_seconds)}`)));
      }, e.currentTarget)), analytics);
    }
  });
  const refresh = button(translate(language, "Refresh"), load);
  view.root.insertBefore(refresh, view.body);
  void load();
  return view.root;
}

function activityHistory(id) {
  const view = panel('Learning history');
  view.body.append(button('Load activities', event => task(view.status, async () => {
    const { activities } = await api('learningHistory', { id });
    const entries = activities.map(activity => `${activity.activity_name} · ${activity.subject} · ${shown(activity.correct_answers)}/${shown(activity.total_questions)} correct`);
    view.body.replaceChildren(entries.length ? list(entries) : text('No learning sessions recorded.'));
  }, event.currentTarget)));
  return view.root;
}

function assignmentForm(status, item, submit) {
  const title = input(item.title ?? "", { required: true, maxLength: 120 });
  const instructions = textarea(item.instructions ?? "", { required: true, maxLength: 2000 });
  return actionForm([field("Assignment title", title), field("Instructions", instructions)], item.assignment_id ? "Save assignment" : "Create assignment",
    status, () => submit({ title: title.value, instructions: instructions.value }));
}

function rewardsPanel(id, childMode = false, language = "English") {
  const view = panel(translate(language, "Rewards"));
  const load = () => task(view.status, async () => {
    const [walletResult, historyResult, inventoryResult] = await Promise.allSettled([
      api("wallet", { id }), api("rewardHistory", { id }), api("avatarInventory", { id }),
    ]);
    const unavailable = result => text(result.reason?.message ?? "Unavailable");
    const wallet = walletResult.value?.wallet;
    const inventory = inventoryResult.value;
    view.body.replaceChildren(wallet ? text(`XP ${shown(wallet.xp)} · Level ${shown(wallet.level)} · Diamonds ${shown(wallet.diamonds)}`) : unavailable(walletResult));
    view.body.append(historyResult.status === "fulfilled"
      ? (historyResult.value.history.length
        ? list(historyResult.value.history.map(entry => entry.xp !== undefined
          ? `+${entry.xp} XP · ${entry.type.replaceAll("_", " ")}` : `−${entry.price} ${entry.currency} · ${entry.type.replaceAll("_", " ")}`))
        : text("No reward transactions."))
      : unavailable(historyResult));
    if (!inventory) { view.body.append(unavailable(inventoryResult)); return; }
    const owned = new Set(inventory.owned_heroes.map(hero => hero.id));
    const heroes = childMode ? inventory.owned_heroes : (await api("avatarCatalog")).heroes;
    view.body.append(text(`Equipped avatar: ${heroes.find(hero => hero.id === inventory.equipped_hero)?.name ?? "Unavailable"}`));
    if (heroes.length) {
      const chooser = select(heroes.map(hero => [hero.id, `${hero.name}${owned.has(hero.id) ? " · owned" : ` · ${hero.price} ${hero.currency}`}`]), inventory.equipped_hero ?? heroes[0].id);
      view.body.append(field(childMode ? "Owned avatars" : "Choose avatar", chooser));
      if (!childMode) {
        const buy = button("Purchase", event => task(view.status, async () => {
          await api("purchaseAvatar", { body: { child_id: id, hero_id: chooser.value } }); await load();
        }, event.currentTarget));
        const equip = button("Equip", event => task(view.status, async () => {
          await api("equipAvatar", { body: { child_id: id, hero_id: chooser.value } }); await load();
        }, event.currentTarget));
        const controls = () => { buy.disabled = owned.has(chooser.value); equip.disabled = !owned.has(chooser.value) || chooser.value === inventory.equipped_hero; };
        chooser.onchange = controls;
        controls();
        view.body.append(row(buy, equip));
      }
    }
  });
  view.root.insertBefore(button(translate(language, "Refresh"), load), view.body);
  void load();
  return view.root;
}

function customizationPanel(id) {
  const view = panel('Outfits and tables');
  const load = () => task(view.status, async () => {
    const [catalog, inventory] = await Promise.all([api('customizationCatalog'), api('customizationInventory', { id })]);
    view.body.replaceChildren();
    for (const { title, items, owned, equipped, buy, equip } of [
      { title: 'Outfit', items: catalog.outfits, owned: inventory.outfits, equipped: inventory.equipped_outfit, buy: 'purchaseOutfit', equip: 'equipOutfit' },
      { title: 'Table', items: [catalog.starter_table, ...catalog.tables], owned: inventory.tables, equipped: inventory.equipped_table, buy: 'purchaseTable', equip: 'equipTable' },
    ]) {
      const ownedIds = new Set(owned.map(item => item.id));
      const choice = select(items.map(item => [item.id, `${item.name} · ${ownedIds.has(item.id) ? 'Owned' : `${item.price} ${item.currency}`}`]), equipped);
      const run = (operation, event) => task(view.status, async () => {
        await api(operation, { body: { child_id: id, item_id: choice.value } });
        await load();
      }, event.currentTarget);
      const purchase = button('Purchase', event => run(buy, event));
      const equipItem = button('Equip', event => run(equip, event));
      choice.onchange = () => {
        purchase.disabled = ownedIds.has(choice.value);
        equipItem.disabled = !ownedIds.has(choice.value) || choice.value === equipped;
      };
      choice.onchange();
      view.body.append(row(field(title, choice), purchase, equipItem));
    }
  });
  void load();
  return view.root;
}

function projectsPanel(id, childMode = false) {
  const view = panel("AppSpark");
  const load = () => task(view.status, async () => {
    const [catalog, result] = await Promise.all([api("projectMilestones"), api("projects", { id })]);
    view.body.replaceChildren(text(`Project milestones: ${catalog.total_milestones}`));
    if (!result.projects.length) view.body.append(text("No projects yet."));
    for (const project of result.projects) {
      const milestone = project.progress.current_milestone;
      const instructions = catalog.milestones.find(item => item.number === milestone);
      const status = node("p", { className: "yp-live-status" });
      status.setAttribute("role", "status");
      const section = node("div", { className: "yp-live-item" }, node("h4", { textContent: project.project_name }),
        text(project.description || ""), text(`${project.progress.progress_percentage}% complete · ${(project.publication_status ?? "private").replaceAll("_", " ")}`));
      if (!childMode && (project.publication_status ?? "private") === "private") {
        const name = input(project.project_name, { required: true, maxLength: 100 });
        const description = textarea(project.description ?? "", { maxLength: 2000 });
        const details = node("details", {}, node("summary", { textContent: "Edit project details" }),
          actionForm([field("Project name", name), field("Description", description)], "Save details", status, async () => {
            await api("editProject", { item: project.project_id, body: { child_id: id, project_name: name.value, description: description.value } });
            await load();
          }));
        section.append(details);
      }
      if (milestone && instructions) section.append(text(`${instructions.title} · ${instructions.task}`));
      if (milestone && !childMode) {
        const draft = textarea(project.drafts?.[String(milestone)] ?? "", { maxLength: 10000 });
        const args = () => ({ item: project.project_id, body: { child_id: id, milestone_number: milestone, content: draft.value } });
        section.append(field("Milestone draft", draft), row(
          button("Save draft", e => task(status, () => api("saveProject", args()), e.currentTarget, "Draft saved.")),
          button("Complete milestone", e => task(status, async () => { await api("completeMilestone", args()); await load(); }, e.currentTarget))));
      } else if (!childMode && project.progress.completed) {
        const pending = project.publication_status === "pending_review";
        section.append(button(pending ? "Withdraw submission" : "Submit for review", e => task(status, async () => {
          await api("publishProject", { item: project.project_id, body: { child_id: id, action: pending ? "withdraw" : "submit" } }); await load();
        }, e.currentTarget)));
      }
      section.append(status);
      view.body.append(section);
    }
    if (!childMode) {
      const name = input("", { required: true, maxLength: 100 });
      const description = textarea("", { maxLength: 2000 });
      view.body.append(actionForm([field("Project name", name), field("Description", description)], "Create project", view.status, async () => {
        await api("createProject", { body: { child_id: id, project_name: name.value, description: description.value } }); await load();
      }));
    } else { view.body.append(text("Open Parent Zone for project editing and review submissions.")); }
    if (!catalog.viewer_reward_policy?.enabled) view.body.append(text("Viewer rewards are pending approval."));
  });
  view.root.insertBefore(button("Refresh", load), view.body);
  void load();
  return view.root;
}

function subscriptionPanel() {
  const view = panel("Subscriptions");
  const load = () => task(view.status, async () => {
    const [plans, current, payment] = await Promise.all([api("plans"), api("subscription"), api('paymentStatus')]);
    const subscription = current.subscription;
    view.body.replaceChildren(text(`${subscription.plan_name} · ${subscription.active ? "Active" : "Expired"}${subscription.expires_at
      ? " · " + new Date(subscription.expires_at).toLocaleDateString() : ""}`),
      text(`AppSpark projects remaining: ${shown(current.appspark?.projects_remaining)}`));
    const paidPlans = [...plans.paid_plans, ...plans.all_inclusive_packages];
    for (const plan of paidPlans) {
      view.body.append(node("div", { className: "yp-live-item" },
        node("strong", { textContent: plan.name }), text(`₹${shown(plan.price_inr)} · Inferno ${plan.features.infreno_play_table ? "included" : "locked"} · AppSpark ${plan.features.appspark_studio ? "included" : "locked"}`)));
    }
    const choice = select(paidPlans.map(plan => [plan.id, plan.name]));
    const quote = text('');
    const history = node('div', {});
    const checkout = node('div', {});
    const retry = retryableSubmission();
    async function loadHistory() {
      const { orders } = await api('orderHistory');
      history.replaceChildren(orders.length ? node('ul', { className: 'yp-live-list' }, orders.map(order => node('li', {},
        `${order.product_name} · ₹${order.amount_inr} · ${order.status.replaceAll('_', ' ')}`,
        order.sandbox && order.status === 'sandbox_pending' && payment.sandbox_enabled ? button('Cancel test checkout', event => task(view.status, async () => {
          await api('cancelSandboxOrder', { id: order.order_id });
          checkout.replaceChildren();
          await loadHistory();
        }, event.currentTarget)) : null))) : text('No orders recorded.'));
    }
    view.body.append(actionForm(field('Plan', choice), 'Get price estimate', view.status, async () => {
      const amount = await api('subscriptionQuote', { body: { plan_id: choice.value } });
      quote.textContent = `₹${amount.first_payment_inr} initial · ₹${amount.renewal_price_inr} renewal. Taxes and shipping pending.`;
    }), quote, button('Transaction history', event => task(view.status, loadHistory, event.currentTarget)), history);
    if (payment.sandbox_enabled) view.body.append(button('Create Razorpay test checkout', event => task(view.status, async () => {
      const result = await api('sandboxOrder', { body: retry.prepare({ product_type: 'subscription', product_id: choice.value }) });
      if (result.checkout_url) checkout.replaceChildren(node('a', { href: result.checkout_url, target: '_blank', rel: 'noopener noreferrer', textContent: 'Open Razorpay test checkout' }));
      else checkout.replaceChildren(text('This test checkout is closed. See transaction history.'));
      retry.complete();
    }, event.currentTarget)), checkout, text('Test payments use sandbox funds and do not activate subscriptions.'));
    else view.body.append(text('Checkout requires verified payment configuration.'));
  });
  void load();
  return view.root;
}

function aiPanel(language, signal) {
  const view = panel("Pulse Quantum AI");
  view.root.id = "ypConnectedAI";
  const credits = text("Loading credit balance…");
  let cost;
  const turns = [];
  async function balance() {
    try {
      const [wallet, configuration] = await Promise.all([api('aiBalance'), cost ? { text_request_credits: cost } : api('aiCreditConfig')]);
      cost = configuration.text_request_credits;
      credits.textContent = `${shown(wallet.available_credits ?? wallet.total_credits_remaining)} credits available · ${shown(cost)} per eligible text chat${wallet.metering_enabled ? "" : " · Metering disabled"}`;
    } catch (error) { credits.textContent = error.message; }
  }
  const query = textarea("", { required: true, maxLength: 2000 });
  const response = node('div', {});
  response.setAttribute("aria-live", "polite");
  const retry = retryableSubmission();
  const form = actionForm(field("Message", query), "Send", view.status, async () => {
    const message = query.value.trim();
    try {
      const result = await api('aiChat', { body: retry.prepare({ message, language, history: turns.slice(-8) }) });
      retry.complete();
      const simulated = result.simulated === true || result.source === 'simulation';
      turns.push({ role: 'user', content: message }, { role: 'assistant', content: result.answer.slice(0, 2000) });
      if (turns.length > 8) turns.splice(0, turns.length - 8);
      response.append(text(`You · ${message}`), text(`${simulated ? 'Simulated AI response' : 'Pulse Quantum AI'} · ${result.answer}`));
      if (response.childElementCount > 8) {
        response.firstElementChild.remove();
        response.firstElementChild.remove();
      }
      query.value = '';
    } finally { await balance(); }
  });
  const history = node('div', {});
  view.body.append(credits, form, response, button('Credit history', e => task(view.status, async () => {
    const result = await api('aiHistory');
    history.replaceChildren(result.history.length ? list(result.history.map(entry =>
      `${new Date(entry.created_at).toLocaleString()} · ${shown(entry.credits_deducted)} credits`)) : text('No credit usage yet.'));
  }, e.currentTarget)), history);
  void balance();
  window.addEventListener('yuva:credit-change', balance, { signal });
  return view.root;
}

function speechPanel(language, signal) {
  const view = panel('Read Aloud');
  const retry = retryableSubmission();
  let objectUrl;
  const player = node('audio', { controls: true, hidden: true });
  signal.addEventListener('abort', () => { player.pause(); if (objectUrl) URL.revokeObjectURL(objectUrl); });
  void task(view.status, async () => {
    const status = await api('speechStatus');
    if (!status.read_aloud_enabled) { view.body.append(text('Speech processing is unavailable.')); return; }
    const passage = textarea('', { required: true, maxLength: 5000 });
    const voice = select([['female', 'Female'], ['male', 'Male']]);
    view.body.append(text(`Uses ${status.credits_per_generation} credits after speech is generated. Text is sent to the speech provider when permitted.`),
      actionForm([field('Text to read', passage), field('Voice', voice)], 'Generate audio', view.status, async () => {
        const result = await api('readAloud', { body: retry.prepare({ text: passage.value.trim(), voice: voice.value, language }) });
        retry.complete();
        if (signal.aborted) return;
        if (objectUrl) URL.revokeObjectURL(objectUrl);
        objectUrl = URL.createObjectURL(result.audio);
        player.src = objectUrl;
        player.hidden = false;
        window.dispatchEvent(new Event('yuva:credit-change'));
      }), player);
  });
  return view.root;
}

function blePanel(child) {
  const view = panel("Wristband and stylus");
  const address = input("", { placeholder: "BLE device address" });
  const results = node("div", {});
  const details = node("div", {});
  const registrations = node("div", {});
  const type = select([["wristband", "Wristband"], ["stylus", "Stylus"]]);
  const current = () => {
    const value = address.value.trim();
    if (!value) throw new Error("Choose a device or enter its address.");
    return value;
  };
  async function status() {
    const result = await api("bleStatus");
    const devices = result.connected_devices ?? [];
    details.replaceChildren(text(devices.length ? devices.map(device =>
      `${device.address} · ${device.connected ? "Connected" : device.auto_reconnecting ? "Reconnecting" : "Disconnected"}`).join(" · ") : "No connected devices."),
    text(result.firebase_storage_enabled ? "Cloud synchronization enabled." : "Cloud synchronization disabled."));
  }
  async function registered() {
    const { devices } = await api("bleRegistered");
    registrations.replaceChildren(devices.length ? list(devices.map(device =>
      `${device.device_type} · ${device.address} · ${device.status}`)) : text("No registered devices."));
  }
  async function telemetry(operation) {
    const id = current();
    const data = await api("bleServices", { id });
    const sensor = data.services.flatMap(service => service.characteristics).find(c => c.uuid.toLowerCase() === "7b100002-7a10-4b20-9010-123456789abc");
    if (!sensor) throw new Error("Signed sensor characteristic unavailable.");
    await api(operation, { body: { address: id, characteristic_handle: sensor.handle } });
    await status();
  }
  const requestDevice = (label, operation) => button(label, e => task(view.status, async () => {
    await api(operation, { body: { address: current() } }); results.replaceChildren(); await status();
  }, e.currentTarget));
  view.body.append(field("Device address", address), row(
    button("Scan", e => task(view.status, async () => {
      const scan = await api("bleScan");
      const devices = scan.devices ?? [];
      const options = select(devices.map(device => [device.address, device.name || device.address]));
      if (options.value) address.value = options.value;
      options.onchange = () => { address.value = options.value; };
      results.replaceChildren(devices.length ? field("Discovered devices", options) : text("No allowed devices found."));
    }, e.currentTarget)),
    requestDevice("Connect", "bleConnect"), requestDevice("Reconnect", "bleReconnect"), requestDevice("Disconnect", "bleDisconnect"),
    button("Start telemetry", e => task(view.status, () => telemetry("bleSubscribe"), e.currentTarget)),
    button("Stop telemetry", e => task(view.status, () => telemetry("bleUnsubscribe"), e.currentTarget)),
    button("Read packets", e => task(view.status, async () => {
      const data = await api("bleData", { id: current() });
      const packets = data.packets.filter(packet => packet.signature_verified && packet.sensor_data);
      results.replaceChildren(text(packets.length ? "Signed BLE packets · Measurement source unverified; values may be simulated." : "No verified device packets."),
        packets.length ? node("pre", { textContent: JSON.stringify(packets.slice(-5).map(packet => packet.sensor_data), null, 2) }) : null);
    }, e.currentTarget)),
    child ? button("Sync to selected profile", e => task(view.status, async () => {
      const result = await api("bleSync", { body: { address: current(), child_id: child.child_id } });
      results.replaceChildren(text(`Synchronization: ${shown(result.status ?? result.stored_count)}`));
    }, e.currentTarget)) : null,
    button("Refresh devices", e => task(view.status, status, e.currentTarget)),
  ), details, results);
  view.body.append(row(
    button("Registered devices", e => task(view.status, registered, e.currentTarget)),
    child ? field("Device type", type) : null,
    child ? button("Register to selected profile", e => task(view.status, async () => {
      await api("bleRegister", { body: { address: current(), child_id: child.child_id, device_type: type.value } });
      await registered();
    }, e.currentTarget)) : null,
    button("Remove registration", e => task(view.status, async () => {
      await api("bleUnregister", { body: { address: current() } });
      await registered();
    }, e.currentTarget)),
  ), registrations);
  if (child) {
    const history = node('div', {});
    view.body.append(button('Load stored sensor summaries', event => task(view.status, async () => {
      const result = await api('sensorHistory', { id: child.child_id });
      history.replaceChildren(result.records.length ? list(result.records.map(record =>
        `${record.device_type ?? 'Sensor'} · ${new Date(record.created_at).toLocaleString()} · ${record.summary?.sample_count ?? 'Unknown'} samples · Measurement source unverified`)) : text('No sensor summaries stored.'));
    }, event.currentTarget)), history);
  }
  void task(view.status, status);
  return view.root;
}

function learningPanel(profile) {
  const view = panel("Learning practice");
  const easy = profile.age !== null && profile.age < 6;
  const answer = input("", { type: "number", required: true });
  const output = text("");
  const started = performance.now();
  let recorded = false;
  let pending;
  view.body.append(actionForm(field(easy ? "What is 1 + 2?" : "What is 3 × 4?", answer), "Submit answer", view.status, async () => {
    if (recorded) return;
    const correct = Number(answer.value) === (easy ? 3 : 12);
    pending ??= { request_id: crypto.randomUUID(), child_id: profile.child_id, activity_name: "Number practice", subject: "Mathematics",
      total_questions: 1, correct_answers: Number(correct), time_taken_seconds: Math.min(86400, (performance.now() - started) / 1000) };
    answer.readOnly = true;
    await api("learningActivity", { body: pending });
    recorded = true;
    answer.readOnly = true;
    output.textContent = correct ? "Correct. Practice recorded." : "Practice recorded. Try the calculation again on paper.";
  }), output);
  view.body.append(button("Learning progress", e => task(view.status, async () => {
    const result = await api("learningProgress", { id: profile.child_id });
    const progress = result.progress ?? result;
    output.textContent = `${shown(progress.total_activities)} activities · ${shown(progress.overall_accuracy)}% accuracy`;
  }, e.currentTarget)));
  return view.root;
}

let stopGames;
let parentLanguage = "English";
const resetParentCards = () => document.querySelectorAll('.yp-parent-summary > strong').forEach((card, index) => {
  card.textContent = ['Waiting for first activity', 'Not observed yet', 'Not available yet'][index] ?? 'Unavailable';
});
let childSequence = 0;
let parentSequence = 0;
let parentControls;
let childControls;
let childNotices;
const originalTabs = new Map();

async function mountParent(event) {
  if (languages.includes(event?.detail?.language)) parentLanguage = event.detail.language;
  const root = get("ypLiveParent");
  const generation = ++parentSequence;
  parentControls?.abort();
  parentControls = new AbortController();
  const { signal } = parentControls;
  ++childSequence;
  root.replaceChildren();
  const profiles = panel("Child profiles");
  root.append(profiles.root);
  const selected = node("div", { className: "yp-live-grid" });
  const extras = node("div", { className: "yp-live-grid" });
  const chooser = select([["", "Select a child"]]);
  chooser.id = "ypLiveChildSelector";
  async function load(preferred = chooser.value) {
    const update = async () => {
      const result = await sync("children");
      if (generation !== parentSequence) return;
      const children = result.children ?? [];
      chooser.replaceChildren(node("option", { value: "", textContent: "Select a child" }),
        ...children.map(child => node("option", { value: child.child_id, textContent: child.nickname || child.name })));
      chooser.value = children.some(child => child.child_id === preferred) ? preferred : children.length === 1 ? children[0].child_id : "";
      function show() {
        const child = children.find(profile => profile.child_id === chooser.value);
        selected.replaceChildren();
        resetParentCards();
        if (child) {
          const edit = panel("Edit selected profile");
          edit.body.append(profileForm(edit.status, child, load));
          selected.append(edit.root, summaryPanel(child), assignmentsPanel(child.child_id), activityHistory(child.child_id),
            rewardsPanel(child.child_id), customizationPanel(child.child_id), projectsPanel(child.child_id), blePanel(child));
        } else { selected.append(text("Create a profile to display learning, rewards and gaming information."), blePanel()); }
      }
      chooser.onchange = show;
      show();
    };
    await task(profiles.status, update);
  }
  const language = select(pairs(languages), parentLanguage);
  const languageStatus = node("p", { className: "yp-live-status" });
  language.onchange = () => task(languageStatus, async () => {
    await api("parentLanguage", { body: { language: language.value } });
    parentLanguage = language.value;
    await mountParent();
  });
  profiles.body.append(row(field(translate(parentLanguage, "Language"), language), field("Selected child", chooser),
    button(translate(parentLanguage, "Refresh"), () => load())), languageStatus, profileForm(profiles.status, undefined, load));
  root.append(selected, extras);
  extras.append(consentPanel(), securityPanel(), subscriptionPanel(), aiPanel(parentLanguage, signal), speechPanel(parentLanguage, signal));
  await load();
}

async function mountChild(profile) {
  const generation = ++childSequence;
  ++parentSequence;
  stopGames?.();
  childControls?.abort();
  childControls = new AbortController();
  const { signal } = childControls;
  get("ypLiveParent").replaceChildren();
  const language = profile.language ?? "English";
  for (const item of document.querySelectorAll("[data-child-view] span")) {
    if (!originalTabs.has(item)) originalTabs.set(item, item.textContent);
    item.textContent = translate(language, originalTabs.get(item));
  }
  const id = profile.child_id;
  const home = get("childHome");
  const shell = get("childDashboardPanel");
  const bell = shell.querySelector('[aria-label="Notifications"]');
  const diamond = shell.querySelector('.kid-gem b');
  const level = home.querySelector('.kid-journey-main strong');
  const xp = home.querySelector('.kid-journey-bar small');
  const xpBar = home.querySelector('.kid-journey-bar i');
  const completed = get('ypChildXpValue');
  const accuracy = home.querySelector('.kid-mid article:nth-child(3) > strong');
  get('ypChildDisplayName').textContent = profile.display_name || 'Explorer';
  get('ypWelcomeChildName').textContent = `${profile.display_name || 'Explorer'}!`;
  shell.querySelector('.kid-coin').hidden = true;
  shell.querySelector('.kid-gem button').hidden = true;
  diamond.textContent = '—';
  level.textContent = 'Level —';
  xp.textContent = completed.textContent = accuracy.textContent = '—';
  xpBar.style.width = '0%';
  home.querySelector('.kid-mid article:nth-child(2) > strong').textContent = '—';
  const status = panel(translate(language, "Home"));
  status.root.id = 'ypLiveChildHome';
  const notices = node('div', { id: 'ypConnectedNotices' });
  const time = text('');
  childNotices = state => {
    const items = state.notices;
    const count = items?.length ?? 0;
    const badge = bell.querySelector('em');
    badge.textContent = String(count);
    badge.setAttribute('aria-label', `${count} notifications`);
    notices.replaceChildren(renderNotices(items));
    time.textContent = `Game allowance remaining: ${allowance(state.gaming?.remaining_seconds)}`;
  };
  childNotices(profile);
  bell.addEventListener('click', () => {
    shell.querySelector('.yp-child-nav[data-child-view="childHome"]').click();
    notices.scrollIntoView();
  }, { signal });
  status.body.append(text(`Class: ${shown(profile.school_class)} · Age: ${shown(profile.age)} · ${language}`),
    time, notices);
  home.append(status.root);
  mountChildTab('childActivities', learningPanel(profile), assignmentsPanel(id, true, language), projectsPanel(id, true));
  const games = get("childGames");
  if (games) {
    games.querySelector('.yp-game-note').textContent = 'Create a private room or join with a room code.';
    const host = node('div', { id: 'ypLiveGames' });
    games.append(host);
    const gameKeys = { Ludo: 'ludo_dude', Chess: 'yuva_blitzers', 'Yuva Blitzers': 'yuva_blitzers', Inferno: 'inferno' };
    const controls = mountGames(host, id);
    stopGames = controls.stop;
    for (const card of games.querySelectorAll('[data-game]')) {
      card.addEventListener('click', () => { controls.choose(gameKeys[card.dataset.game]); host.scrollIntoView(); }, { signal });
    }
  }
  mountChildTab('childBadges', rewardsPanel(id, true, language));
  const progress = panel("Learning progress");
  mountChildTab('childProgress', progress.root, activityHistory(id));
  const progressValues = get('childProgress')?.querySelectorAll('.yp-child-progress-panel strong');
  progressValues?.forEach(value => { value.textContent = '—'; });
  void task(progress.status, async () => {
    const result = await api("learningProgress", { id });
    const data = result.progress ?? result;
    if (generation !== childSequence) return;
    completed.textContent = shown(data.total_activities);
    accuracy.textContent = Number.isFinite(data.overall_accuracy) ? `${data.overall_accuracy}%` : '—';
    progress.body.append(text(`${shown(data.total_activities)} activities · ${shown(data.overall_accuracy)}% accuracy`));
  });
  void task(status.status, async () => {
    const { wallet } = await api('wallet', { id });
    if (generation !== childSequence) return;
    diamond.textContent = shown(wallet.diamonds);
    level.textContent = `Level ${shown(wallet.level)}`;
    xp.textContent = `${shown(wallet.xp)} XP`;
    xpBar.style.width = `${Math.min(100, Math.max(0, Number(wallet.level_progress_percentage) || 0))}%`;
    if (progressValues?.length >= 2) {
      progressValues[0].textContent = `Level ${shown(wallet.level)}`;
      progressValues[1].textContent = `${shown(wallet.xp)} XP`;
    }
  });
  const avatar = panel("Equipped avatar");
  mountChildTab('childProfile', avatar.root);
  for (const id of ['ypChildPhotoChoose', 'ypChildPhotoRemove', 'ypPhotoPosition']) {
    const control = get(id);
    if (control) control.disabled = true;
  }
  const photoStatus = get('ypChildPhotoStatus');
  if (photoStatus) photoStatus.textContent = 'Connected profile photo upload is unavailable.';
  try {
    const inventory = await api("avatarInventory", { id });
    if (generation !== childSequence || !document.body.classList.contains("yp-child-mode")) return;
    avatar.body.append(text(inventory.owned_heroes.find(hero => hero.id === inventory.equipped_hero)?.name ?? "Unavailable"));
  } catch (error) { if (generation === childSequence) avatar.status.textContent = error.message; }
}

if (window.parent !== window) get("yuva-preview-notice")?.remove();
window.addEventListener("yuva:parent-ready", mountParent);
window.addEventListener("yuva:parent-ended", () => {
  ++parentSequence;
  parentControls?.abort();
  resetParentCards();
  get('ypLiveParent')?.replaceChildren();
});
window.addEventListener("yuva:child-ready", event => { void mountChild(event.detail); });
window.addEventListener('yuva:child-notices', event => childNotices?.(event.detail));
window.addEventListener("yuva:child-ended", () => {
  ++childSequence;
  childControls?.abort();
  childNotices = undefined;
  stopGames?.();
  for (const id of ['ypLiveChildHome', 'ypLiveGames']) get(id)?.remove();
  for (const id of ['ypChildDisplayName', 'ypWelcomeChildName']) get(id).textContent = '';
  for (const selector of ['.kid-gem b', '.kid-journey-main strong', '.kid-journey-bar small', '#ypChildXpValue', '.kid-mid article:nth-child(3) > strong']) {
    document.querySelector(`#childDashboardPanel ${selector}`).textContent = '—';
  }
  document.querySelector('#childHome .kid-journey-bar i').style.width = '0%';
  document.querySelectorAll('.yp-connected-child-panel').forEach(panel => panel.remove());
  get('childProgress')?.querySelectorAll('.yp-child-progress-panel strong').forEach(value => { value.textContent = '—'; });
});
