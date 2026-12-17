export interface CheatOptions {
  /** Force seçicisinde çıkacak değerler ("off" her zaman vardır). */
  forces: readonly string[];
  stopPlaceholder: string;
  /** Stop indices açıklamasında geçen birim: "reel", "col" ... */
  stopUnit: string;
}

export type CheatKey = "force" | "seed" | "stopIndices";

/**
 * Spin hile paneli (force / seed / stop indices): HUD'a konacak HTML şablonu ve
 * form değerlerini spin payload'ına çeviren kural, ikisi de burada.
 * Stage'ler bunu miras almaz, bir alan olarak taşır.
 */
export class SpinCheats {
  constructor(private readonly options: CheatOptions) {}

  template(): string {
    const { forces, stopPlaceholder, stopUnit } = this.options;
    const options = forces.map((f) => `<option value="${f}">${f}</option>`).join("");
    return `
      <div class="stage-cheat">
        <label>Force
          <select class="form-select form-select-sm" data-hud="force">
            <option value="">off</option>${options}
          </select>
        </label>
        <label>Seed
          <input class="form-control form-control-sm" data-hud="seed" type="number" step="1" placeholder="auto" />
        </label>
        <label>Stop Indices
          <input class="form-control form-control-sm" data-hud="stopIndices" type="text" placeholder="${stopPlaceholder}" />
        </label>
        <small>Force outcome arar. Seed doldurursan ayni spin replay olur. Stop indices: virgülle ayrilmis ${stopUnit} baslangiclari.</small>
      </div>`;
  }

  /** `valueOf(key)` formdaki ham yazıyı verir; geçerli olanlar payload'a eklenir. */
  read(valueOf: (key: CheatKey) => string): Record<string, unknown> {
    const extra: Record<string, unknown> = {};

    const force = valueOf("force");
    if (this.options.forces.includes(force)) extra.force = force;

    const seedRaw = valueOf("seed").trim();
    if (seedRaw) {
      const seed = Number(seedRaw);
      if (Number.isInteger(seed)) extra.seed = seed;
    }

    const stopRaw = valueOf("stopIndices").trim();
    if (stopRaw) {
      const indices = stopRaw.split(",").map(Number).filter(Number.isInteger);
      if (indices.length > 0) extra.stopIndices = indices;
    }
    return extra;
  }
}
