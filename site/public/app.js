const root = document.documentElement;
const motion = !matchMedia("(prefers-reduced-motion: reduce)").matches;
root.toggleAttribute("data-motion", motion);

/* Copy buttons */
const status = document.querySelector("[data-status]");
for (const button of document.querySelectorAll("[data-copy]")) {
  button.addEventListener("click", async () => {
    const copied = await navigator.clipboard.writeText(button.dataset.copy).then(() => true, () => false);
    button.textContent = copied ? "Copied" : "Press ⌘C";
    if (!copied) getSelection().selectAllChildren(button.previousElementSibling);
    status.textContent = copied ? "Copied the install command." : "";
    setTimeout(() => (button.textContent = "Copy"), 2000);
  });
}

/* The receiver. The first half of the video runs the voice to the ear, the second half runs it back. */
const HALF = 2.2;
const STILL = 1.233;

/* Cloudflare sends static files whole. Safari needs range requests to stream a video and every browser needs them
   to seek, so the clip is downloaded once and played from memory. */
async function downloadClip() {
  const response = await fetch("/assets/receiver.mp4");
  if (!response.ok) throw new Error(`receiver.mp4: ${response.status}`);
  return URL.createObjectURL(await response.blob());
}

/* The clip has a white ground. Each frame is drawn onto the color of the paper behind it, since browsers differ
   on blending a video with the page. */
function drawFrames(video, canvas) {
  const context = canvas.getContext("2d");
  const paper = getComputedStyle(canvas).backgroundColor;
  const fill = (operation, color) => {
    context.globalCompositeOperation = operation;
    context.fillStyle = color;
    context.fillRect(0, 0, canvas.width, canvas.height);
  };
  const draw = () => {
    context.globalCompositeOperation = "copy";
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    fill("color-dodge", "#070707"); // the clip's white decodes a shade dark
    fill("multiply", paper);
    video.requestVideoFrameCallback(draw);
  };
  video.requestVideoFrameCallback(draw);
}

function receiver(name, clip) {
  const box = document.querySelector(`[data-receiver="${name}"]`);
  const video = Object.assign(document.createElement("video"), { muted: true, playsInline: true });
  drawFrames(video, box.querySelector("canvas"));
  let wanted = false;
  const ready = clip.then((url) => {
    const loaded = new Promise((resolve) => video.addEventListener("loadedmetadata", resolve, { once: true }));
    video.src = url;
    return loaded;
  });
  video.requestVideoFrameCallback(() => box.setAttribute("data-playing", ""));
  return {
    box,
    video,
    async play(from) {
      wanted = true;
      try {
        await ready;
        if (!wanted) return;
        if (from !== undefined) video.currentTime = from;
        await video.play();
      } catch (error) {
        // Pausing or seeking away interrupts play(). Anything else, such as iOS in Low Power Mode, keeps the still.
        if (error.name === "AbortError") return;
        console.warn("The receiver stays still:", error);
      }
    },
    pause() {
      wanted = false;
      video.pause();
    },
  };
}

if (motion) {
  const clip = downloadClip();
  const hero = receiver("loop", clip);
  const toggle = hero.box.querySelector("button");
  let paused = false;
  let started = false;
  const playHero = () => {
    hero.play(started ? undefined : STILL);
    started = true;
  };
  hero.video.loop = true;
  hero.video.addEventListener("playing", () => (toggle.hidden = false), { once: true });
  toggle.addEventListener("click", () => {
    paused = !paused;
    toggle.textContent = paused ? "Play" : "Pause";
    if (paused) hero.pause();
    else playHero();
  });
  new IntersectionObserver(([entry]) => {
    if (!entry.isIntersecting) hero.pause();
    else if (!paused) playHero();
  }).observe(hero.box);

  const call = receiver("call", clip);
  const lines = document.querySelector(".lines");
  let end = 0;
  call.video.addEventListener("timeupdate", () => {
    if (call.video.currentTime >= end) call.pause();
  });
  const speak = (line) => {
    for (const other of lines.children) other.toggleAttribute("data-now", other === line);
    const toEar = line.dataset.who === "pi";
    end = toEar ? HALF - 0.1 : HALF * 2 - 0.1;
    call.play(toEar ? 0 : HALF);
  };
  lines.setAttribute("data-live", "");
  // The line that crosses a band just above the middle of the screen is the one being said.
  const band = matchMedia("(width < 960px)").matches ? "-62% 0px -30% 0px" : "-42% 0px -50% 0px";
  const watch = new IntersectionObserver((entries) => {
    const line = entries.findLast((entry) => entry.isIntersecting)?.target;
    if (line && !line.hasAttribute("data-now")) speak(line);
  }, { rootMargin: band });
  for (const line of lines.children) watch.observe(line);
}

/* Terminal screens become tabs where there is room beside them. */
const wide = matchMedia("(width >= 960px)");
const screens = document.querySelector("[data-screens]");
const listMarkup = screens.innerHTML;

function layOutScreens() {
  if (!wide.matches) {
    if (screens.hasAttribute("data-tabs")) {
      screens.removeAttribute("data-tabs");
      screens.innerHTML = listMarkup;
    }
    return;
  }
  const items = [...screens.querySelectorAll(".screen")];
  const list = Object.assign(document.createElement("div"), { className: "screen-list" });
  const panels = Object.assign(document.createElement("div"), { className: "screen-panels" });
  list.setAttribute("role", "tablist");
  list.setAttribute("aria-orientation", "vertical");
  list.setAttribute("aria-labelledby", "terminal-title");
  const tabs = items.map((item) => {
    const tab = Object.assign(document.createElement("button"), { className: "tab", type: "button", id: `${item.id}-tab` });
    const text = Object.assign(document.createElement("span"), { className: "screen-text", textContent: item.querySelector(".screen-text").textContent });
    tab.append(Object.assign(document.createElement("span"), { className: "screen-tab", textContent: item.querySelector(".screen-tab").textContent }), text);
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-controls", item.id);
    const panel = Object.assign(document.createElement("div"), { id: item.id });
    panel.setAttribute("role", "tabpanel");
    panel.setAttribute("aria-labelledby", tab.id);
    panel.append(item.querySelector(".screen-art"));
    list.append(tab);
    panels.append(panel);
    return { tab, panel };
  });
  const select = (index, focus) => {
    tabs.forEach(({ tab, panel }, at) => {
      tab.setAttribute("aria-selected", String(at === index));
      tab.tabIndex = at === index ? 0 : -1;
      panel.hidden = at !== index;
    });
    if (focus) tabs[index].tab.focus();
  };
  tabs.forEach(({ tab }, index) => {
    tab.addEventListener("click", () => select(index));
    tab.addEventListener("keydown", (event) => {
      const next = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: tabs.length - 1 }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      select((next + tabs.length) % tabs.length, true);
    });
  });
  screens.replaceChildren(list, panels);
  screens.setAttribute("data-tabs", "");
  select(0);
}

layOutScreens();
wide.addEventListener("change", layOutScreens);
