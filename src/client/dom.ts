/** getElementById kısayolu; element yoksa null döner. */
export function $<T extends HTMLElement = HTMLElement>(id: string): T | null {
  return document.getElementById(id) as T | null;
}

/** Zorunlu element: yoksa anlaşılır bir hata fırlatır. */
export function must<T extends HTMLElement = HTMLElement>(id: string): T {
  const element = $<T>(id);
  if (!element) throw new Error(`#${id} bulunamadı`);
  return element;
}
