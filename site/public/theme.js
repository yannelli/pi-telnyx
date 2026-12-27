// Loaded in the head so a saved choice applies before the first paint.
{
  const systemDark = matchMedia("(prefers-color-scheme: dark)");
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

  show();
  systemDark.addEventListener("change", show);
  document.addEventListener("DOMContentLoaded", () => {
    document.querySelector(".theme")?.addEventListener("click", toggle);
    show();
  });
}
