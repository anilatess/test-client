// Global animasyon hızı çarpanı. 0 = anında.
export const stageConfig = { speed: 35 };

export function bindSpeedSelector(): void {
    const select = document.getElementById("stageSpeed") as HTMLSelectElement | null;
    if (!select) return;

    stageConfig.speed = Number(select.value);
    select.addEventListener("change", () => {
        stageConfig.speed = Number(select.value);
    });            
}