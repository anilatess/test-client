import type { BuyTierConfig } from "./stages/registry.js";

/** Buy Feature tier seçim penceresi. Seçilen tier'ı, iptalde `false` döner. */
export class BuyTierDialog {
  ask(config: BuyTierConfig): Promise<string | false> {
    return new Promise((resolve) => {
      const backdrop = document.createElement("div");
      backdrop.className = "position-fixed top-0 start-0 w-100 h-100 bg-dark bg-opacity-75";
      backdrop.style.zIndex = "1080";

      const buttons = config.tiers
        .map((t) => `<button class="btn ${t.cls}" data-tier="${t.tier}">${t.label}</button>`)
        .join("");
      backdrop.innerHTML = `
        <div class="h-100 d-flex align-items-center justify-content-center p-3">
          <div class="card bg-secondary-subtle text-dark shadow" style="max-width: 420px; width: 100%">
            <div class="card-body">
              <h2 class="h6 mb-2">${config.title}</h2>
              <p class="small text-muted mb-3">${config.description}</p>
              <div class="d-grid gap-2">
                ${buttons}
                <button class="btn btn-outline-secondary mt-2" data-tier="">Cancel</button>
              </div>
            </div>
          </div>
        </div>`;

      const close = (value: string | false) => {
        backdrop.remove();
        resolve(value);
      };
      backdrop.addEventListener("click", (event) => {
        if (event.target === backdrop) close(false);
      });
      for (const button of Array.from(backdrop.querySelectorAll<HTMLButtonElement>("button[data-tier]"))) {
        button.addEventListener("click", () => close(button.dataset.tier || false));
      }
      document.body.appendChild(backdrop);
    });
  }
}
