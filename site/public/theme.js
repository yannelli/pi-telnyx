// Loaded in the head so a saved choice applies before the first paint.
{
  const systemDark = matchMedia("(prefers-color-scheme: dark)");
  let relight;
  let choice = null;
  try {
    choice = localStorage.getItem("theme");
  } catch {
    // The browser blocks site data, so a choice lasts until the page closes.
  }

  const isDark = () => choice ? choice === "dark" : systemDark.matches;

  function show() {
    if (choice) document.documentElement.dataset.theme = choice;
    else delete document.documentElement.dataset.theme;
    for (const meta of document.querySelectorAll('meta[name="theme-color"]')) {
      meta.content = isDark() ? "#21150e" : "#fdf8f2";
    }
    relight?.(isDark());
    const button = document.querySelector(".theme");
    if (!button) return;
    const next = isDark() ? "light" : "dark";
    button.hidden = false;
    button.setAttribute("aria-label", "Switch to " + next + " mode");
    button.querySelector("use").setAttribute("href", next === "light" ? "#sun" : "#moon");
  }

  function toggle() {
    choice = isDark() ? "light" : "dark";
    if ((choice === "dark") === systemDark.matches) choice = null;
    try {
      if (choice) localStorage.setItem("theme", choice);
      else localStorage.removeItem("theme");
    } catch {
      // Same as above.
    }
    show();
  }

  // Reserve the first paint for the assembly only if motion is possible.
  // A missing or stalled module must never leave an empty space.
  const root = document.documentElement;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  if (document.currentScript.hasAttribute("data-receiver") && window.WebGL2RenderingContext
      && !reduced.matches && !navigator.connection?.saveData) {
    root.dataset.receiver = "pending";
    const fallback = () => {
      if (root.dataset.receiver === "pending") delete root.dataset.receiver;
    };
    setTimeout(fallback, 1500);
    import("./receiver.js").then(({ start }) => {
      const ready = () => {
        if (root.dataset.receiver === "pending") relight = start(isDark(), reduced);
      };
      if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", ready);
      else ready();
    }).catch(error => {
      fallback();
      console.warn("Using the receiver image:", error);
    });
  }

  show();
  systemDark.addEventListener("change", show);
  document.addEventListener("DOMContentLoaded", () => {
    document.querySelector(".theme")?.addEventListener("click", toggle);
    show();
  });
}
