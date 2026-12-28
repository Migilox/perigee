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

// ---------- Join Perigee Server ----------
import {
  LIVE_ORIGIN,
  PROVIDERS,
  bindEconomy,
  callbackUrl,
  clearProfile,
  createPreviewProfile,
  loadProfile,
  profileFromSessionUser,
  saveProfile,
  type PlayerProfile,
  type ProviderId,
} from "./lib/auth/providers";

interface ProviderStatus {
  id: ProviderId;
  name: string;
  configured: boolean;
  requiredEnv: string[];
  callbackUrl: string;
}

let profile: PlayerProfile | null = loadProfile();
let providerStatus: ProviderStatus[] = PROVIDERS.map((p) => ({
  id: p.id,
  name: p.name,
  configured: false,
  requiredEnv: p.requiredEnv,
  callbackUrl: callbackUrl(p.id, LIVE_ORIGIN),
}));
let pendingProvider: ProviderId | null = null;

function currentEconomy(): { orbits: number; prg: number } {
  const b = getBalances(state);
  return { orbits: b.playerOrbits, prg: b.playerPrg };
}

function joinStatus(message: string): void {
  setText("#join-status", message);
}

function renderProviders(): void {
  const grid = document.querySelector("#provider-grid");
  if (grid) {
    grid.replaceChildren();
    for (const p of PROVIDERS) {
      const status = providerStatus.find((s) => s.id === p.id);
      const live = Boolean(status?.configured) && p.kind === "oauth";
      const button = document.createElement("button");
      button.type = "button";
      button.className = "provider-button";
      button.dataset.provider = p.id;
      const label = document.createElement("span");
      label.textContent = p.buttonLabel;
      const pill = document.createElement("span");
      pill.className = "pill " + (live ? "pill-live" : "pill-preview");
      pill.textContent = live ? "Live OAuth" : p.kind === "email" && status?.configured ? "Magic Link" : "Preview Join";
      button.append(label, pill);
      grid.appendChild(button);
    }
  }

  const tbody = document.querySelector("#admin-table tbody");
  if (tbody) {
    tbody.replaceChildren();
    for (const s of providerStatus) {
      const tr = document.createElement("tr");
      for (const text of [s.name, [...s.requiredEnv, "PERIGEE_SESSION_SECRET"].join(", "), s.callbackUrl, s.configured ? "Configured" : "Not configured"]) {
        const td = document.createElement("td");
        td.textContent = text;
        tr.appendChild(td);
      }
      tbody.appendChild(tr);
    }
  }
}

function renderProfile(): void {
  const card = document.querySelector<HTMLElement>("#player-card");
  if (profile) {
    profile = bindEconomy(profile, currentEconomy());
    saveProfile(profile);
    if (card) card.hidden = false;
    setText("#player-avatar", profile.avatarText);
    setText("#player-name", profile.displayName);
    setText(
      "#player-tags",
      `${profile.handle} · ${profile.providerName} · ${profile.mode === "live-oauth" ? "Live OAuth" : "Preview Join (local)"}`,
    );
    const econ = profile.economy ?? currentEconomy();
    setText("#player-economy", `Bound balance: ${fmt(econ.orbits, 0)} Orbits · ${fmt(econ.prg, 4)} $PRG`);
    setText(
      "#player-binding",
      `Player ${profile.handle} (${profile.providerName}, ${profile.mode === "live-oauth" ? "Live OAuth" : "Preview Join"}) · ${fmt(econ.orbits, 0)} Orbits · ${fmt(econ.prg, 4)} $PRG`,
    );
  } else {
    if (card) card.hidden = true;
    setText("#player-binding", "No player joined yet. Join the Perigee server to bind your Orbits + $PRG balance.");
  }
}

function openPreview(provider: ProviderId): void {
  pendingProvider = provider;
  const form = document.querySelector<HTMLFormElement>("#preview-form");
  const input = document.querySelector<HTMLInputElement>("#preview-handle");
  const def = PROVIDERS.find((p) => p.id === provider);
  if (!form || !input || !def) return;
  form.hidden = false;
  input.type = provider === "email" ? "email" : "text";
  input.placeholder = provider === "email" ? "you@example.com" : provider === "x" ? "@MigiloX" : "your handle";
  input.value = "";
  setText("#preview-label", provider === "email" ? "Enter your email to Preview Join" : `Enter your ${def.name} handle to Preview Join`);
  input.focus();
}

async function refreshProviders(): Promise<void> {
  try {
    const res = await fetch("/api/auth/providers", { headers: { accept: "application/json" } });
    if (res.ok && (res.headers.get("content-type") || "").includes("application/json")) {
      const data = (await res.json()) as { providers?: ProviderStatus[] };
      if (Array.isArray(data.providers)) providerStatus = data.providers;
    }
  } catch {
    // API unavailable: every provider stays labeled Preview Join.
  }
  renderProviders();
}

async function refreshSession(): Promise<void> {
  try {
    const res = await fetch("/api/auth/session", { headers: { accept: "application/json" } });
    if (!res.ok) return;
    const data = (await res.json()) as { authenticated?: boolean; user?: { provider: string; username?: string; name?: string; email?: string } | null };
    if (data.authenticated && data.user) {
      const next = profileFromSessionUser(data.user, currentEconomy());
      if (next) {
        profile = next;
        joinStatus(`Signed in with ${next.providerName}.`);
      }
    }
  } catch {
    // ignore
  }
  const params = new URLSearchParams(location.search);
  const err = params.get("auth_error");
  if (err) joinStatus(`Sign-in did not complete (${err}). You can Preview Join instead.`);
}

document.querySelector("#provider-grid")?.addEventListener("click", (event) => {
  const button = (event.target as HTMLElement).closest("button");
  const id = button?.dataset.provider as ProviderId | undefined;
  if (!id) return;
  const def = PROVIDERS.find((p) => p.id === id);
  const status = providerStatus.find((s) => s.id === id);
  if (def?.kind === "oauth" && status?.configured) {
    location.assign(`/api/auth/${id}`);
    return;
  }
  openPreview(id);
});

document.querySelector("#preview-form")?.addEventListener("submit", (event) => {
  event.preventDefault();
  if (!pendingProvider) return;
  const input = document.querySelector<HTMLInputElement>("#preview-handle");
  const next = createPreviewProfile(pendingProvider, input?.value ?? "", currentEconomy());
  if (!next) {
    joinStatus(pendingProvider === "email" ? "Enter a valid email address." : "Enter a handle using letters, numbers, dots, dashes, or underscores.");
    return;
  }
  profile = next;
  const form = document.querySelector<HTMLFormElement>("#preview-form");
  if (form) form.hidden = true;
  joinStatus(`Joined the Perigee server as ${next.handle} via ${next.providerName} (Preview Join, saved on this device).`);
  renderProfile();
});

document.querySelector("#preview-cancel")?.addEventListener("click", () => {
  pendingProvider = null;
  const form = document.querySelector<HTMLFormElement>("#preview-form");
  if (form) form.hidden = true;
});

document.querySelector("#sign-out")?.addEventListener("click", async () => {
  const wasLive = profile?.mode === "live-oauth";
  profile = null;
  clearProfile();
  if (wasLive) {
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } catch {
      // ignore
    }
  }
  joinStatus("Signed out.");
  renderProfile();
});

// Keep the bound balance current whenever the economy console changes.
document.querySelector("#economy-actions")?.addEventListener("click", () => {
  queueMicrotask(() => renderProfile());
});

renderProviders();
renderProfile();
void refreshProviders();
void refreshSession().then(() => renderProfile());
