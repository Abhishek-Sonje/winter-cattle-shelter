/// <reference types="vite/client" />
import { actionText } from "../src/planner.ts";
import type { Group, Locale, Profile } from "../src/planner.ts";
import type { Mode, NightPlan, State } from "../src/workflow.ts";
import "./style.css";

function element<T extends HTMLElement>(id: string) {
  return document.getElementById(id) as T;
}
const origin = (import.meta.env.VITE_API_ORIGIN as string | undefined)?.replace(/\/$/, "") ?? "";
const modeField = element<HTMLSelectElement>("mode");
const localeField = element<HTMLSelectElement>("locale");
const token = element<HTMLInputElement>("token");
const groupList = element("groups");
const audio = element<HTMLAudioElement>("audio");
const locale = () => localeField.value as Locale;
const mode = () => modeField.value as Mode;
let plan: NightPlan | undefined;
let confirmedRevision = 0;
let audioUrl: string | undefined;
let replayBefore: NightPlan | undefined;
let busy = false;

element("access-field").hidden = !origin;
token.value = origin ? "" : "local-demo";

function setStatus(message: string, failed = false, id = "status") {
  const status = element(id);
  status.textContent = message;
  status.toggleAttribute("data-error", failed);
}

async function api<T>(path: string, data?: unknown): Promise<T> {
  const url = new URL(`${origin}/api/${path}`, location.origin);
  url.searchParams.set("mode", mode());
  const response = await fetch(url, {
    method: data === undefined ? "GET" : "POST",
    headers: { authorization: `Bearer ${token.value.trim()}`, "content-type": "application/json" },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? "Request failed.");
  return result as T;
}

async function perform(action: () => Promise<void>) {
  if (busy) return;
  busy = true;
  modeField.disabled = true;
  setStatus("Working…");
  try {
    await action();
    setStatus("Ready.");
  } catch (error) {
    setStatus((error as Error).message, true);
  } finally {
    busy = false;
    modeField.disabled = false;
  }
}

const groupTypes = {
  "adult-cattle": "Adult cattle", "cattle-calves": "Cattle calves",
  "adult-buffalo": "Adult buffalo", "buffalo-calves": "Buffalo calves",
};
const reasonLabels: Record<string, string> = {
  "wet-coat": "wet coat reported", "wet-bedding": "wet bedding reported", "reported-draft": "draft reported",
  "possible-rain-exposure": "rain forecast and uncovered pen", "incomplete-observations": "some observations are unknown",
  "caretaker-reported-concern": "animal health concern reported", "dry-bedding-unavailable": "dry bedding unavailable",
};
const observationOptions = '<option value="unknown">Unknown</option><option value="yes">Yes</option><option value="no">No</option>';
const observedFields = {
  wetCoat: "Wet coat", wetBedding: "Wet bedding", draft: "Draft at animal height", uncovered: "Uncovered pen",
};

function addGroup(group?: Partial<Group>) {
  if (groupList.children.length >= 6) return;
  const groupField = document.createElement("fieldset");
  groupField.dataset.id = group?.id || crypto.randomUUID().slice(0, 8);
  groupField.innerHTML = `<legend>Animal group</legend><div class="fields">
    <label>Group name <input name="label" required maxlength="50"></label>
    <label>Group type <select name="kind" required><option value="">Choose one</option>${Object.entries(groupTypes)
      .map(([value, label]) => `<option value="${value}">${label}</option>`).join("")}</select></label>
    <label>Animal count <input name="count" type="number" min="1" max="10000" placeholder="Unknown"></label>
    <label>Breed <input name="breed" maxlength="40" placeholder="Unknown"></label>
    <label>Age in months <input name="ageMonths" type="number" min="0" max="360" placeholder="Unknown"></label>
    ${Object.entries(observedFields).map(([name, label]) =>
      `<label>${label} <select name="${name}">${observationOptions}</select></label>`).join("")}
    </div><label class="check"><input type="checkbox" name="clinicalConcern"> Report an animal health concern</label>
    <button type="button" class="secondary">Remove group</button>`;
  for (const field of groupField.querySelectorAll<HTMLInputElement | HTMLSelectElement>("[name]")) {
    const value = group?.[field.name as keyof Group];
    if (field instanceof HTMLInputElement && field.type === "checkbox") field.checked = value === true;
    else if (value !== undefined && value !== null) field.value = String(value);
  }
  groupField.querySelector("button")!.onclick = () => {
    groupField.remove();
    if (!groupList.children.length) addGroup();
  };
  groupList.append(groupField);
}

function showProfile(profile?: Profile) {
  groupList.replaceChildren();
  if (profile) for (const group of profile.groups) addGroup(group);
  else addGroup();
  element<HTMLSelectElement>("bedding").value = profile?.dryBedding ?? "unknown";
  element<HTMLInputElement>("slots").value = String(profile?.dryPenSlots ?? "");
}

function getProfile(): Profile {
  return {
    dryBedding: element<HTMLSelectElement>("bedding").value as Profile["dryBedding"],
    dryPenSlots: numeric(element<HTMLInputElement>("slots").value),
    groups: [...groupList.querySelectorAll("fieldset")].map(groupField => {
      const field = (name: string) => groupField.querySelector<HTMLInputElement>(`[name="${name}"]`)!;
      return {
        id: groupField.dataset.id!, label: field("label").value, kind: field("kind").value as Group["kind"],
        count: numeric(field("count").value), breed: field("breed").value || null,
        ageMonths: numeric(field("ageMonths").value), wetCoat: field("wetCoat").value as Group["wetCoat"],
        wetBedding: field("wetBedding").value as Group["wetBedding"], draft: field("draft").value as Group["draft"],
        uncovered: field("uncovered").value as Group["uncovered"], clinicalConcern: field("clinicalConcern").checked,
      };
    }),
  };
}

function numeric(value: string) {
  return value.trim() ? Number(value) : null;
}

function showPlan() {
  const display = element("actions");
  const approvals = element("approvals");
  const completion = element("completion");
  display.replaceChildren();
  approvals.replaceChildren();
  completion.querySelectorAll("label").forEach(label => label.remove());
  element("morning").hidden = !plan;
  element<HTMLButtonElement>("listen").disabled = !plan;
  audio.pause();
  audio.hidden = true;
  const current = plan;
  if (!current) {
    element("plan-context").textContent = "Confirm a herd profile, then prepare a plan.";
    return;
  }
  const { weather, summary } = current;
  const time = (value: string) => new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit",
  }).format(new Date(value));
  const info = [
    current.night, weather.kind === "simulated" ? "Simulated data" : weather.kind === "unavailable"
      ? "Forecast unavailable" : `${weather.kind === "cached" ? "Cached forecast" : "Outdoor forecast"} fetched ${time(weather.fetchedAt)} IST`,
    summary.coldest ? `Coldest outdoor hour ${time(summary.coldest.time)} IST, ${summary.coldest.temperature} °C` : "",
    current.source === "scheduled" ? `Scheduled run ${current.requestId}` : "",
    current.profileRevision !== confirmedRevision ? "Profile changed. Refresh this plan." : "",
  ].filter(Boolean);
  element("plan-context").textContent = info.join(" · ");
  for (const action of current.actions) {
    const message = `${action.label} · ${actionText[action.code][locale()]}`;
    if (action.approvalRequired) {
      const row = document.createElement("div");
      const text = document.createElement("p");
      const decision = current.approvals[action.id]?.decision;
      text.textContent = `${message} ${decision ? `Decision: ${decision}.` : "Awaiting approval."}`;
      row.append(text);
      if (decision === "approved") {
        const outcome = document.createElement("p");
        outcome.textContent = action.code === "vet-draft"
          ? `Simulated vet note ready for ${action.label}. No message was sent.`
          : `Simulated supply request ready for ${action.label}. No purchase was placed.`;
        row.append(outcome);
      }
      if (!decision && current.profileRevision === confirmedRevision) {
        const buttons = document.createElement("div");
        buttons.className = "buttons";
        for (const [label, value] of [["Approve simulation", "approved"], ["Decline", "declined"]]) {
          const button = document.createElement("button");
          button.type = "button";
          button.textContent = label;
          button.onclick = () => void perform(async () => {
            plan = await api<NightPlan>("decision", { planId: current.id, actionId: action.id, decision: value });
            showPlan();
          });
          buttons.append(button);
        }
        row.append(buttons);
      }
      approvals.append(row);
    } else {
      const row = document.createElement("li");
      const details = document.createElement("small");
      row.textContent = message;
      details.textContent = [action.when.replace("-", " "), ...action.reasons.map(reason => reasonLabels[reason]).filter(Boolean)].join(" · ");
      row.append(details);
      display.append(row);
      const label = document.createElement("label");
      const check = document.createElement("input");
      label.className = "check";
      check.type = "checkbox";
      check.value = action.id;
      check.checked = current.feedback?.done.includes(action.id) ?? false;
      label.append(check, message);
      completion.append(label);
    }
  }
  element<HTMLSelectElement>("condition").value = current.feedback?.condition ?? "unknown";
  element<HTMLInputElement>("pen-temperature").value = String(current.feedback?.penTemperature ?? "");
  element("reconfirm").textContent = current.feedback
    ? `Saved for ${current.night}. Recheck the pen and confirm any changed conditions before the next plan.` : "";
}

async function load() {
  const state = await api<State>("state");
  confirmedRevision = state.profileRevision;
  showProfile(state.profile);
  plan = Object.values(state.plans).sort((a, b) => b.night.localeCompare(a.night))[0];
  showPlan();
}

async function replay(improved: boolean) {
  plan = await api<NightPlan>("replay", { shelterImproved: improved });
  confirmedRevision = plan.profileRevision;
  showProfile((await api<State>("state")).profile);
  if (!improved) replayBefore = plan;
  element("comparison").textContent = improved && replayBefore
    ? `Simulated comparison · dry pen spaces reserved: ${replayBefore.summary.reservedDrySlots} before, ${plan.summary.reservedDrySlots} after. Same outdoor forecast.`
    : improved ? "Simulated · calves already in dry shelter." : "Simulated · calves start with a draft and wet bedding.";
  showPlan();
}

element<HTMLButtonElement>("connect").onclick = () => void perform(load);
modeField.onchange = () => {
  element("replay").hidden = mode() !== "simulated";
  element("comparison").replaceChildren();
  plan = undefined;
  replayBefore = undefined;
  showProfile();
  showPlan();
  void perform(load);
};
localeField.onchange = showPlan;
element<HTMLButtonElement>("add-group").onclick = () => addGroup();
element<HTMLButtonElement>("before").onclick = () => void perform(() => replay(false));
element<HTMLButtonElement>("after").onclick = () => void perform(() => replay(true));
element<HTMLButtonElement>("run").onclick = () => void perform(async () => {
  plan = await api<NightPlan | undefined>("run", {}) ?? undefined;
  if (!plan) throw new Error("Confirm a herd profile first.");
  showPlan();
});
element<HTMLFormElement>("profile").onsubmit = event => {
  event.preventDefault();
  void perform(async () => {
    confirmedRevision = (await api<{ revision: number }>("profile", getProfile())).revision;
    showPlan();
  });
};
element<HTMLFormElement>("feedback").onsubmit = event => {
  event.preventDefault();
  if (!plan) return;
  void perform(async () => {
    const done = [...element("completion").querySelectorAll<HTMLInputElement>("input:checked")].map(input => input.value);
    plan = await api<NightPlan>("feedback", { planId: plan!.id, feedback: { done,
      condition: element<HTMLSelectElement>("condition").value, penTemperature: numeric(element<HTMLInputElement>("pen-temperature").value),
    } });
    showPlan();
  });
};
element<HTMLButtonElement>("listen").onclick = () => {
  if (!plan) return;
  void perform(async () => {
    const result = await api<{ audio: string }>("voice/summary", { planId: plan!.id, locale: locale() });
    if (audioUrl) URL.revokeObjectURL(audioUrl);
    audioUrl = URL.createObjectURL(new Blob([Uint8Array.from(atob(result.audio), value => value.charCodeAt(0))], { type: "audio/mpeg" }));
    audio.src = audioUrl;
    audio.hidden = false;
    await audio.play().catch(() => undefined);
  });
};

let recorder: MediaRecorder | undefined;
let timer: ReturnType<typeof setTimeout>;
let recordingLanguage: Locale;
const stopButton = element<HTMLButtonElement>("stop");
const recordButton = element<HTMLButtonElement>("record");
recordButton.onclick = () => {
  void (async () => {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const mime = ["audio/webm", "audio/mp4", "audio/ogg"].find(value => MediaRecorder.isTypeSupported(value));
    if (!mime) {
      stream.getTracks().forEach(track => track.stop());
      throw new Error("This browser does not offer a supported audio format.");
    }
    try {
      recorder = new MediaRecorder(stream, { mimeType: mime, audioBitsPerSecond: 64000 });
      recordingLanguage = locale();
      const chunks: Blob[] = [];
      recorder.ondataavailable = event => chunks.push(event.data);
      recorder.onstop = () => {
        clearTimeout(timer);
        stream.getTracks().forEach(track => track.stop());
        stopButton.disabled = true;
        void transcribe(new Blob(chunks, { type: mime }), mime.split("/")[1], recordingLanguage)
          .catch(error => setStatus(error.message, true, "voice-status"))
          .finally(() => { recordButton.disabled = false; });
      };
      recorder.start();
      recordButton.disabled = true;
      stopButton.disabled = false;
      setStatus("Recording for up to 30 seconds…", false, "voice-status");
      timer = setTimeout(() => recorder?.state === "recording" && recorder.stop(), 30000);
    } catch (error) {
      stream.getTracks().forEach(track => track.stop());
      throw error;
    }
  })().catch(() => setStatus("Microphone unavailable. You can enter the profile below.", true, "voice-status"));
};
stopButton.onclick = () => { if (recorder?.state === "recording") recorder.stop(); };

type Candidate = { groups: Array<Partial<Group>>; dryBedding: Profile["dryBedding"]; dryPenSlots: number | null };
async function transcribe(blob: Blob, format: string, language: Locale) {
  if (blob.size > 1024 * 1024) throw new Error("Recording is too large. Try a shorter clip.");
  setStatus("Transcribing. You can use the form while this runs.", false, "voice-status");
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const base64 = btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(""));
  const { job } = await api<{ job: string }>("voice/jobs", { audio: base64, format, locale: language });
  const deadline = Date.now() + 75000;
  while (Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 2600));
    const result = await api<{ status: string; transcript?: string; draft?: Candidate }>(`voice/jobs?job=${job}`);
    if (result.status !== "complete") continue;
    const transcript = element("transcript");
    transcript.hidden = false;
    transcript.textContent = result.transcript || "No speech was recognized.";
    if (result.draft?.groups.length) {
      const suggestion = document.createElement("button");
      suggestion.type = "button";
      suggestion.textContent = "Use extracted details";
      suggestion.onclick = () => {
        groupList.replaceChildren();
        result.draft!.groups.slice(0, 6).forEach(addGroup);
        element<HTMLSelectElement>("bedding").value = result.draft!.dryBedding;
        element<HTMLInputElement>("slots").value = String(result.draft!.dryPenSlots ?? "");
        suggestion.remove();
        setStatus("Check every field. Correct anything unclear, then confirm the profile.", false, "voice-status");
      };
      transcript.after(suggestion);
    }
    setStatus(result.draft?.groups.length ? "Review the transcript and extracted details." : "Review the transcript and enter the details below.", false, "voice-status");
    return;
  }
  throw new Error("Transcription is taking longer than expected. Use the form below.");
}

showProfile();
if (!origin) void perform(load);
