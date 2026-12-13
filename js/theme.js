/* Sets the colour theme before the page paints. Loaded in <head> on every page.
   Saved choice lives in localStorage under "theme" ("dark" or "light";
   the old timesheet value "basic" is treated as light). */
(function () {
  var t = null;
  try { t = localStorage.getItem("theme"); } catch (e) {}
  if (t === "basic") t = "light";
  if (t !== "dark" && t !== "light") {
    t = window.matchMedia && matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  document.documentElement.setAttribute("data-theme", t);
})();
