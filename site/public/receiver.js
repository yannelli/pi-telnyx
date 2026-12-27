import { renderer } from "./receiver-gl.js";
import { rest } from "./plates.js";

export function start(dark, reduced) {
  const root = document.documentElement;
  const art = document.querySelector(".hero .art");
  const hero = art.closest(".hero");
  const header = document.querySelector("header");
  const fine = matchMedia("(pointer: fine)");
  const data = navigator.connection;
  let targetLight = Number(dark);
  let light = targetLight;
  let seconds = 0;
  let visible = false;
  let away = false;
  let failed = false;
  let canvas, gl, scene;
  let frame = 0;
  let last;
  let yaw = 0, tilt = 0;
  let targetYaw = 0, targetTilt = 0;
  let width = 0, height = 0, headroom = 0;
  let samples = 0, elapsed = 0;

  function pause() {
    cancelAnimationFrame(frame);
    frame = 0;
    last = undefined;
  }

  function still() {
    pause();
    delete root.dataset.receiver;
    seconds = rest;
    scene = null;
  }

  function release() {
    scene?.dispose();
    still();
    if (!canvas) return;
    canvas.removeEventListener("webglcontextlost", lost);
    canvas.removeEventListener("webglcontextrestored", sync);
    canvas.remove();
    if (gl && !gl.isContextLost()) gl.getExtension("WEBGL_lose_context")?.loseContext();
    canvas = gl = null;
  }

  function lost(event) {
    event.preventDefault();
    canvas.hidden = true;
    still();
  }

  function create() {
    canvas = document.createElement("canvas");
    canvas.setAttribute("aria-hidden", "true");
    canvas.addEventListener("webglcontextlost", lost);
    canvas.addEventListener("webglcontextrestored", sync);
    gl = canvas.getContext("webgl2", { alpha: true, antialias: true, powerPreference: "low-power" });
    if (!gl) throw new Error("WebGL2 unavailable");
    art.append(canvas);
  }

  function resize() {
    // Supersample thin bevels on 1x screens, with a 2.4 MP ceiling.
    const ratio = Math.min(2, Math.max(1.75, devicePixelRatio), 1600 / art.clientWidth);
    width = Math.max(1, Math.round(art.clientWidth * ratio));
    height = Math.max(1, Math.round(art.clientHeight * ratio));
    // On very wide layouts the poster extends up behind the navigation.
    headroom = Math.max(0, (header.offsetHeight - art.offsetTop) / art.clientHeight - .035);
    sync();
  }

  function follow(value, target, amount) {
    return Math.abs(value - target) < .001 ? target : value + amount * (target - value);
  }

  function draw(now) {
    frame = 0;
    const delta = last === undefined ? 0 : now - last;
    last = now;
    const dt = delta / 1000;
    seconds = Math.min(rest, seconds + dt);
    const ease = 1 - Math.exp(-dt * 9);
    yaw = follow(yaw, targetYaw, ease);
    tilt = follow(tilt, targetTilt, ease);
    light = follow(light, targetLight, ease);
    try {
      // Let the browser paint between context creation and shader/mesh setup.
      if (!canvas) {
        create();
        last = undefined;
        sync();
        return;
      }
      if (gl.isContextLost()) return;
      const first = !scene;
      if (first) {
        if (!root.dataset.receiver) seconds = rest;
        scene = renderer(gl);
      }
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      scene.draw(seconds, yaw, tilt, light, headroom);
      if (first) {
        if (gl.getError() !== gl.NO_ERROR) throw new Error("Receiver draw failed");
        root.dataset.receiver = "live";
        canvas.hidden = false;
      }
      // Ignore shader warmup and isolated stalls. Sustained sub-24 fps loses to the still.
      if (delta && ++samples > 4) {
        elapsed += Math.min(delta, 100);
        if (samples === 20) {
          if (elapsed / 16 > 1000 / 24) throw new Error("Slow receiver frames");
          samples = elapsed = 0;
        }
      }
    } catch (error) {
      failed = true;
      release();
      console.warn("Using the receiver image:", error);
      return;
    }
    if (seconds < rest || yaw !== targetYaw || tilt !== targetTilt || light !== targetLight) sync();
    else last = undefined;
  }

  function sync() {
    if (failed) return;
    if (away || reduced.matches || data?.saveData) release();
    else if (!visible || document.hidden) pause();
    else if (!frame) frame = requestAnimationFrame(draw);
  }

  hero.addEventListener("pointermove", event => {
    if (!fine.matches || event.pointerType === "touch" || !scene) return;
    const bounds = hero.getBoundingClientRect();
    targetYaw = 4 * ((event.clientX - bounds.left) / bounds.width - .5);
    targetTilt = 3 * ((event.clientY - bounds.top) / bounds.height - .5);
    sync();
  });
  hero.addEventListener("pointerleave", () => {
    targetYaw = targetTilt = 0;
    sync();
  });
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    sync();
  }).observe(art);
  new ResizeObserver(resize).observe(art);
  window.addEventListener("resize", resize);
  window.addEventListener("pagehide", () => { away = true; sync(); });
  window.addEventListener("pageshow", () => { away = false; sync(); });
  document.addEventListener("visibilitychange", sync);
  reduced.addEventListener("change", sync);
  data?.addEventListener?.("change", sync);
  resize();
  return dark => {
    targetLight = Number(dark);
    sync();
  };
}
