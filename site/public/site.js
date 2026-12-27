const menu = document.querySelector(".menu");
const nav = document.querySelector("#links");
menu.hidden = false;
menu.addEventListener("click", () => {
  const open = menu.getAttribute("aria-expanded") !== "true";
  menu.setAttribute("aria-expanded", String(open));
  if (open) nav.querySelector("a").focus();
});
nav.addEventListener("click", () => menu.setAttribute("aria-expanded", "false"));
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && menu.getAttribute("aria-expanded") === "true") {
    menu.setAttribute("aria-expanded", "false");
    menu.focus();
  }
});

for (const block of document.querySelectorAll("[data-copy]")) {
  const value = block.firstElementChild;
  block.append(document.getElementById("button").content.cloneNode(true));
  const button = block.querySelector("button");
  const icon = button.querySelector("use");
  const status = block.querySelector(".status");
  button.setAttribute("aria-label", "Copy " + block.dataset.copy);
  let dismiss;
  button.addEventListener("click", async () => {
    clearTimeout(dismiss);
    try {
      await navigator.clipboard.writeText(value.textContent);
      status.textContent = "Copied";
      icon.setAttribute("href", "#check");
    } catch {
      const range = document.createRange();
      range.selectNodeContents(value);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      status.textContent = "Selected — copy manually";
    }
    dismiss = setTimeout(() => {
      status.textContent = "";
      icon.setAttribute("href", "#copy");
    }, 2300);
  });
}

const sample = document.querySelector("#sample");
const wave = sample.querySelector(".wave");
const exchange = sample.querySelector(".exchange");
const answers = sample.querySelector(".answers");
const recap = sample.querySelector(".recap");
const confirmation = sample.querySelector(".confirm");
const result = sample.querySelector(".result");

function drawVoice() {
  wave.replaceChildren();
  for (let i = 0; i < 87; i++) {
    const bar = document.createElement("i");
    const envelope = Math.sin(i * Math.PI / 86) ** 1.3;
    const level = Math.abs(Math.sin(i * .29) * Math.cos(i * .11));
    bar.style.height = 6 + envelope * (6 + 85 * level) + "%";
    bar.style.setProperty("--delay", -(i * .17 % 1) + "s");
    wave.append(bar);
  }
}

answers.hidden = false;
drawVoice();
if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
  const observer = new IntersectionObserver(([entry]) => {
    if (entry.isIntersecting) {
      wave.classList.add("speaking");
      observer.disconnect();
    }
  });
  observer.observe(wave);
}

sample.addEventListener("click", event => {
  const button = event.target.closest("[data-reply]");
  if (!button) return;
  const reply = button.dataset.reply;
  const next = reply === "reset" ? exchange : reply === "yes" ? result : recap;
  exchange.hidden = answers.hidden = next !== exchange;
  recap.hidden = confirmation.hidden = next !== recap;
  result.hidden = next !== result;
  wave.hidden = next === result;
  if (next === recap) {
    result.querySelector(".choice").textContent = button.textContent + ".";
    for (const line of recap.querySelectorAll("[data-answer]")) {
      line.hidden = line.dataset.answer !== reply;
      if (!line.hidden) result.querySelector(".echo").textContent = line.textContent.slice(1, -1);
    }
  }
  if (!wave.hidden) drawVoice();
  next.focus({ preventScroll: true });
});
