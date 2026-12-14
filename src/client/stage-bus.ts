import { clear, el } from "./stage-kit.js";

export type StageState = "idle" | "busy" | "ok" | "fail";
export type NoteKind = "" | "ok" | "warn" | "err";

const STATUS_CLASS: Record<StageState, string> = {
  idle: "text-bg-secondary",
  busy: "text-bg-info",
  ok: "text-bg-success",
  fail: "text-bg-danger",
};

const MAX_NOTES = 40;

export class StageBus {
  setStatus(state: StageState, text: string): void {
    const badge = document.getElementById("stageStatus");
    if (!badge) return;

    badge.className = `badge ms-auto ${STATUS_CLASS[state]}`;
    badge.textContent = text;
  }

  setMechanic(label: string): void {
    const element = document.getElementById("stageMechanic");
    if (element) element.textContent = label;
  }

  /** Aktif stage'in not akışına (HUD içinde) bir satır ekler. */
  note(message: string, kind: NoteKind = ""): void {
    const feed = document.querySelector("#stageMount .stage-notes");
    if (!feed) return;

    const time = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    const line = el("div", `stage-note ${kind}`);
    line.textContent = `${time} ${message}`;
    feed.prepend(line);

    while (feed.children.length > MAX_NOTES) feed.lastElementChild?.remove();
  }

  clearNotes(): void {
    clear(document.querySelector("#stageMount .stage-notes"));
  }
}

export const stageBus = new StageBus();