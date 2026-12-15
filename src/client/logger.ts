import { must } from "./dom.js";

export type LogClass = "log-muted" | "log-info" | "log-ok" | "log-err";

/** #log paneline zaman damgalı satır yazar. */
export class Logger {
  log(message: string, cls: LogClass = "log-muted", obj?: unknown): void {
    const logEl = must("log");
    let line = `[${new Date().toLocaleTimeString()}] ${message}`;
    if (obj !== undefined) line += `\n${JSON.stringify(obj, null, 2)}`;

    const span = document.createElement("span");
    span.className = `log-line ${cls}`;
    span.textContent = line;
    logEl.appendChild(span);
    logEl.scrollTop = logEl.scrollHeight;
  }
}
