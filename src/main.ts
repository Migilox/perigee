import site from "./lib/og/site.json";

const ogType = document.querySelector('meta[property="og:type"]');
if (ogType && ogType.getAttribute("content") !== site.ogType) {
  ogType.setAttribute("content", site.ogType);
}

document.documentElement.dataset.brand = site.name;
