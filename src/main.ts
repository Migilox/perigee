import site from "./lib/og/site.json";
import {
  claimPrgReward,
  completeMission,
  getBalances,
  loadEconomy,
  resetEconomy,
  saveEconomy,
  simulateDays,
  spendOrbits,
  type ActionResult,
  type EconomyState,
  type Split,
} from "./lib/economy/engine";

const ogType = document.querySelector('meta[property="og:type"]');
if (ogType && ogType.getAttribute("content") !== site.ogType) {
  ogType.setAttribute("content", site.ogType);
}

document.documentElement.dataset.brand = site.name;

let state: EconomyState = loadEconomy();
let lastSplit: Split | null = null;

const fmt = (n: number, digits = 2) =>
  n.toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: 0 });

function setText(selector: string, value: string): void {
  const el = document.querySelector(selector);
  if (el) el.textContent = value;
}

function render(): void {
  const b = getBalances(state);
  setText('[data-balance="playerOrbits"]', fmt(b.playerOrbits, 0));
  setText('[data-balance="playerPrg"]', fmt(b.playerPrg, 4));
  setText('[data-balance="rewardsVault"]', fmt(b.rewardsVault, 2));
  setText('[data-balance="operationsReserve"]', fmt(b.operationsReserve, 2));
  setText('[data-balance="burned"]', fmt(b.burned, 4));
  setText('[data-balance="dailyCap"]', fmt(b.dailyCap, 2));
  setText(
    '[data-balance="capNote"]',
    `${(b.emissionRate * 100).toFixed(1)}% of live vault · ${fmt(b.remainingCapToday, 2)} left today · day ${b.day}`,
  );
  setText(
    "#supply-line",
    `$PRG accounted: ${fmt(b.totalSupply, 6)} / 100,000,000 · ${b.conserved ? "supply conserved, nothing minted" : "SUPPLY MISMATCH"}`,
  );

  const split = lastSplit ?? { rewards: 0, operations: 0, burned: 0 };
  setText('[data-split="rewards"]', fmt(split.rewards, 4));
  setText('[data-split="operations"]', fmt(split.operations, 4));
  setText('[data-split="burned"]', fmt(split.burned, 4));

  const report = state.lastDay;
  if (report) {
    const runway = report.runwayDays === null ? "vault flat or growing" : `~${fmt(report.runwayDays, 0)} days at this net outflow`;
    setText(
      "#day-report",
      `Day ${report.day}: ${report.activePlayers} active players · Orbit sinks ${fmt(report.orbitSinks, 0)} · governor emitted ${fmt(report.governorEmitted, 2)} of ${fmt(report.governorCap, 2)} cap · LP fees ${fmt(report.lpFees, 2)} $PRG · net vault ${report.netVaultChange >= 0 ? "+" : ""}${fmt(report.netVaultChange, 2)} · burned total ${fmt(report.burnedEnd, 4)} · runway ${runway}`,
    );
  } else {
    setText("#day-report", "No simulated day yet. Simulate a day to route Raydium LP fees and active-player sinks.");
  }

  const ledger = document.querySelector("#ledger");
  if (ledger) {
    ledger.replaceChildren();
    if (state.ledger.length === 0) {
      const li = document.createElement("li");
      li.textContent = "No transactions yet.";
      ledger.appendChild(li);
    }
    for (const entry of state.ledger.slice(0, 12)) {
      const li = document.createElement("li");
      const splitText = entry.split
        ? ` · split ${fmt(entry.split.rewards, 4)} / ${fmt(entry.split.operations, 4)} / ${fmt(entry.split.burned, 4)} $PRG`
        : "";
      li.textContent = `D${entry.day} · ${entry.label}${splitText}`;
      ledger.appendChild(li);
    }
  }
}

function apply(result: ActionResult): void {
  state = result.state;
  if (result.split) lastSplit = result.split;
  saveEconomy(state);
  setText("#economy-status", result.message);
  render();
}

document.querySelector("#economy-actions")?.addEventListener("click", (event) => {
  const button = (event.target as HTMLElement).closest("button");
  const action = button?.getAttribute("data-action");
  if (!action) return;

  switch (action) {
    case "mission":
      apply(completeMission(state));
      break;
    case "mandala-skin":
      apply(spendOrbits(state, "mandala-skin"));
      break;
    case "orbital-upgrade":
      apply(spendOrbits(state, "orbital-upgrade"));
      break;
    case "tournament-entry":
      apply(spendOrbits(state, "tournament-entry"));
      break;
    case "marketplace":
      apply(spendOrbits(state, "marketplace-fee", 1000));
      break;
    case "convert":
      apply(claimPrgReward(state));
      break;
    case "day":
      state = simulateDays(state, 1);
      saveEconomy(state);
      setText("#economy-status", "Simulated 1 day.");
      render();
      break;
    case "days30":
      state = simulateDays(state, 30);
      saveEconomy(state);
      setText("#economy-status", "Simulated 30 days.");
      render();
      break;
    case "reset":
      state = resetEconomy();
      lastSplit = null;
      setText("#economy-status", "Economy reset.");
      render();
      break;
  }
});

render();
