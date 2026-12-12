const localized = {
  Hindi: { Home: "होम", Activities: "गतिविधियाँ", Games: "खेल", Rewards: "पुरस्कार", Language: "भाषा", Refresh: "रीफ़्रेश", Assignments: "लेखन कार्य" },
  Kannada: { Home: "ಮುಖಪುಟ", Activities: "ಚಟುವಟಿಕೆಗಳು", Games: "ಆಟಗಳು", Rewards: "ಬಹುಮಾನಗಳು", Language: "ಭಾಷೆ", Refresh: "ನವೀಕರಿಸಿ", Assignments: "ಬರವಣಿಗೆ ಕಾರ್ಯಗಳು" },
  Telugu: { Home: "ముఖపుట", Activities: "కార్యకలాపాలు", Games: "ఆటలు", Rewards: "బహుమతులు", Language: "భాష", Refresh: "రిఫ్రెష్", Assignments: "రచన పనులు" },
  Tamil: { Home: "முகப்பு", Activities: "செயல்பாடுகள்", Games: "விளையாட்டுகள்", Rewards: "வெகுமதிகள்", Language: "மொழி", Refresh: "புதுப்பி", Assignments: "எழுத்துப் பணிகள்" },
};

export const languages = ["English", ...Object.keys(localized)];
export const translate = (language, message) => localized[language]?.[message] ?? message;
export const get = id => document.getElementById(id);
export const api = (operation, args = {}) => window.yuvaBackend.request("workspace", { operation, ...args });
export const shown = value => value === null || value === undefined ? "Unavailable" : String(value);
export const allowance = seconds => Number.isFinite(seconds)
  ? `${Math.floor(Math.max(0, seconds) / 60)}m ${Math.floor(Math.max(0, seconds) % 60)}s` : "Unavailable";

export function node(tag, props = {}, ...children) {
  const element = document.createElement(tag);
  Object.assign(element, props);
  element.append(...children.flat().filter(child => child !== null && child !== undefined));
  return element;
}

export function button(label, onClick, props = {}) {
  return node("button", { type: "button", textContent: label, onclick: onClick, ...props });
}

export function field(label, input) {
  return node("label", { className: "yp-live-field" }, node("span", { textContent: label }), input);
}

export function select(choices, value) {
  const control = node("select", {}, choices.map(([key, label]) =>
    node("option", { value: key, textContent: label })));
  if (value !== undefined) control.value = value;
  return control;
}

export function panel(heading) {
  const status = node("p", { className: "yp-live-status" });
  status.setAttribute("role", "status");
  const body = node("div", { className: "yp-live-content" });
  const root = node("section", { className: "yp-live-panel" }, node("h3", { textContent: heading }), status, body);
  return { root, status, body };
}

export async function task(status, operation, control, complete = "") {
  if (control?.disabled) return;
  if (control) control.disabled = true;
  status.textContent = "Loading…";
  try {
    const value = await operation();
    status.textContent = complete;
    return value;
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : "Request failed.";
  } finally {
    if (control) control.disabled = false;
  }
}

export function retryableSubmission() {
  let previous;
  return {
    prepare(body) {
      const fingerprint = JSON.stringify(body);
      if (previous?.fingerprint !== fingerprint) previous = { fingerprint, id: globalThis.crypto.randomUUID() };
      return { ...body, request_id: previous.id };
    },
    complete() { previous = undefined; },
  };
}
